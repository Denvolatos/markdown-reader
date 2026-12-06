/** App 用到的纯工具函数和常量（不含 React 状态） */
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { MOCK_FILES } from "../data/mockData";
import type {
  AppSettings,
  BodyFont,
  CodeFont,
  PaneMode,
  PaneState,
  ResolvedTheme,
  ThemeMode,
} from "../types";

export function resolveTheme(mode: ThemeMode, systemDark: boolean): ResolvedTheme {
  if (mode === "auto") return systemDark ? "dark" : "light";
  return mode;
}

import { IS_MACOS, IS_WINDOWS } from "./platform";
export { COPY_WORD, IS_MACOS, IS_WINDOWS } from "./platform";

/**
 * 快捷键显示：界面文字里的 Mac 写法（⌘O、⇧⌘O）在 Windows 上换成 Ctrl+O、Ctrl+Shift+O。
 * Mac 上原样返回，不动。
 */
export function kb(text: string): string {
  if (!IS_WINDOWS) return text;
  // 「⌘ + 单击」这类修饰键单独出现的写法
  text = text.replace(/⌘(?= \+ )/g, "Ctrl");
  return text.replace(/([⌃⌥⇧⌘]+)([^\s，。）)、…]|$)/g, (_m, mods: string, key: string) => {
    // ⌃⌘1/2/3（排列）在 Windows 上是 Ctrl+Alt+数字
    const ctrl = mods.includes("⌘") || mods.includes("⌃");
    const alt = mods.includes("⌥") || (mods.includes("⌃") && mods.includes("⌘"));
    const shift = mods.includes("⇧");
    const parts = [ctrl ? "Ctrl" : "", alt ? "Alt" : "", shift ? "Shift" : ""].filter(Boolean);
    const k = key === "−" ? "-" : key;
    return parts.join("+") + (k ? "+" + k : "");
  });
}

export function nativeDragPosToClient(
  x: number,
  y: number,
): { x: number; y: number } {
  // wry 在 macOS 下直接返回 Cocoa 逻辑点坐标，无需再除以 devicePixelRatio
  if (IS_MACOS) return { x, y };
  const dpr = window.devicePixelRatio || 1;
  return { x: x / dpr, y: y / dpr };
}

export function resolveCurrentWebviewLabel(): string {
  try {
    return getCurrentWebview().label || "main";
  } catch {
    return "main";
  }
}

export interface DetachedPaneInit {
  filePath: string | null;
  mockFileName: string | null;
  mode: PaneMode;
  scrollRatio: number;
}

export function extractPaneSnippet(pane: PaneState): string {
  const raw = pane.doc
    ? pane.doc.content
    : pane.mockFileName
      ? (MOCK_FILES[pane.mockFileName]?.src ?? "")
      : "";
  if (!raw.trim()) {
    return pane.doc || pane.mockFileName
      ? "（空白文档）"
      : "空栏位 — 可打开或拖入笔记";
  }
  const cleaned = raw
    .replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "")
    .replace(/[#>*`_~\[\]]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned.length > 90 ? `${cleaned.slice(0, 90)}…` : cleaned;
}

export const LINE_HEIGHT_CSS: Record<AppSettings["lineHeight"], string> = {
  compact: "1.6",
  normal: "1.8",
  loose: "2.1",
};

export const BODY_FONT_CSS: Record<BodyFont, string> = {
  pingfang: IS_WINDOWS
    ? '"Segoe UI Variable Text", "Segoe UI", "Microsoft YaHei UI", sans-serif'
    : '-apple-system, "PingFang SC", "Helvetica Neue", "Segoe UI", "Microsoft YaHei UI", sans-serif',
  songti: '"Songti SC", "STSong", SimSun, serif',
  lxgw: '"LXGW WenKai", "Kaiti SC", STKaiti, KaiTi, serif',
};

/** 系统的文件管理器叫法（界面提示里用） */
export const FILE_MANAGER = IS_WINDOWS ? "文件资源管理器" : "Finder";

// Windows 没有 SF Mono / Menlo：同一个设置值在 Windows 上换成系统自带的 Consolas / Cascadia Mono，
// 设置项的值不变，Mac 和 Windows 共用一份设置文件也不会乱
export const CODE_FONT_CSS: Record<CodeFont, string> = IS_WINDOWS
  ? {
      "sf-mono": 'Consolas, "Cascadia Mono", monospace',
      menlo: '"Cascadia Mono", Consolas, monospace',
      jetbrains: '"JetBrains Mono", Consolas, monospace',
    }
  : {
      "sf-mono": '"SF Mono", Menlo, Consolas, monospace',
      menlo: 'Menlo, "SF Mono", Consolas, monospace',
      jetbrains: '"JetBrains Mono", "SF Mono", Menlo, Consolas, monospace',
    };

/** 设置里字体选项的名字：同一个值在两个系统上显示各自真实用到的字体 */
export const BODY_FONT_LABEL: Record<BodyFont, string> = {
  pingfang: IS_WINDOWS ? "微软雅黑（系统默认）" : "苹方（系统默认）",
  songti: "宋体",
  lxgw: "霞鹜文楷",
};

export const CODE_FONT_LABEL: Record<CodeFont, string> = {
  "sf-mono": IS_WINDOWS ? "Consolas（系统默认）" : "SF Mono",
  menlo: IS_WINDOWS ? "Cascadia Mono" : "Menlo",
  jetbrains: "JetBrains Mono",
};

export function isPaneDirty(pane: PaneState): boolean {
  return Boolean(
    pane.mode === "edit" &&
      pane.doc &&
      pane.draftContent != null &&
      pane.draftContent !== pane.doc.content,
  );
}

let paneSeq = 2;

/** 恢复上次的栏时登记它的编号（pane-N），让 nextPaneId 从更大的数开始 */
export function reservePaneId(id: string): void {
  const m = /^pane-(\d+)$/.exec(id);
  if (m) paneSeq = Math.max(paneSeq, Number(m[1]));
}

export function nextPaneId(): string {
  paneSeq += 1;
  return `pane-${paneSeq}`;
}

export function createInitialPane(): PaneState {
  return {
    id: "pane-1",
    doc: null,
    mockFileName: null,
    mode: "preview",
    scrollRatio: 0,
    pendingHeading: null,
    refreshFlash: false,
    history: [],
    historyIdx: -1,
  };
}

/** 系统拖放事件（Finder 拖文件进窗口）的载荷 */
export type NativeDragPayload =
  | { type: "enter"; paths: string[]; position: { x: number; y: number } }
  | { type: "over"; position: { x: number; y: number } }
  | { type: "drop"; paths: string[]; position: { x: number; y: number } }
  | { type: "leave" };
