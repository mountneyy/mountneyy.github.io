import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

// sw.js 壞掉的話新版本裝不起來，大家會一直卡在舊版：至少確認語法沒錯
test('service worker 語法正確', () => {
  const src = readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8')
    .replace('__VERSION__', 'test').replace('__PRECACHE__', '[]').replace('__HAM_URLS__', '[]').replace('__FUR_V__', '{}');
  expect(() => new Function('self', 'caches', 'fetch', src)).not.toThrow();
});
