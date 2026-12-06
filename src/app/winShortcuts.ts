/**
 * Windows 的快捷键表。
 *
 * Windows 上系统菜单条藏起来了（顶栏 ☰ 代替），而且键盘焦点在 WebView2 里，
 * 按键不经过原生菜单的快捷键处理，所以菜单上写的快捷键要由网页自己接住。
 * 这里只管「按了什么键 → 对应哪个菜单动作」，动作本身仍走 runMenuAction，
 * 和点菜单完全一样。复制、粘贴、撤销、全选这类编辑键不在表里，留给浏览器自己处理。
 * Mac 不用这张表（Mac 的菜单快捷键由系统菜单栏处理）。
 */

export interface ShortcutKey {
  code: string;
  key?: string;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  metaKey: boolean;
}

// 键：修饰键（c=Ctrl、a=Alt、s=Shift，按这个顺序）+ 物理按键 code
const TABLE: Record<string, string> = {
  "c+Comma": "app:settings",
  "c+KeyN": "file:newwin",
  "c+KeyT": "file:addpane",
  "cs+KeyT": "file:reopen",
  "c+KeyO": "file:open",
  "cs+KeyO": "file:openfolder",
  "c+KeyS": "file:save",
  "c+KeyP": "file:print",
  "cs+KeyP": "go:gotofile",
  "c+KeyW": "file:closepane",
  "cs+KeyW": "window:close",
  "c+KeyF": "edit:find",
  "c+KeyG": "edit:find_next",
  "cs+KeyG": "edit:find_prev",
  "c+KeyE": "edit:toggle",
  "c+Digit1": "view:source",
  "c+Digit2": "view:preview",
  "ca+Digit1": "layout:row",
  "ca+Digit2": "layout:col",
  "ca+Digit3": "layout:grid",
  "ca+KeyS": "view:sidebar",
  "c+Equal": "view:zoom_in",
  "cs+Equal": "view:zoom_in",
  "c+NumpadAdd": "view:zoom_in",
  "c+Minus": "view:zoom_out",
  "c+NumpadSubtract": "view:zoom_out",
  "c+Digit0": "view:zoom_reset",
  "c+Numpad0": "view:zoom_reset",
  "cs+KeyF": "view:focus",
  "c+BracketLeft": "go:back",
  "c+BracketRight": "go:forward",
  "c+Slash": "help:keys",
};

const PUNCT_CODE: Record<string, string> = {
  ",": "Comma",
  "=": "Equal",
  "+": "Equal",
  "-": "Minus",
  "[": "BracketLeft",
  "]": "BracketRight",
  "/": "Slash",
};

/** 少数输入工具（远程桌面、模拟按键）发来的事件没有 code，就按 key 推算 */
function codeOf(e: ShortcutKey): string {
  if (e.code) return e.code;
  const k = e.key ?? "";
  if (/^[a-z]$/i.test(k)) return `Key${k.toUpperCase()}`;
  if (/^[0-9]$/.test(k)) return `Digit${k}`;
  return PUNCT_CODE[k] ?? "";
}

/** 按键对应的菜单动作；不是菜单快捷键就返回 null */
export function winShortcutAction(e: ShortcutKey): string | null {
  if (!e.ctrlKey || e.metaKey) return null;
  const mods = "c" + (e.altKey ? "a" : "") + (e.shiftKey ? "s" : "");
  return TABLE[`${mods}+${codeOf(e)}`] ?? null;
}
