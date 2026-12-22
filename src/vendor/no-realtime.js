// supabase-js 內建「即時訂閱」和「檔案儲存」，這個 app 都沒用到，打包時換成這份空的（少約 90 KB）。
// 哪天要用到，把 scripts/build.mjs 的 UNUSED 拿掉即可。
const off = () => { throw new Error('這個版本沒有打包即時訂閱'); };
export class RealtimeClient { setAuth() { return Promise.resolve(); } channel() { off(); } getChannels() { return []; } removeChannel() { off(); } removeAllChannels() { return Promise.resolve([]); } disconnect() {} }
