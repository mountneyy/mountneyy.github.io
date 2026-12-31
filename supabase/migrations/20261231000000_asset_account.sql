-- 帳戶類型多一種「固定資產」：房子、車子這類。買進記轉帳，不算支出
alter type public.account_type add value if not exists 'asset' before 'loan';
