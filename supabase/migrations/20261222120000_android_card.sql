-- 刷卡自動記帳（Android）：MacroDroid 讀到銀行 App 的通知，用純文字送進來
-- 純文字是因為 MacroDroid 不會幫通知內容跳脫引號和換行，包成 JSON 會壞掉。第一行是記帳碼，後面是通知標題和內容。
-- iPhone 捷徑走的 card_parse_notice / inbox_add_card 都沒有改；這裡解析好再交給 inbox_add_card（去重、對帳戶、猜分類同一套）。

-- 各家銀行通用的解析。不是刷卡通知回 null
create or replace function public.card_parse_any(p_text text)
returns jsonb language plpgsql stable set search_path = '' as $$
declare
  t text; s text; m text[]; out jsonb := '{}'::jsonb; l4 text; cur text; amt text;
  num constant text := '([0-9][0-9,]*(?:\.[0-9]+)?)';
  fx constant text := '(USD|JPY|EUR|HKD|CNY|GBP|KRW|THB|SGD|AUD|CAD|MYR|VND|美元|美金|日圓|日幣|日元|歐元|港幣|人民幣|英鎊|韓元|韓幣|泰銖)';
  y int; mo int; d int; h int; mi int; ts timestamp; today timestamp := now() at time zone 'Asia/Taipei'; has_date boolean := false;
  v_strong boolean; v_shop text;
begin
  t := left(coalesce(p_text, ''), 2000);
  t := regexp_replace(t, '[•●∙·⋯＊]', '*', 'g');
  t := regexp_replace(normalize(t, NFKC), '[\r\n]+', ' ; ', 'g');
  t := btrim(regexp_replace(t, '\s+', ' ', 'g'));
  t := replace(replace(t, '臺', '台'), '新台幣', 'NT');
  if t = '' then return null; end if;

  -- 卡號末四碼
  m := coalesce(regexp_match(t, '(?:末|後)\s*[4四]\s*[碼位]?(?:數字)?[^0-9]{0,6}(\d{4})(?!\d)'),
                regexp_match(t, '末碼[^0-9]{0,4}(\d{4})(?!\d)'),
                regexp_match(t, '[*xX]{2,}[\s-]*(\d{4})(?!\d)'),
                regexp_match(t, '卡[號片]?\s*[(:尾]?\s*(\d{4})(?![\d/.-])'));
  if m is not null then l4 := m[1]; end if;

  -- 一定不是消費的
  if t ~ '(驗證碼|密碼|OTP|退款|退貨|退刷|刷退|取消交易|交易取消|已取消|沖正|失敗|未成功|不成功|未完成|拒絕|未通過|應繳|繳款|繳費|轉帳|匯款|存入|入帳通知|登入|成交|電子帳單|帳單通知|帳單已)' then return null; end if;
  if t !~ '(刷卡|消費|簽帳|授權|交易|付款|扣款)' then return null; end if;
  v_strong := l4 is not null or t ~ '(刷卡|消費|交易|授權|簽帳)(成功)?通知';
  if not v_strong and t !~ '卡' then return null; end if;
  -- 行銷：有末四碼或寫明「通知」才算真的刷卡
  if t ~ '(優惠|活動|權益|抽獎|回饋|滿額|贈|登錄|最高|即可)' and l4 is null then return null; end if;

  -- 金額：先拿掉額度、累計這類不是本次消費的金額；台幣優先，再看外幣
  s := regexp_replace(t, '(可用|剩餘|累積|累計|信用額度|本月|本期|手續費)[^,;。]*', '', 'g');
  m := regexp_match(s, '(?:NTD|NT|TWD|台幣)\s*\$?\s*:?\s*\$?\s*' || num);
  if m is not null then cur := 'TWD'; amt := m[1]; end if;
  if amt is null then
    m := regexp_match(s, fx || '\s*\$?\s*:?\s*' || num);
    if m is not null then cur := m[1]; amt := m[2];
    else
      m := regexp_match(s, num || '\s*' || fx);
      if m is not null then cur := m[2]; amt := m[1]; end if;
    end if;
  end if;
  if amt is null then
    m := coalesce(regexp_match(s, '金額\s*[:為是]?\s*\$?\s*' || num), regexp_match(s, '\$\s*' || num), regexp_match(s, num || '\s*元'));
    if m is null then return null; end if;
    cur := 'TWD'; amt := m[1];
  end if;
  cur := case when cur in ('美元', '美金') then 'USD' when cur in ('日圓', '日幣', '日元') then 'JPY' when cur = '歐元' then 'EUR'
              when cur = '港幣' then 'HKD' when cur = '人民幣' then 'CNY' when cur = '英鎊' then 'GBP' when cur in ('韓元', '韓幣') then 'KRW'
              when cur = '泰銖' then 'THB' else cur end;
  amt := replace(amt, ',', '');
  if amt::numeric <= 0 then return null; end if;
  out := jsonb_build_object('amount', amt, 'currency', cur);
  if l4 is not null then out := out || jsonb_build_object('last4', l4); end if;

  -- 時間：有時分才用；只有月日就補今年，只有時分就當今天
  m := regexp_match(t, '(\d{1,2}):(\d{2})');
  if m is not null then
    h := m[1]::int; mi := m[2]::int;
    if h < 12 and t ~ '(下午|晚上|PM|pm)\s*\d{1,2}:|\d:\d{2}(:\d{2})?\s*(PM|pm)' then h := h + 12; end if;
    m := regexp_match(t, '(?<!\d)(\d{4}|1\d{2})\s*[/.年-]\s*(\d{1,2})\s*[/.月-]\s*(\d{1,2})(?!\d)');
    if m is not null then
      y := m[1]::int; if y < 1000 then y := y + 1911; end if; mo := m[2]::int; d := m[3]::int; has_date := true;
    else
      m := regexp_match(t, '(?<![\d/])(\d{1,2})\s*[/月]\s*(\d{1,2})(?![\d/])');
      if m is not null then y := extract(year from today)::int; mo := m[1]::int; d := m[2]::int; has_date := true;
      else y := extract(year from today)::int; mo := extract(month from today)::int; d := extract(day from today)::int; end if;
    end if;
    begin
      ts := make_timestamp(y, mo, d, h, mi, 0);
      if ts > today + interval '1 hour' then ts := case when has_date then ts - interval '1 year' else ts - interval '1 day' end; end if;
      if ts > today - interval '60 days' then out := out || jsonb_build_object('at', to_char(ts, 'YYYY-MM-DD HH24:MI:SS') || '+08'); end if;
    exception when others then null; end;
  end if;

  -- 店名：先看「商店名稱：」這種欄位，再看「在／於 ○○ 消費」
  m := regexp_match(t, '(?:特約商店|特店|商店|店家|商家|消費地點|交易地點|消費店家)(?:名稱)?\s*[:為]\s*([^,;。|【】]+)');
  if m is null then
    s := regexp_replace(t, '(\d{2,4}\s*[/.年-]\s*)?\d{1,2}\s*[/.月-]\s*\d{1,2}\s*日?', '', 'g');
    s := regexp_replace(s, '(上午|下午|晚上)?\s*\d{1,2}:\d{2}(:\d{2})?\s*(AM|PM|am|pm)?', '', 'g');
    m := regexp_match(s, '(?:[於在]\s*)+((?:(?!刷卡|消費|簽帳|授權|交易|付款|扣款|金額|NT|TWD|USD|JPY|EUR|\$|[,;。【】]).)+)');
  end if;
  if m is not null then
    v_shop := btrim(regexp_replace(m[1], '\s*(刷卡|消費|簽帳|授權|交易|付款|扣款).*$', ''), ' -:「」()');
    if v_shop <> '' and v_shop !~ '^[\d\s]+$' and v_shop !~ '^(本行|您|此|本次)' then
      out := out || jsonb_build_object('merchant', left(v_shop, 60));
    end if;
  end if;
  return out;
