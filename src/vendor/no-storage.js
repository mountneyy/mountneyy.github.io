// 見 no-realtime.js
export class StorageApiError extends Error {}
export class StorageClient { from() { throw new Error('這個版本沒有打包檔案儲存'); } }
