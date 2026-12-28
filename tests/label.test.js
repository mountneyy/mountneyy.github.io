import { expect, test } from 'bun:test';
import { Glob } from 'bun';

// Safari：按了 <label> 裡的按鈕、按鈕又跟著消失，瀏覽器會再按一次 label 裡的第一顆按鈕（圖示選單一打開就關掉）
test('Field（label）裡面不放圖示選單、成排的按鈕', async () => {
  const bad = [];
  for (const f of new Glob('src/**/*.jsx').scanSync('.')) {
    const s = await Bun.file(f).text();
    for (const m of s.matchAll(/<Field\b[\s\S]*?<\/Field>/g)) if (/<IconPicker|<Seg\b|<button/.test(m[0])) bad.push(`${f}:${s.slice(0, m.index).split('\n').length}`);
  }
  expect(bad).toEqual([]);
});
