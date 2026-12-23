/* global __HAM_V__ */
const V = typeof __HAM_V__ !== 'undefined' ? __HAM_V__ : {};
/** 倉鼠圖的網址（帶內容指紋，圖換了才會重抓） */
export const hamImg = (n) => (V[n] ? `./hamster/${n}.webp?v=${V[n]}` : `./hamster/${n}.webp`);
export const HAM_NAMES = Object.keys(V);