end $$;
revoke all on function public.card_parse_any(text) from public, anon;
grant execute on function public.card_parse_any(text) to authenticated;

-- 純文字入口（Content-Type: text/plain，PostgREST 要求參數不能有名字）
create or replace function public.inbox_add_text(text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_body text := replace(left(coalesce($1, ''), 4000), E'\r', ''); v_token text; v_text text; parsed jsonb;
begin
  v_token := btrim(split_part(v_body, E'\n', 1));
  v_text := btrim(substr(v_body, length(split_part(v_body, E'\n', 1)) + 2), E' \n');
  v_text := btrim(regexp_replace(v_text, '\{(not_title|notification|not_text_big)\}', '', 'g'), E' \n');
  parsed := public.card_parse_any(v_text);
  if parsed is null then
    -- 還是要驗記帳碼，並更新「上次收到」，這樣 app 看得出有連上
    if length(v_token) < 32 then raise exception '記帳碼不對' using errcode = 'insufficient_privilege'; end if;
    update public.inbox_tokens set last_used_at = now() where token_hash = encode(extensions.digest(v_token, 'sha256'), 'hex');
    if not found then raise exception '記帳碼不對或已經停用' using errcode = 'insufficient_privilege'; end if;
    return jsonb_build_object('ok', true, 'summary', case when v_text = '' then '連線成功' else 'ignored' end);
  end if;
  -- 通知沒寫時間時，同一則通知 2 分鐘內重送算同一筆
  if not parsed ? 'at' then
    parsed := parsed || jsonb_build_object('ref', 'a:' || md5(v_text) || ':' || floor(extract(epoch from now()) / 120)::text);
  end if;
  return public.inbox_add_card(v_token, parsed || jsonb_build_object('via', 'notify'));
end $$;
revoke all on function public.inbox_add_text(text) from public;
grant execute on function public.inbox_add_text(text) to anon, authenticated;
