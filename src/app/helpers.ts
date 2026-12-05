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

export const IS_MACOS = /mac/i.test(navigator.platform || navigator.userAgent);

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
  pingfang: '-apple-system, "PingFang SC", "Helvetica Neue", sans-serif',
  songti: '"Songti SC", "STSong", SimSun, serif',
  lxgw: '"LXGW WenKai", "Kaiti SC", STKaiti, serif',
};

export const CODE_FONT_CSS: Record<CodeFont, string> = {
  "sf-mono": '"SF Mono", Menlo, monospace',
  menlo: 'Menlo, "SF Mono", monospace',
  jetbrains: '"JetBrains Mono", "SF Mono", Menlo, monospace',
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
