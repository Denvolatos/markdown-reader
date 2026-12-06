/** 运行在哪个系统上（不依赖 Tauri，渲染代码和测试也能用） */
const ua = typeof navigator !== "undefined" ? navigator.platform || navigator.userAgent || "" : "";

export const IS_MACOS = /mac/i.test(ua);
export const IS_WINDOWS = /win/i.test(ua) && !IS_MACOS;

/** 「拷贝」是 Mac 的叫法，Windows 上叫「复制」 */
export const COPY_WORD = IS_WINDOWS ? "复制" : "拷贝";
