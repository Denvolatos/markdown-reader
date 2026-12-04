import {
  type CSSProperties,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { readTextFile } from "@tauri-apps/plugin-fs";
import { LayoutFab } from "./components/LayoutFab";
import { PaneCard } from "./components/PaneCard";
import { QuickOpenModal } from "./components/QuickOpenModal";
import { SettingsModal } from "./components/SettingsModal";
import { Sidebar } from "./components/Sidebar";
import { TitleBar } from "./components/TitleBar";
import { UnsavedChoice, UnsavedModal } from "./components/UnsavedModal";
import { MOCK_FILES, MOCK_TREE } from "./data/mockData";
import {
  CODE_EXTS,
  detectFileType,
  getExtension,
  HTML_EXTS,
  IMG_EXTS,
  isExtEnabledBySettings,
  renderCodeToSafeHtml,
} from "./fs/fileTypes";
import { filterFolderTree, scanFolder } from "./fs/folderScanner";
import { useFolderWatcher } from "./hooks/useFolderWatcher";
import { basename, parentDirName } from "./markdown/pathUtils";
import {
  prepareMarkdownContext,
  renderMarkdownToSafeHtml,
} from "./markdown/renderMarkdown";
import { toggleTaskAtLine } from "./markdown/taskList";
import {
  clampFontSize,
  DEFAULT_SETTINGS,
  loadPersistedState,
  saveRecentFiles,
  saveSettings,
  saveWorkspace,
} from "./store/settingsStore";
import {
  AppSettings,
  BodyFont,
  ClosedPaneRecord,
  CodeFont,
  DropTarget,
  FolderIndex,
  LayoutMode,
  PaneMode,
  PaneState,
  PersistedWorkspace,
  RealDocument,
  ResolvedTheme,
  SettingsSectionId,
  ThemeMode,
} from "./types";

function resolveTheme(mode: ThemeMode, systemDark: boolean): ResolvedTheme {
  if (mode === "auto") return systemDark ? "dark" : "light";
  return mode;
}

const IS_MACOS = /mac/i.test(navigator.platform || navigator.userAgent);

function nativeDragPosToClient(
  x: number,
  y: number,
): { x: number; y: number } {
  // wry 在 macOS 下直接返回 Cocoa 逻辑点坐标，无需再除以 devicePixelRatio
  if (IS_MACOS) return { x, y };
  const dpr = window.devicePixelRatio || 1;
  return { x: x / dpr, y: y / dpr };
}

function resolveCurrentWebviewLabel(): string {
  try {
    return getCurrentWebview().label || "main";
  } catch {
    return "main";
  }
}

interface DetachedPaneInit {
  filePath: string | null;
  mockFileName: string | null;
  mode: PaneMode;
  scrollRatio: number;
}

function extractPaneSnippet(pane: PaneState): string {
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

const LINE_HEIGHT_CSS: Record<AppSettings["lineHeight"], string> = {
  compact: "1.6",
  normal: "1.8",
  loose: "2.1",
};

const BODY_FONT_CSS: Record<BodyFont, string> = {
  pingfang: '-apple-system, "PingFang SC", "Helvetica Neue", sans-serif',
  songti: '"Songti SC", "STSong", SimSun, serif',
  lxgw: '"LXGW WenKai", "Kaiti SC", STKaiti, serif',
};

const CODE_FONT_CSS: Record<CodeFont, string> = {
  "sf-mono": '"SF Mono", Menlo, monospace',
  menlo: 'Menlo, "SF Mono", monospace',
  jetbrains: '"JetBrains Mono", "SF Mono", Menlo, monospace',
};

function isPaneDirty(pane: PaneState): boolean {
  return Boolean(
    pane.mode === "edit" &&
      pane.doc &&
      pane.draftContent != null &&
      pane.draftContent !== pane.doc.content,
  );
}

let paneSeq = 2;
function nextPaneId(): string {
  paneSeq += 1;
  return `pane-${paneSeq}`;
}

function createInitialPane(): PaneState {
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

export function App() {
  const currentWebviewLabel = useRef(resolveCurrentWebviewLabel()).current;
  const isDetachedWindow = currentWebviewLabel !== "main";

  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [settingsLoaded, setSettingsLoaded] = useState(false);
  const [workspaceLoaded, setWorkspaceLoaded] = useState(false);
  const [fontSize, setFontSize] = useState<number>(
    DEFAULT_SETTINGS.defaultFontSize,
  );
  const [recentFiles, setRecentFiles] = useState<string[]>([]);
  const [systemDark, setSystemDark] = useState<boolean>(() =>
    window.matchMedia("(prefers-color-scheme: dark)").matches,
  );
  const [sidebarHidden, setSidebarHidden] = useState(false);
  const [panes, setPanes] = useState<PaneState[]>(() => [createInitialPane()]);
  const [activeId, setActiveId] = useState<string>("pane-1");
  const [layout, setLayout] = useState<LayoutMode>("row");
  const [sizes, setSizes] = useState<number[]>([1]);
  const [closedPanes, setClosedPanes] = useState<ClosedPaneRecord[]>([]);
  const [dropTarget, setDropTarget] = useState<DropTarget | null>(null);
  const [draggingGutterIdx, setDraggingGutterIdx] = useState<number | null>(
    null,
  );
  const [paneDrag, setPaneDrag] = useState<{
    fromId: string;
    label: string;
    modeBadge: string;
    snippet: string;
    x: number;
    y: number;
    targetId: string | null;
    detach: boolean;
    mergeTarget: string | null;
  } | null>(null);
  const [mergeHover, setMergeHover] = useState<{
    active: boolean;
    title: string;
  }>({ active: false, title: "" });
  const [reorderTick, setReorderTick] = useState(0);
  const flipRectsRef = useRef<Record<string, DOMRect>>({});
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsSection, setSettingsSection] =
    useState<SettingsSectionId>("look");
  const [quickOpenOpen, setQuickOpenOpen] = useState(false);
  const [openedFolder, setOpenedFolder] = useState<string | null>(null);
  const [folderIndex, setFolderIndex] = useState<FolderIndex | null>(null);
  const [gridRowSizes, setGridRowSizes] = useState<number[]>([]);
  const [gridColSizes, setGridColSizes] = useState<
    Record<number, [number, number]>
  >({});
  const [unsavedPrompt, setUnsavedPrompt] = useState<{
    title: string;
    message: string;
    resolve: (choice: UnsavedChoice) => void;
  } | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const toastTimerRef = useRef<number | null>(null);
  const refreshTimersRef = useRef<Record<string, number>>({});
  const scrollRatiosRef = useRef<Record<string, number>>({});
  const recentSavedRef = useRef<
    Record<string, { content: string; at: number }>
  >({});
  const closingApprovedRef = useRef<boolean>(false);
  const lastMenuZoomAtRef = useRef<number>(0);
  const sidebarDragRef = useRef<
    { kind: "mock"; name: string } | { kind: "real"; path: string } | null
  >(null);
  const mockDragEndTimerRef = useRef<number | null>(null);
  const folderIndexRef = useRef<FolderIndex | null>(null);
  folderIndexRef.current = folderIndex;
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const panesRef = useRef(panes);
  panesRef.current = panes;
  const sizesRef = useRef(sizes);
  sizesRef.current = sizes;
  const activeIdRef = useRef(activeId);
  activeIdRef.current = activeId;
  const splitContainerRef = useRef<HTMLDivElement>(null);
  const workspaceRef = useRef<HTMLElement>(null);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToastMsg(null);
    }, 2200);
  }, []);

  const triggerPaneRefreshFlash = useCallback((paneId: string) => {
    setPanes((prev) =>
      prev.map((p) => (p.id === paneId ? { ...p, refreshFlash: true } : p)),
    );
    const prevTimer = refreshTimersRef.current[paneId];
    if (prevTimer !== undefined) {
      window.clearTimeout(prevTimer);
    }
    refreshTimersRef.current[paneId] = window.setTimeout(() => {
      setPanes((prev) =>
        prev.map((p) => (p.id === paneId ? { ...p, refreshFlash: false } : p)),
      );
      delete refreshTimersRef.current[paneId];
    }, 2000);
  }, []);

  const loadRealDocument = useCallback(
    async (filePath: string): Promise<RealDocument> => {
      const name = basename(filePath);
      const folderName = parentDirName(filePath);
      const fileType = detectFileType(name);
      if (!fileType) {
        throw new Error(`暂不支持该文件类型：${name}`);
      }

      if (fileType === "img") {
        return {
          kind: "real",
          path: filePath,
          name,
          folderName,
          fileType,
          content: "",
          renderedHtml: "",
          properties: [],
          mediaSrc: convertFileSrc(filePath),
          deleted: false,
          refreshTick: 0,
        };
      }

      if (fileType === "pdf") {
        return {
          kind: "real",
          path: filePath,
          name,
          folderName,
          fileType,
          content: "",
          renderedHtml: "",
          properties: [],
          deleted: false,
          refreshTick: 0,
        };
      }

      const content = await readTextFile(filePath);
      let renderedHtml = "";
      let properties: RealDocument["properties"] = [];
      let codeLang: string | undefined;

      if (fileType === "md") {
        const ctx = await prepareMarkdownContext(
          content,
          filePath,
          folderIndexRef.current,
        );
        const rendered = renderMarkdownToSafeHtml(content, ctx);
        renderedHtml = rendered.html;
        properties = rendered.properties;
      } else if (fileType === "code") {
        const rendered = renderCodeToSafeHtml(content, getExtension(name));
        renderedHtml = rendered.html;
        codeLang = rendered.lang;
      }

      return {
        kind: "real",
        path: filePath,
        name,
        folderName,
        fileType,
        content,
        renderedHtml,
        properties,
        codeLang,
        deleted: false,
        refreshTick: 0,
      };
    },
    [],
  );

  const recordRecentFile = useCallback((filePath: string) => {
    setRecentFiles((prev) => {
      const next = [filePath, ...prev.filter((p) => p !== filePath)].slice(
        0,
        settingsRef.current.recentLimit,
      );
      void saveRecentFiles(next);
      void invoke("update_recent_menu", { paths: next }).catch(() => {});
      return next;
    });
  }, []);

  const clearRecentFiles = useCallback(() => {
    setRecentFiles([]);
    void saveRecentFiles([]);
    void invoke("update_recent_menu", { paths: [] }).catch(() => {});
  }, []);

  const confirmUnsaved = useCallback(
    (title: string, message: string): Promise<UnsavedChoice> =>
      new Promise((resolve) => {
        setUnsavedPrompt((prev) => {
          if (prev) prev.resolve("cancel");
          return { title, message, resolve };
        });
      }),
    [],
  );

  const handleUnsavedChoice = useCallback((choice: UnsavedChoice) => {
    setUnsavedPrompt((prev) => {
      if (prev) {
        prev.resolve(choice);
      }
      return null;
    });
  }, []);

  const savePaneEdit = useCallback(
    async (
      paneId: string,
      opts?: { silent?: boolean },
    ): Promise<boolean> => {
      const target = panesRef.current.find((p) => p.id === paneId);
      if (!target || !target.doc || target.mode !== "edit") {
        return false;
      }
      const doc = target.doc;
      const nextContent = target.draftContent ?? doc.content;
      recentSavedRef.current[doc.path] = {
        content: nextContent,
        at: Date.now(),
      };

      try {
        await invoke("save_file_atomic", {
          path: doc.path,
          content: nextContent,
        });
        recentSavedRef.current[doc.path] = {
          content: nextContent,
          at: Date.now(),
        };

        let renderedHtml = "";
        let properties: RealDocument["properties"] = [];
        let codeLang = doc.codeLang;
        if (doc.fileType === "md") {
          const ctx = await prepareMarkdownContext(
            nextContent,
            doc.path,
            folderIndexRef.current,
          );
          const rendered = renderMarkdownToSafeHtml(nextContent, ctx);
          renderedHtml = rendered.html;
          properties = rendered.properties;
        } else if (doc.fileType === "code") {
          const rendered = renderCodeToSafeHtml(
            nextContent,
            getExtension(doc.name),
          );
          renderedHtml = rendered.html;
          codeLang = rendered.lang;
        }

        const nextPanes = panesRef.current.map((p) => {
          if (p.id === paneId && p.doc && p.doc.path === doc.path) {
            return {
              ...p,
              draftContent: nextContent,
              externalConflictContent: null,
              doc: {
                ...p.doc,
                content: nextContent,
                renderedHtml,
                properties,
                codeLang,
                deleted: false,
                refreshTick: (p.doc.refreshTick ?? 0) + 1,
              },
            };
          }
          if (p.doc && p.doc.path === doc.path) {
            if (p.mode === "edit") {
              return nextContent !== p.doc.content
                ? { ...p, externalConflictContent: nextContent }
                : p;
            }
            return {
              ...p,
              doc: {
                ...p.doc,
                content: nextContent,
                renderedHtml,
                properties,
                codeLang,
                deleted: false,
                refreshTick: (p.doc.refreshTick ?? 0) + 1,
              },
            };
          }
          return p;
        });

        panesRef.current = nextPanes;
        setPanes(nextPanes);
        if (!opts?.silent) showToast("已保存");
        return true;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        showToast(`保存失败：${msg}`);
        return false;
      }
    },
    [showToast],
  );

  const enterEditMode = useCallback(
    (paneId: string) => {
      const target = panesRef.current.find((p) => p.id === paneId);
      if (!target) return;
      if (!target.doc) {
        showToast("示例文件仅供预览，请先按 ⌘O 打开真实笔记后再编辑");
        return;
      }
      if (!["md", "txt", "code", "html"].includes(target.doc.fileType)) {
        showToast("该文件类型为只读查看，暂不支持编辑");
        return;
      }
      if (target.mode === "edit") return;

      const preEditMode: "preview" | "source" =
        target.mode === "source" || target.doc.fileType === "txt"
          ? "source"
          : "preview";

      const nextPanes = panesRef.current.map((p) =>
        p.id === paneId && p.doc
          ? {
              ...p,
              mode: "edit" as const,
              preEditMode,
              draftContent: p.doc.content,
              externalConflictContent: null,
            }
          : p,
      );
      panesRef.current = nextPanes;
      setPanes(nextPanes);
    },
    [showToast],
  );

  const discardPaneEdit = useCallback((paneId: string) => {
    const nextPanes = panesRef.current.map((p) => {
      if (p.id !== paneId) return p;
      const fallbackMode: PaneMode =
        p.preEditMode ??
        (p.doc?.fileType === "txt" ? "source" : settingsRef.current.defaultView);
      return {
        ...p,
        mode: fallbackMode,
        draftContent: null,
        externalConflictContent: null,
      };
    });
    panesRef.current = nextPanes;
    setPanes(nextPanes);
  }, []);

  const handleChangeDraft = useCallback(
    (paneId: string, nextDraft: string) => {
      const nextPanes = panesRef.current.map((p) =>
        p.id === paneId ? { ...p, draftContent: nextDraft } : p,
      );
      panesRef.current = nextPanes;
      setPanes(nextPanes);
    },
    [],
  );

  // 自动保存：编辑中停止输入 1.5 秒后静默保存（有外部冲突时不自动保存）
  useEffect(() => {
    if (!settings.autoSave) return;
    const dirty = panes.filter(
      (p) =>
        p.mode === "edit" &&
        p.doc &&
        p.draftContent != null &&
        p.draftContent !== p.doc.content &&
        p.externalConflictContent == null,
    );
    if (dirty.length === 0) return;
    const timer = window.setTimeout(() => {
      dirty.forEach((p) => void savePaneEdit(p.id, { silent: true }));
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [panes, settings.autoSave, savePaneEdit]);

  // 同步滚动：同一文件开在多栏时，按滚动比例带动其他栏
  const syncLockRef = useRef<Set<string>>(new Set());
  const syncScrollFrom = useCallback((pid: string, ratio: number) => {
    if (!settingsRef.current.syncScroll) return;
    if (syncLockRef.current.has(pid)) return;
    const path = panesRef.current.find((p) => p.id === pid)?.doc?.path;
    if (!path) return;
    for (const p of panesRef.current) {
      if (p.id === pid || p.doc?.path !== path) continue;
      const body = document.querySelector<HTMLElement>(
        `[data-pane-id="${p.id}"] .pane-body`,
      );
      if (!body) continue;
      const max = body.scrollHeight - body.clientHeight;
      if (max <= 0) continue;
      syncLockRef.current.add(p.id);
      body.scrollTop = ratio * max;
      window.setTimeout(() => syncLockRef.current.delete(p.id), 80);
    }
  }, []);

  const resolveConflict = useCallback(
    async (paneId: string, choice: "external" | "keep") => {
      const target = panesRef.current.find((p) => p.id === paneId);
      if (!target || !target.doc || target.externalConflictContent == null) {
        return;
      }
      const doc = target.doc;
      const extContent = target.externalConflictContent;

      if (choice === "external") {
        let renderedHtml = "";
        let properties: RealDocument["properties"] = [];
        if (doc.fileType === "md") {
          const ctx = await prepareMarkdownContext(
            extContent,
            doc.path,
            folderIndexRef.current,
          );
          const rendered = renderMarkdownToSafeHtml(extContent, ctx);
          renderedHtml = rendered.html;
          properties = rendered.properties;
        }
        const nextPanes = panesRef.current.map((p) =>
          p.id === paneId && p.doc && p.doc.path === doc.path
            ? {
                ...p,
                draftContent: extContent,
                externalConflictContent: null,
                doc: {
                  ...p.doc,
                  content: extContent,
                  renderedHtml,
                  properties,
                  deleted: false,
                  refreshTick: (p.doc.refreshTick ?? 0) + 1,
                },
              }
            : p,
        );
        panesRef.current = nextPanes;
        setPanes(nextPanes);
        showToast("已载入外部最新版本");
        return;
      }

      const nextPanes = panesRef.current.map((p) =>
        p.id === paneId && p.doc && p.doc.path === doc.path
          ? {
              ...p,
              externalConflictContent: null,
              doc: {
                ...p.doc,
                content: extContent,
                deleted: false,
              },
            }
          : p,
      );
      panesRef.current = nextPanes;
      setPanes(nextPanes);
      showToast("已保留你的修改，按 ⌘S 将覆盖磁盘文件");
    },
    [showToast],
  );

  const guardPaneDirty = useCallback(
    async (paneId: string): Promise<boolean> => {
      const pane = panesRef.current.find((p) => p.id === paneId);
      if (!pane || !isPaneDirty(pane)) return true;
      const name = pane.doc?.name ?? "当前文件";
      const choice = await confirmUnsaved(
        `是否保存对「${name}」的修改？`,
        "如果选择不保存，刚才在编辑模式里的修改将会丢失。",
      );
      if (choice === "cancel") return false;
      if (choice === "save") return savePaneEdit(paneId);
      discardPaneEdit(paneId);
      return true;
    },
    [confirmUnsaved, discardPaneEdit, savePaneEdit],
  );

  const guardAllDirty = useCallback(async (): Promise<boolean> => {
    const dirtyPanes = panesRef.current.filter(isPaneDirty);
    if (dirtyPanes.length === 0) return true;
    const title =
      dirtyPanes.length === 1
        ? `是否保存对「${dirtyPanes[0].doc!.name}」的修改？`
        : `有 ${dirtyPanes.length} 份笔记尚未保存，是否先保存？`;
    const choice = await confirmUnsaved(
      title,
      "关闭窗口前可以选择保存修改，或放弃本次修改直接关闭。",
    );
    if (choice === "cancel") return false;
    if (choice === "discard") {
      for (const dp of dirtyPanes) {
        discardPaneEdit(dp.id);
      }
      return true;
    }
    for (const dp of dirtyPanes) {
      const ok = await savePaneEdit(dp.id);
      if (!ok) return false;
    }
    return true;
  }, [confirmUnsaved, discardPaneEdit, savePaneEdit]);

  const openRealFileInPane = useCallback(
    async (
      filePath: string,
      options?: {
        targetPaneId?: string;
        openInNewPane?: boolean;
        insertAfterPaneId?: string;
        heading?: string;
        pushHistory?: boolean;
      },
    ) => {
      try {
        const checkType = detectFileType(basename(filePath));
        const curSettings = settingsRef.current;
        if (!checkType) {
          showToast("暂不支持该文件类型");
          return;
        }
        if (checkType === "pdf" && !curSettings.enablePdf) {
          showToast("PDF 支持当前已关闭，可在「设置 → 文件类型」中开启");
          return;
        }
        if (checkType === "code" && !curSettings.enableCode) {
          showToast("代码文件支持当前已关闭，可在「设置 → 文件类型」中开启");
          return;
        }
        if (
          (checkType === "img" || checkType === "html") &&
          !curSettings.enableMediaHtml
        ) {
          showToast("图片与网页支持当前已关闭，可在「设置 → 文件类型」中开启");
          return;
        }

        const curPrev = panesRef.current;
        if (!(options?.openInNewPane || curPrev.length === 0)) {
          const targetId = options?.targetPaneId ?? activeIdRef.current;
          const targetExists = curPrev.some((p) => p.id === targetId);
          const effectiveId = targetExists ? targetId : curPrev[0].id;
          if (!(await guardPaneDirty(effectiveId))) return;
        }

        const doc = await loadRealDocument(filePath);
        recordRecentFile(filePath);
        const nextMode: PaneMode =
          doc.fileType === "txt"
            ? "source"
            : doc.fileType === "pdf" || doc.fileType === "img"
              ? "preview"
              : settingsRef.current.defaultView;
        const prev = panesRef.current;

        // 1. 显式在旁边新开一栏
        if (options?.openInNewPane || prev.length === 0) {
          const newId = nextPaneId();
          const newPane: PaneState = {
            id: newId,
            doc,
            mockFileName: null,
            mode: nextMode,
            scrollRatio: 0,
            pendingHeading: options?.heading || null,
            refreshFlash: false,
            history: [filePath],
            historyIdx: 0,
            draftContent: null,
            externalConflictContent: null,
          };
          const anchorId = options?.insertAfterPaneId ?? activeIdRef.current;
          const anchorIdx = prev.findIndex((p) => p.id === anchorId);
          const insertAt = anchorIdx >= 0 ? anchorIdx + 1 : prev.length;
          const nextPanes = [...prev];
          nextPanes.splice(insertAt, 0, newPane);

          const oldSizes = sizesRef.current;
          const nextSizes =
            oldSizes.length === prev.length ? [...oldSizes] : prev.map(() => 1);
          const avg =
            nextSizes.reduce((acc, v) => acc + v, 0) /
            Math.max(1, nextSizes.length);
          nextSizes.splice(insertAt, 0, avg || 1);

          panesRef.current = nextPanes;
          sizesRef.current = nextSizes;
          activeIdRef.current = newId;
          setPanes(nextPanes);
          setSizes(nextSizes);
          setActiveId(newId);
          return;
        }

        // 2. 在指定栏或当前栏打开
        const targetId = options?.targetPaneId ?? activeIdRef.current;
        const targetExists = prev.some((p) => p.id === targetId);
        const effectiveId = targetExists ? targetId : prev[0].id;

        const nextPanes = prev.map((p) => {
          if (p.id !== effectiveId) return p;
          const shouldPush = options?.pushHistory !== false;
          let history = p.history;
          let historyIdx = p.historyIdx;
          if (shouldPush) {
            const sliced = p.history.slice(0, p.historyIdx + 1);
            if (sliced[sliced.length - 1] !== filePath) {
              sliced.push(filePath);
            }
            history = sliced;
            historyIdx = sliced.length - 1;
          }
          return {
            ...p,
            doc,
            mockFileName: null,
            mode: nextMode,
            scrollRatio: 0,
            pendingHeading: options?.heading || null,
            refreshFlash: false,
            history,
            historyIdx,
            draftContent: null,
            preEditMode: undefined,
            externalConflictContent: null,
          };
        });

        panesRef.current = nextPanes;
        activeIdRef.current = effectiveId;
        setPanes(nextPanes);
        setActiveId(effectiveId);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        showToast(`无法读取文件：${msg}`);
      }
    },
    [guardPaneDirty, loadRealDocument, recordRecentFile, showToast],
  );

  // 启动时加载保存的设置、最近打开和上次工作区，再接收冷启动双击的文件
  useEffect(() => {
    let disposed = false;

    void (async () => {
      const { settings: loaded, recentFiles: rec, workspace } =
        await loadPersistedState();
      if (disposed) return;

      setSettings(loaded);
      setFontSize(loaded.defaultFontSize);
      setRecentFiles(rec);
      setSettingsLoaded(true);
      void invoke("update_recent_menu", { paths: rec }).catch(() => {});

      if (isDetachedWindow) {
        setLayout("row");
        setSidebarHidden(true);
        let init: DetachedPaneInit | null = null;
        try {
          init = await invoke<DetachedPaneInit | null>("take_detached_init");
        } catch {
          init = null;
        }
        if (disposed) return;

        const paneId = "pane-detached-1";
        let pane: PaneState;
        if (init?.filePath) {
          scrollRatiosRef.current[paneId] = init.scrollRatio || 0;
          try {
            const doc = await loadRealDocument(init.filePath);
            pane = {
              id: paneId,
              doc,
              mockFileName: null,
              mode: doc.fileType === "txt" ? "source" : init.mode,
              scrollRatio: init.scrollRatio || 0,
              pendingHeading: null,
              refreshFlash: false,
              history: [init.filePath],
              historyIdx: 0,
            };
          } catch {
            const name = basename(init.filePath);
            pane = {
              id: paneId,
              doc: {
                kind: "real",
                path: init.filePath,
                name,
                folderName: parentDirName(init.filePath),
                fileType: detectFileType(name) ?? "txt",
                content: "",
                renderedHtml: "",
                properties: [],
                deleted: true,
                refreshTick: 0,
              },
              mockFileName: null,
              mode: init.mode,
              scrollRatio: 0,
              pendingHeading: null,
              refreshFlash: false,
              history: [init.filePath],
              historyIdx: 0,
            };
          }
        } else if (init?.mockFileName) {
          scrollRatiosRef.current[paneId] = init.scrollRatio || 0;
          pane = {
            id: paneId,
            doc: null,
            mockFileName: init.mockFileName,
            mode: init.mode,
            scrollRatio: init.scrollRatio || 0,
            pendingHeading: null,
            refreshFlash: false,
            history: [],
            historyIdx: -1,
          };
        } else {
          pane = {
            id: paneId,
            doc: null,
            mockFileName: null,
            mode: loaded.defaultView,
            scrollRatio: 0,
            pendingHeading: null,
            refreshFlash: false,
            history: [],
            historyIdx: -1,
          };
        }

        if (!disposed) {
          panesRef.current = [pane];
          sizesRef.current = [1];
          activeIdRef.current = paneId;
          setPanes([pane]);
          setSizes([1]);
          setActiveId(paneId);
          setWorkspaceLoaded(true);
        }
        return;
      }

      let restoredPanes: PaneState[] | null = null;
      if (loaded.restoreOnLaunch && workspace) {
        const restoredLayout: LayoutMode =
          workspace.layout === "col" || workspace.layout === "grid"
            ? workspace.layout
            : "row";
        setLayout(restoredLayout);
        setSidebarHidden(!!workspace.sidebarHidden);

        if (workspace.folder) {
          try {
            const scanned = await scanFolder(workspace.folder);
            if (disposed) return;
            folderIndexRef.current = scanned;
            setOpenedFolder(scanned.rootPath);
            setFolderIndex(scanned);
          } catch {
            // 原文件夹不可用时保留空侧边栏，不阻碍窗口启动
          }
        }

        if (workspace.panes.length > 0) {
          const built = await Promise.all(
            workspace.panes.map(async (saved, idx) => {
              const id = saved.id || `pane-restored-${idx + 1}`;
              scrollRatiosRef.current[id] = saved.scrollRatio || 0;
                if (saved.path) {
                  try {
                    const doc = await loadRealDocument(saved.path);
                    const safeSavedMode: PaneMode =
                      doc.fileType === "txt"
                        ? "source"
                        : saved.mode === "edit"
                          ? loaded.defaultView
                          : saved.mode;
                    return {
                      id,
                      doc,
                      mockFileName: null,
                      mode: safeSavedMode,
                      scrollRatio: saved.scrollRatio || 0,
                      pendingHeading: null,
                      refreshFlash: false,
                      history: [saved.path],
                      historyIdx: 0,
                    } satisfies PaneState;
                  } catch {
                    const name = basename(saved.path);
                    const safeSavedMode: PaneMode =
                      saved.mode === "edit" ? loaded.defaultView : saved.mode;
                    return {
                      id,
                      doc: {
                        kind: "real",
                        path: saved.path,
                        name,
                        folderName: parentDirName(saved.path),
                        fileType: detectFileType(name) ?? "txt",
                        content: "",
                        renderedHtml: "",
                        properties: [],
                        deleted: true,
                        refreshTick: 0,
                      },
                      mockFileName: null,
                      mode: safeSavedMode,
                      scrollRatio: 0,
                      pendingHeading: null,
                      refreshFlash: false,
                      history: [saved.path],
                      historyIdx: 0,
                    } satisfies PaneState;
                  }
                }

                const safeMockMode: PaneMode =
                  saved.mode === "edit" ? loaded.defaultView : saved.mode;
                return {
                  id,
                  doc: null,
                  mockFileName: null,
                  mode: safeMockMode,
                  scrollRatio: saved.scrollRatio || 0,
                  pendingHeading: null,
                  refreshFlash: false,
                  history: [],
                  historyIdx: -1,
                } satisfies PaneState;
            }),
          );

          if (disposed) return;
          restoredPanes = built;
          const validActive = built.some((p) => p.id === workspace.activeId)
            ? workspace.activeId
            : built[0].id;
          const restoredSizes =
            workspace.sizes.length === built.length
              ? workspace.sizes
              : built.map(() => 1);
          panesRef.current = built;
          sizesRef.current = restoredSizes;
          activeIdRef.current = validActive;
          setPanes(built);
          setActiveId(validActive);
          setSizes(restoredSizes);
        } else {
          panesRef.current = [];
          sizesRef.current = [];
          activeIdRef.current = "";
          setPanes([]);
          setSizes([]);
          setActiveId("");
        }
      } else {
        const nextInitial = panesRef.current.map((p) => ({
          ...p,
          mode:
            p.mockFileName && MOCK_FILES[p.mockFileName]?.type === "txt"
              ? ("source" as const)
              : loaded.defaultView,
        }));
        panesRef.current = nextInitial;
        setPanes(nextInitial);
      }

      try {
        const coldPaths = await invoke<string[]>("take_opened_files");
        if (!disposed && Array.isArray(coldPaths) && coldPaths.length > 0) {
          const target = coldPaths[coldPaths.length - 1];
          const shouldNewPane =
            loaded.doubleClickBehavior === "new_pane" &&
            (restoredPanes
              ? restoredPanes.some((p) => p.doc || p.mockFileName)
              : false);
          await openRealFileInPane(target, { openInNewPane: shouldNewPane });
        }
      } catch {
        // 忽略非 Tauri 预览环境
      }

      if (!disposed) {
        setWorkspaceLoaded(true);
      }
    })();

    return () => {
      disposed = true;
    };
  }, [isDetachedWindow, loadRealDocument]); // eslint-disable-line react-hooks/exhaustive-deps

  // 持久化设置
  useEffect(() => {
    if (!settingsLoaded) return;
    void saveSettings(settings);
  }, [settings, settingsLoaded]);

  // 持久化工作区（防抖 250ms；仅主窗口保存，避免独立窗口覆盖）
  useEffect(() => {
    if (!workspaceLoaded || isDetachedWindow) return;
    const timer = window.setTimeout(() => {
      const payload: PersistedWorkspace = {
        panes: panes.map((p) => ({
          id: p.id,
          path: p.doc?.path ?? "",
          mockFileName: p.mockFileName,
          mode:
            p.mode === "edit"
              ? (p.preEditMode ??
                (p.doc?.fileType === "txt" ? "source" : settings.defaultView))
              : p.mode,
          scrollRatio: scrollRatiosRef.current[p.id] ?? p.scrollRatio ?? 0,
        })),
        activeId,
        layout,
        sizes: sizes.length === panes.length ? sizes : panes.map(() => 1),
        folder: openedFolder ?? undefined,
        sidebarHidden,
      };
      void saveWorkspace(payload);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [
    activeId,
    isDetachedWindow,
    layout,
    openedFolder,
    panes,
    sidebarHidden,
    sizes,
    workspaceLoaded,
  ]);

  useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  const updateSettings = useCallback((patch: Partial<AppSettings>) => {
    const next = { ...settingsRef.current, ...patch };
    if (patch.defaultFontSize !== undefined) {
      next.defaultFontSize = clampFontSize(patch.defaultFontSize);
      setFontSize(next.defaultFontSize);
    }
    settingsRef.current = next;
    setSettings(next);
    if (patch.recentLimit !== undefined) {
      setRecentFiles((prev) => {
        if (prev.length <= next.recentLimit) return prev;
        const trimmed = prev.slice(0, next.recentLimit);
        void saveRecentFiles(trimmed);
        void invoke("update_recent_menu", { paths: trimmed }).catch(() => {});
        return trimmed;
      });
    }
  }, []);

  const resolvedTheme = resolveTheme(settings.theme, systemDark);

  useEffect(() => {
    const glassOn = settings.liquidGlass;
    document.documentElement.dataset.glass = glassOn ? "on" : "off";
    void invoke("set_liquid_glass", {
      enabled: glassOn,
      resolvedTheme,
    }).catch(() => {});
  }, [settings.liquidGlass, resolvedTheme]);

  const addEmptyPane = useCallback(() => {
    const newId = nextPaneId();
    const blank: PaneState = {
      id: newId,
      doc: null,
      mockFileName: null,
      mode: settingsRef.current.defaultView,
      scrollRatio: 0,
      pendingHeading: null,
      refreshFlash: false,
      history: [],
      historyIdx: -1,
    };
    const prevPanes = panesRef.current;
    const prevSizes = sizesRef.current;
    const baseSizes =
      prevSizes.length === prevPanes.length ? prevSizes : prevPanes.map(() => 1);
    const avg = baseSizes.length
      ? baseSizes.reduce((a, b) => a + b, 0) / baseSizes.length
      : 1;
    const nextPanes = [...prevPanes, blank];
    const nextSizes = [...baseSizes, avg || 1];
    panesRef.current = nextPanes;
    sizesRef.current = nextSizes;
    activeIdRef.current = newId;
    setPanes(nextPanes);
    setSizes(nextSizes);
    setActiveId(newId);
  }, []);

  const closePane = useCallback(
    async (paneId: string) => {
      if (!(await guardPaneDirty(paneId))) return;

      const prev = panesRef.current;
      const idx = prev.findIndex((p) => p.id === paneId);
      if (idx < 0) return;

      const closing = prev[idx];
      if (closing.doc || closing.mockFileName) {
        const closedMode: PaneMode =
          closing.mode === "edit"
            ? (closing.preEditMode ??
              (closing.doc?.fileType === "txt"
                ? "source"
                : settingsRef.current.defaultView))
            : closing.mode;
        setClosedPanes((stack) => [
          ...stack.slice(-19),
          {
            path: closing.doc?.path ?? null,
            mockFileName: closing.mockFileName,
            mode: closedMode,
            scrollRatio:
              scrollRatiosRef.current[closing.id] ?? closing.scrollRatio ?? 0,
            insertIndex: idx,
          },
        ]);
      }

      const nextPanes = prev.filter((p) => p.id !== paneId);
      const oldSizes = sizesRef.current;
      const nextSizes =
        oldSizes.length === prev.length
          ? oldSizes.filter((_, i) => i !== idx)
          : nextPanes.map(() => 1);

      let nextActiveId = activeIdRef.current;
      if (activeIdRef.current === paneId) {
        if (nextPanes.length > 0) {
          const nextIdx = Math.min(idx, nextPanes.length - 1);
          nextActiveId = nextPanes[nextIdx].id;
        } else {
          nextActiveId = "";
        }
      }

      delete scrollRatiosRef.current[paneId];
      panesRef.current = nextPanes;
      sizesRef.current = nextSizes;
      activeIdRef.current = nextActiveId;
      setPanes(nextPanes);
      setSizes(nextSizes);
      if (nextActiveId !== undefined) {
        setActiveId(nextActiveId);
      }
    },
    [guardPaneDirty],
  );

  const reopenClosedPane = useCallback(async () => {
    if (closedPanes.length === 0) {
      showToast("没有可重新打开的栏");
      return;
    }
    const last = closedPanes[closedPanes.length - 1];
    setClosedPanes((prev) => prev.slice(0, -1));

    const newId = nextPaneId();
    scrollRatiosRef.current[newId] = last.scrollRatio || 0;

    let restoredDoc: RealDocument | null = null;
    if (last.path) {
      try {
        restoredDoc = await loadRealDocument(last.path);
      } catch {
        showToast("原文件已不存在，无法重新打开");
        return;
      }
    }

    const newPane: PaneState = {
      id: newId,
      doc: restoredDoc,
      mockFileName: last.mockFileName,
      mode: last.mode,
      scrollRatio: last.scrollRatio || 0,
      pendingHeading: null,
      refreshFlash: false,
      history: last.path ? [last.path] : [],
      historyIdx: last.path ? 0 : -1,
    };

    const prev = panesRef.current;
    const insertAt = Math.min(Math.max(0, last.insertIndex), prev.length);
    const nextPanes = [...prev];
    nextPanes.splice(insertAt, 0, newPane);

    const oldSizes = sizesRef.current;
    const nextSizes =
      oldSizes.length === prev.length ? [...oldSizes] : prev.map(() => 1);
    const avg = nextSizes.length
      ? nextSizes.reduce((a, b) => a + b, 0) / nextSizes.length
      : 1;
    nextSizes.splice(insertAt, 0, avg || 1);

    panesRef.current = nextPanes;
    sizesRef.current = nextSizes;
    activeIdRef.current = newId;
    setPanes(nextPanes);
    setSizes(nextSizes);
    setActiveId(newId);
  }, [closedPanes, loadRealDocument, showToast]);

  const cyclePane = useCallback(
    (delta: 1 | -1) => {
      if (panes.length <= 1) return;
      const curIdx = panes.findIndex((p) => p.id === activeId);
      const base = curIdx >= 0 ? curIdx : 0;
      const nextIdx = (base + delta + panes.length) % panes.length;
      setActiveId(panes[nextIdx].id);
    },
    [activeId, panes],
  );

  const handleWatchedUpdate = useCallback(
    async (paneId: string, newContent: string) => {
      const targetPane = panesRef.current.find((p) => p.id === paneId);
      const targetDoc = targetPane?.doc;
      if (!targetDoc) return;

      const recent = recentSavedRef.current[targetDoc.path];
      if (
        recent &&
        Date.now() - recent.at < 1500 &&
        recent.content === newContent
      ) {
        return;
      }

      if (targetPane.mode === "edit") {
        if (newContent !== targetDoc.content) {
          const nextPanes = panesRef.current.map((p) =>
            p.id === paneId && p.doc && p.doc.path === targetDoc.path
              ? { ...p, externalConflictContent: newContent }
              : p,
          );
          panesRef.current = nextPanes;
          setPanes(nextPanes);
        }
        return;
      }

      let renderedHtml = "";
      let properties: RealDocument["properties"] = [];
      let codeLang = targetDoc.codeLang;
      if (targetDoc.fileType === "md") {
        const ctx = await prepareMarkdownContext(
          newContent,
          targetDoc.path,
          folderIndexRef.current,
        );
        const rendered = renderMarkdownToSafeHtml(newContent, ctx);
        renderedHtml = rendered.html;
        properties = rendered.properties;
      } else if (targetDoc.fileType === "code") {
        const rendered = renderCodeToSafeHtml(
          newContent,
          getExtension(targetDoc.name),
        );
        renderedHtml = rendered.html;
        codeLang = rendered.lang;
      }

      const nextPanes = panesRef.current.map((p) => {
        if (p.id !== paneId || !p.doc || p.doc.path !== targetDoc.path) {
          return p;
        }
        return {
          ...p,
          doc: {
            ...p.doc,
            content: newContent,
            renderedHtml,
            properties,
            codeLang,
            deleted: false,
            refreshTick: (p.doc.refreshTick ?? 0) + 1,
          },
        };
      });
      panesRef.current = nextPanes;
      setPanes(nextPanes);
      triggerPaneRefreshFlash(paneId);
    },
    [triggerPaneRefreshFlash],
  );

  // 任务清单方框：点一下就把源文件那一行的 [ ] / [x] 改掉并存回去
  const taskBusyRef = useRef(false);
  const toggleTask = useCallback(
    async (paneId: string, line: number, nextChecked: boolean) => {
      const pane = panesRef.current.find((p) => p.id === paneId);
      const doc = pane?.doc;
      if (!doc || doc.fileType !== "md" || doc.deleted) return;
      if (
        panesRef.current.some(
          (p) => p.doc?.path === doc.path && isPaneDirty(p),
        )
      ) {
        showToast("这个文件有未保存的编辑，先保存或放弃修改再勾选");
        return;
      }
      if (taskBusyRef.current) return;
      taskBusyRef.current = true;
      try {
        let disk: string;
        try {
          disk = await readTextFile(doc.path);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          showToast(`读取文件失败：${msg}`);
          return;
        }
        // 文件在别处（iCloud 同步、其他编辑器）被改过：先载入最新内容，不覆盖
        if (disk !== doc.content) {
          await handleWatchedUpdate(paneId, disk);
          showToast("文件在别处被修改过，已重新载入，请再点一次");
          return;
        }
        const result = toggleTaskAtLine(disk, line, nextChecked);
        if (!result.ok) {
          showToast("这一项和文件内容对不上，没有修改");
          return;
        }
        const nextContent = result.content;
        recentSavedRef.current[doc.path] = {
          content: nextContent,
          at: Date.now(),
        };
        await invoke("save_file_atomic", {
          path: doc.path,
          content: nextContent,
        });
        recentSavedRef.current[doc.path] = {
          content: nextContent,
          at: Date.now(),
        };

        const ctx = await prepareMarkdownContext(
          nextContent,
          doc.path,
          folderIndexRef.current,
        );
        const rendered = renderMarkdownToSafeHtml(nextContent, ctx);
        const nextPanes = panesRef.current.map((p) => {
          if (!p.doc || p.doc.path !== doc.path) return p;
          return {
            ...p,
            // 编辑模式下没有未保存内容（上面已检查），草稿跟着换成新内容
            draftContent: p.mode === "edit" ? nextContent : p.draftContent,
            doc: {
              ...p.doc,
              content: nextContent,
              renderedHtml: rendered.html,
              properties: rendered.properties,
              deleted: false,
              refreshTick: (p.doc.refreshTick ?? 0) + 1,
            },
          };
        });
        panesRef.current = nextPanes;
        setPanes(nextPanes);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        showToast(`保存失败：${msg}`);
      } finally {
        taskBusyRef.current = false;
      }
    },
    [handleWatchedUpdate, showToast],
  );

  const handleWatchedDelete = useCallback((paneId: string) => {
    setPanes((prev) =>
      prev.map((p) =>
        p.id === paneId && p.doc
          ? { ...p, doc: { ...p.doc, deleted: true } }
          : p,
      ),
    );
  }, []);

  const openFileDialog = useCallback(
    async (targetPaneId?: string) => {
      try {
        const selected = await openDialog({
          multiple: false,
          directory: false,
          filters: [
            { name: "Markdown 笔记", extensions: ["md", "markdown"] },
            { name: "纯文本", extensions: ["txt"] },
            { name: "代码文件", extensions: [...CODE_EXTS] },
            { name: "图片与网页", extensions: [...IMG_EXTS, ...HTML_EXTS] },
            { name: "PDF 文档", extensions: ["pdf"] },
            { name: "所有文件", extensions: ["*"] },
          ],
        });
        if (typeof selected === "string" && selected) {
          await openRealFileInPane(selected, { targetPaneId });
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        showToast(`打开文件失败：${msg}`);
      }
    },
    [openRealFileInPane, showToast],
  );

  const rerenderOpenMarkdownDocs = useCallback(
    async (index: FolderIndex | null) => {
      const mdPanes = panesRef.current.filter(
        (p) => p.doc && p.doc.fileType === "md" && !p.doc.deleted,
      );
      if (mdPanes.length === 0) return;

      const updated = await Promise.all(
        mdPanes.map(async (p) => {
          const doc = p.doc!;
          const ctx = await prepareMarkdownContext(
            doc.content,
            doc.path,
            index,
          );
          const rendered = renderMarkdownToSafeHtml(doc.content, ctx);
          return {
            paneId: p.id,
            path: doc.path,
            html: rendered.html,
            properties: rendered.properties,
          };
        }),
      );

      setPanes((prev) =>
        prev.map((p) => {
          if (!p.doc) return p;
          const match = updated.find(
            (u) => u.paneId === p.id && u.path === p.doc!.path,
          );
          if (!match) return p;
          return {
            ...p,
            doc: {
              ...p.doc,
              renderedHtml: match.html,
              properties: match.properties,
            },
          };
        }),
      );
    },
    [],
  );

  const openRealFolder = useCallback(
    async (dirPath: string) => {
      try {
        const idx = await scanFolder(dirPath);
        folderIndexRef.current = idx;
        setOpenedFolder(idx.rootPath);
        setFolderIndex(idx);
        await rerenderOpenMarkdownDocs(idx);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        showToast(`无法读取文件夹：${msg}`);
      }
    },
    [rerenderOpenMarkdownDocs, showToast],
  );

  const refreshFolderIndex = useCallback(async () => {
    const target = openedFolder;
    if (!target) return;
    try {
      const idx = await scanFolder(target);
      folderIndexRef.current = idx;
      setFolderIndex(idx);
      await rerenderOpenMarkdownDocs(idx);
    } catch {
      // 忽略临时扫描异常
    }
  }, [openedFolder, rerenderOpenMarkdownDocs]);

  const openFolderDialog = useCallback(async () => {
    try {
      const selected = await openDialog({
        directory: true,
        multiple: false,
      });
      if (typeof selected === "string" && selected) {
        await openRealFolder(selected);
        setSidebarHidden(false);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      showToast(`打开文件夹失败：${msg}`);
    }
  }, [openRealFolder, showToast]);

  useFolderWatcher({
    folderPath: isDetachedWindow ? null : openedFolder,
    enabled: !isDetachedWindow && !!openedFolder,
    onChanged: refreshFolderIndex,
  });

  const filteredTree = useMemo(
    () => (folderIndex ? filterFolderTree(folderIndex.tree, settings) : []),
    [folderIndex, settings],
  );

  const navigateHistory = useCallback(
    async (delta: -1 | 1) => {
      const activePane = panes.find((p) => p.id === activeId);
      if (!activePane) return;
      const nextIdx = activePane.historyIdx + delta;
      if (nextIdx < 0 || nextIdx >= activePane.history.length) {
        showToast(delta < 0 ? "已经是最早打开的笔记" : "已经是最后打开的笔记");
        return;
      }
      const nextPath = activePane.history[nextIdx];
      setPanes((prev) =>
        prev.map((p) =>
          p.id === activePane.id ? { ...p, historyIdx: nextIdx } : p,
        ),
      );
      await openRealFileInPane(nextPath, {
        targetPaneId: activePane.id,
        pushHistory: false,
      });
    },
    [activeId, openRealFileInPane, panes, showToast],
  );

  const handleSelectMockFile = useCallback(
    async (name: string, openInNewPane: boolean, targetPaneId?: string) => {
      const file = MOCK_FILES[name];
      const mode: PaneMode =
        file?.type === "txt" ? "source" : settingsRef.current.defaultView;
      const curPrev = panesRef.current;

      if (openInNewPane || curPrev.length === 0) {
        const newId = nextPaneId();
        const newPane: PaneState = {
          id: newId,
          doc: null,
          mockFileName: name,
          mode,
          scrollRatio: 0,
          pendingHeading: null,
          refreshFlash: false,
          history: [],
          historyIdx: -1,
          draftContent: null,
          externalConflictContent: null,
        };
        const anchorId = targetPaneId ?? activeIdRef.current;
        const anchorIdx = curPrev.findIndex((p) => p.id === anchorId);
        const insertAt = anchorIdx >= 0 ? anchorIdx + 1 : curPrev.length;
        const nextPanes = [...curPrev];
        nextPanes.splice(insertAt, 0, newPane);

        const oldSizes = sizesRef.current;
        const nextSizes =
          oldSizes.length === curPrev.length
            ? [...oldSizes]
            : curPrev.map(() => 1);
        const avg = nextSizes.length
          ? nextSizes.reduce((a, b) => a + b, 0) / nextSizes.length
          : 1;
        nextSizes.splice(insertAt, 0, avg || 1);

        panesRef.current = nextPanes;
        sizesRef.current = nextSizes;
        activeIdRef.current = newId;
        setPanes(nextPanes);
        setSizes(nextSizes);
        setActiveId(newId);
        return;
      }

      const effectiveId =
        targetPaneId && curPrev.some((p) => p.id === targetPaneId)
          ? targetPaneId
          : curPrev.some((p) => p.id === activeIdRef.current)
            ? activeIdRef.current
            : curPrev[0].id;
      if (!(await guardPaneDirty(effectiveId))) return;

      const prev = panesRef.current;
      const nextPanes = prev.map((p) =>
        p.id === effectiveId
          ? {
              ...p,
              doc: null,
              mockFileName: name,
              mode,
              scrollRatio: 0,
              pendingHeading: null,
              refreshFlash: false,
              history: [],
              historyIdx: -1,
              draftContent: null,
              preEditMode: undefined,
              externalConflictContent: null,
            }
          : p,
      );

      panesRef.current = nextPanes;
      activeIdRef.current = effectiveId;
      setPanes(nextPanes);
      setActiveId(effectiveId);
    },
    [guardPaneDirty],
  );

  const setPaneMode = useCallback(
    async (paneId: string, mode: PaneMode) => {
      if (mode === "edit") {
        enterEditMode(paneId);
        return;
      }
      const target = panesRef.current.find((p) => p.id === paneId);
      if (!target) return;
      if (target.mode === "edit") {
        const ok = await guardPaneDirty(paneId);
        if (!ok) return;
      }
      const nextPanes = panesRef.current.map((p) => {
        if (p.id !== paneId) return p;
        const effectiveTarget: PaneMode =
          p.doc?.fileType === "txt" && mode === "preview" ? "source" : mode;
        return {
          ...p,
          mode: effectiveTarget,
          draftContent: null,
          externalConflictContent: null,
        };
      });
      panesRef.current = nextPanes;
      setPanes(nextPanes);
    },
    [enterEditMode, guardPaneDirty],
  );

  // ========== 拖拽放置解析（供 Finder 拖入与侧边栏拖入共用） ==========
  const resolveDropTarget = useCallback(
    (clientX: number, clientY: number, currentLayout: LayoutMode): DropTarget | null => {
      const dir: "row" | "col" = currentLayout === "col" ? "col" : "row";
      const paneEls = document.querySelectorAll<HTMLElement>(".pane[data-pane-id]");
      for (const el of paneEls) {
        const rect = el.getBoundingClientRect();
        if (
          clientX >= rect.left &&
          clientX <= rect.right &&
          clientY >= rect.top &&
          clientY <= rect.bottom
        ) {
          const isEmptyPane = el.dataset.paneEmpty === "true";
          const isNew = isEmptyPane
            ? false
            : dir === "row"
              ? clientX > rect.left + rect.width * 0.65
              : clientY > rect.top + rect.height * 0.65;
          return {
            targetPaneId: el.dataset.paneId ?? null,
            zone: isNew ? "new" : "here",
            dir,
          };
        }
      }
      const wsRect = workspaceRef.current?.getBoundingClientRect();
      if (
        wsRect &&
        clientX >= wsRect.left &&
        clientX <= wsRect.right &&
        clientY >= wsRect.top &&
        clientY <= wsRect.bottom
      ) {
        return { targetPaneId: null, zone: "empty", dir };
      }
      return null;
    },
    [],
  );

  const applyDroppedPaths = useCallback(
    async (paths: string[], target: DropTarget | null) => {
      if (!paths.length) return;
      const validPaths: string[] = [];
      let rejectedExt: string | null = null;

      for (const filePath of paths) {
        const name = basename(filePath);
        const ext = getExtension(name);
        if (isExtEnabledBySettings(ext, settings)) {
          validPaths.push(filePath);
        } else if (!rejectedExt) {
          rejectedExt = ext || "未知格式";
        }
      }

      if (rejectedExt) {
        if (rejectedExt === "pdf" && !settings.enablePdf) {
          showToast("PDF 支持当前已关闭，可在「设置 → 文件类型」中开启");
        } else {
          showToast(`暂不支持 .${rejectedExt} 文件`);
        }
      }
      if (!validPaths.length) return;

      if (!target || target.zone === "empty" || !target.targetPaneId) {
        const activePane = panes.find((p) => p.id === activeId);
        const reuseEmpty =
          panes.length === 1 && activePane && !activePane.doc && !activePane.mockFileName;
        if (reuseEmpty && activePane) {
          await openRealFileInPane(validPaths[0], { targetPaneId: activePane.id });
          for (const extra of validPaths.slice(1)) {
            await openRealFileInPane(extra, { openInNewPane: true });
          }
        } else {
          for (const p of validPaths) {
            await openRealFileInPane(p, { openInNewPane: true });
          }
        }
        return;
      }

      if (target.zone === "here") {
        await openRealFileInPane(validPaths[0], {
          targetPaneId: target.targetPaneId,
        });
        let afterId = target.targetPaneId;
        for (const extra of validPaths.slice(1)) {
          await openRealFileInPane(extra, {
            openInNewPane: true,
            insertAfterPaneId: afterId,
          });
        }
        return;
      }

      // target.zone === "new"
      let afterId = target.targetPaneId;
      for (const p of validPaths) {
        await openRealFileInPane(p, {
          openInNewPane: true,
          insertAfterPaneId: afterId,
        });
      }
    },
    [activeId, openRealFileInPane, panes, settings, showToast],
  );

  const applyDroppedPathsRef = useRef(applyDroppedPaths);
  applyDroppedPathsRef.current = applyDroppedPaths;
  const handleSelectMockFileRef = useRef(handleSelectMockFile);
  handleSelectMockFileRef.current = handleSelectMockFile;
  const layoutRef = useRef(layout);
  layoutRef.current = layout;

  type NativeDragPayload =
    | { type: "enter"; paths: string[]; position: { x: number; y: number } }
    | { type: "over"; position: { x: number; y: number } }
    | { type: "drop"; paths: string[]; position: { x: number; y: number } }
    | { type: "leave" };

  const handleNativeDropEvent = useCallback(
    async (payload: NativeDragPayload): Promise<DropTarget | null> => {
      if (payload.type === "leave") {
        setDropTarget(null);
        return null;
      }
      const { x: lx, y: ly } = nativeDragPosToClient(
        payload.position.x,
        payload.position.y,
      );
      const target = resolveDropTarget(lx, ly, layoutRef.current);

      if (payload.type === "enter" || payload.type === "over") {
        setDropTarget(target);
        return target;
      }

      setDropTarget(null);
      if (payload.paths.length > 0) {
        await applyDroppedPathsRef.current(payload.paths, target);
      } else if (sidebarDragRef.current) {
        const dragged = sidebarDragRef.current;
        sidebarDragRef.current = null;
        if (mockDragEndTimerRef.current !== null) {
          window.clearTimeout(mockDragEndTimerRef.current);
          mockDragEndTimerRef.current = null;
        }
        if (dragged.kind === "real") {
          await applyDroppedPathsRef.current([dragged.path], target);
        } else {
          const isNew = target?.zone === "new" || !target?.targetPaneId;
          handleSelectMockFileRef.current(
            dragged.name,
            isNew,
            target?.targetPaneId ?? undefined,
          );
        }
      }
      return target;
    },
    [resolveDropTarget],
  );

  // Tauri 原生拖放监听（onDragDropEvent，同时兜底 macOS 下侧边栏拖拽被 WryWebView 截获的情况）
  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | null = null;

    void getCurrentWebview()
      .onDragDropEvent((event) => {
        if (disposed) return;
        void handleNativeDropEvent(event.payload);
      })
      .then((fn) => {
        if (disposed) fn();
        else unlisten = fn;
      })
      .catch(() => {});

    return () => {
      disposed = true;
      if (unlisten) unlisten();
    };
  }, [handleNativeDropEvent]);

  // 侧边栏 HTML5 内部拖拽处理
  const handleInternalDragOver = useCallback(
    (e: React.DragEvent<HTMLElement>, _paneId: string) => {
      if (!sidebarDragRef.current) return;
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = "copy";
      setDropTarget(resolveDropTarget(e.clientX, e.clientY, layout));
    },
    [layout, resolveDropTarget],
  );

  const handleInternalDragLeave = useCallback(
    (e: React.DragEvent<HTMLElement>) => {
      if (!sidebarDragRef.current) return;
      if (!e.currentTarget.contains(e.relatedTarget as Node)) {
        setDropTarget(null);
      }
    },
    [],
  );

  const handleInternalDrop = useCallback(
    (e: React.DragEvent<HTMLElement>, paneId: string) => {
      const dragged = sidebarDragRef.current;
      if (!dragged) return;
      e.preventDefault();
      e.stopPropagation();
      sidebarDragRef.current = null;
      const target = resolveDropTarget(e.clientX, e.clientY, layout);
      setDropTarget(null);
      if (dragged.kind === "real") {
        void applyDroppedPaths([dragged.path], target);
      } else {
        const isNew = target?.zone === "new";
        handleSelectMockFile(dragged.name, isNew, paneId);
      }
    },
    [applyDroppedPaths, handleSelectMockFile, layout, resolveDropTarget],
  );

  // 分隔缝拖动调大小
  const handleGutterMouseDown = useCallback(
    (e: React.MouseEvent<HTMLDivElement>, gutterIndex: number) => {
      e.preventDefault();
      const splitEl = splitContainerRef.current;
      if (!splitEl) return;
      const paneEls = splitEl.querySelectorAll<HTMLElement>(":scope > .pane");
      const elA = paneEls[gutterIndex];
      const elB = paneEls[gutterIndex + 1];
      if (!elA || !elB) return;

      const horiz = layout !== "col";
      const sizeA = horiz ? elA.offsetWidth : elA.offsetHeight;
      const sizeB = horiz ? elB.offsetWidth : elB.offsetHeight;
      const totalPx = sizeA + sizeB;
      if (totalPx <= 0) return;

      const startPos = horiz ? e.clientX : e.clientY;
      const minPx = horiz ? 180 : 120;
      const baseSizes =
        sizes.length === panes.length ? [...sizes] : panes.map(() => 1);
      const pairWeight = baseSizes[gutterIndex] + baseSizes[gutterIndex + 1];

      setDraggingGutterIdx(gutterIndex);

      const onMove = (ev: MouseEvent) => {
        const delta = (horiz ? ev.clientX : ev.clientY) - startPos;
        const clampedA = Math.min(
          Math.max(minPx, sizeA + delta),
          Math.max(minPx, totalPx - minPx),
        );
        const clampedB = totalPx - clampedA;
        const ratioA = clampedA / totalPx;
        const ratioB = clampedB / totalPx;
        setSizes(() => {
          const next = [...baseSizes];
          next[gutterIndex] = Math.max(0.05, pairWeight * ratioA);
          next[gutterIndex + 1] = Math.max(0.05, pairWeight * ratioB);
          return next;
        });
      };

      const onUp = () => {
        setDraggingGutterIdx(null);
        window.removeEventListener("mousemove", onMove);
        window.removeEventListener("mouseup", onUp);
      };

      window.addEventListener("mousemove", onMove);
      window.addEventListener("mouseup", onUp);
    },
    [layout, panes, sizes],
  );

  const handleGridRowGutterMouseDown = useCallback(
    (e: React.MouseEvent<HTMLDivElement>, rowIndex: number, rowCount: number) => {
      e.preventDefault();
      const rootEl = splitContainerRef.current;
      if (!rootEl) return;
      const rowEls = rootEl.querySelectorAll<HTMLElement>(
        ":scope > .grid-row-slot",
      );
      const elA = rowEls[rowIndex];
      const elB = rowEls[rowIndex + 1];
      if (!elA || !elB) return;

      const sizeA = elA.offsetHeight;
      const sizeB = elB.offsetHeight;
      const totalPx = sizeA + sizeB;
      if (totalPx <= 0) return;

      const startY = e.clientY;
      const minPx = 120;
      const base =
        gridRowSizes.length === rowCount
          ? [...gridRowSizes]
          : Array.from({ length: rowCount }, () => 1);
      const pairWeight = base[rowIndex] + base[rowIndex + 1];

      const onMove = (ev: MouseEvent) => {
        const delta = ev.clientY - startY;
        const clampedA = Math.min(
          Math.max(minPx, sizeA + delta),
          Math.max(minPx, totalPx - minPx),
        );
        const clampedB = totalPx - clampedA;
        const next = [...base];
        next[rowIndex] = Math.max(0.05, pairWeight * (clampedA / totalPx));
        next[rowIndex + 1] = Math.max(0.05, pairWeight * (clampedB / totalPx));
        setGridRowSizes(next);
      };

      const onUp = () => {
        window.removeEventListener("mousemove", onMove);
        window.removeEventListener("mouseup", onUp);
      };

      window.addEventListener("mousemove", onMove);
      window.addEventListener("mouseup", onUp);
    },
    [gridRowSizes],
  );

  const handleGridColGutterMouseDown = useCallback(
    (e: React.MouseEvent<HTMLDivElement>, rowIndex: number) => {
      e.preventDefault();
      const rootEl = splitContainerRef.current;
      if (!rootEl) return;
      const rowEl = rootEl.querySelector<HTMLElement>(
        `.grid-row-slot[data-row-idx="${rowIndex}"]`,
      );
      const paneEls = rowEl?.querySelectorAll<HTMLElement>(
        ":scope > .grid-row > .pane",
      );
      const elA = paneEls?.[0];
      const elB = paneEls?.[1];
      if (!elA || !elB) return;

      const sizeA = elA.offsetWidth;
      const sizeB = elB.offsetWidth;
      const totalPx = sizeA + sizeB;
      if (totalPx <= 0) return;

      const startX = e.clientX;
      const minPx = 180;
      const basePair = gridColSizes[rowIndex] ?? [1, 1];
      const pairWeight = basePair[0] + basePair[1];

      const onMove = (ev: MouseEvent) => {
        const delta = ev.clientX - startX;
        const clampedA = Math.min(
          Math.max(minPx, sizeA + delta),
          Math.max(minPx, totalPx - minPx),
        );
        const clampedB = totalPx - clampedA;
        const nextA = Math.max(0.05, pairWeight * (clampedA / totalPx));
        const nextB = Math.max(0.05, pairWeight * (clampedB / totalPx));
        setGridColSizes((prev) => ({
          ...prev,
          [rowIndex]: [nextA, nextB],
        }));
      };

      const onUp = () => {
        window.removeEventListener("mousemove", onMove);
        window.removeEventListener("mouseup", onUp);
      };

      window.addEventListener("mousemove", onMove);
      window.addEventListener("mouseup", onUp);
    },
    [gridColSizes],
  );

  useEffect(() => {
    return () => {
      document.body.classList.remove("reordering");
      void invoke("clear_merge_hover").catch(() => {});
    };
  }, []);

  const toDetachedInit = useCallback((pane: PaneState): DetachedPaneInit => {
    const safeMode: PaneMode =
      pane.mode === "edit"
        ? (pane.preEditMode ??
          (pane.doc?.fileType === "txt"
            ? "source"
            : settingsRef.current.defaultView))
        : pane.mode;
    return {
      filePath: pane.doc?.path ?? null,
      mockFileName: pane.mockFileName ?? null,
      mode: safeMode,
      scrollRatio: scrollRatiosRef.current[pane.id] ?? pane.scrollRatio ?? 0,
    };
  }, []);

  const detachPane = useCallback(
    async (paneId: string, screenX?: number, screenY?: number) => {
      const prevPanes = panesRef.current;
      if (isDetachedWindow && prevPanes.length <= 1) {
        showToast("当前已是独立窗口");
        return undefined;
      }
      if (!(await guardPaneDirty(paneId))) return undefined;

      const curPanes = panesRef.current;
      const idx = curPanes.findIndex((p) => p.id === paneId);
      if (idx < 0) return undefined;
      const target = curPanes[idx];
      const title =
        target.doc?.name ?? target.mockFileName ?? "Markdown 阅读器";
      const init = toDetachedInit(target);

      try {
        const newLabel = await invoke<string>("detach_pane_to_window", {
          init,
          title,
          x: typeof screenX === "number" ? Math.round(screenX) : null,
          y: typeof screenY === "number" ? Math.round(screenY) : null,
        });

        const latestPanes = panesRef.current;
        const removeIdx = latestPanes.findIndex((p) => p.id === paneId);
        if (removeIdx >= 0) {
          const nextPanes = latestPanes.filter((p) => p.id !== paneId);
          const curSizes = sizesRef.current;
          const nextSizes =
            curSizes.length === latestPanes.length
              ? curSizes.filter((_, i) => i !== removeIdx)
              : nextPanes.map(() => 1);
          panesRef.current = nextPanes;
          sizesRef.current = nextSizes;
          setPanes(nextPanes);
          setSizes(nextSizes);
          if (activeIdRef.current === paneId) {
            if (nextPanes.length > 0) {
              const nextIdx = Math.min(removeIdx, nextPanes.length - 1);
              activeIdRef.current = nextPanes[nextIdx].id;
              setActiveId(nextPanes[nextIdx].id);
            } else {
              activeIdRef.current = "";
              setActiveId("");
            }
          }
          delete scrollRatiosRef.current[paneId];
        }
        return newLabel;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        showToast(`拆出独立窗口失败：${msg}`);
        return undefined;
      }
    },
    [guardPaneDirty, isDetachedWindow, showToast, toDetachedInit],
  );

  const mergePaneBack = useCallback(
    async (paneId: string, targetLabel?: string) => {
      if (!(await guardPaneDirty(paneId))) return;

      const curPanes = panesRef.current;
      const idx = curPanes.findIndex((p) => p.id === paneId);
      if (idx < 0) return;
      const target = curPanes[idx];
      const closeSource = isDetachedWindow && curPanes.length <= 1;

      try {
        await invoke<string>("merge_panes_to_window", {
          sourceLabel: currentWebviewLabel,
          targetLabel: targetLabel ?? (isDetachedWindow ? "main" : null),
          panes: [toDetachedInit(target)],
          closeSource,
        });

        if (!closeSource) {
          const latestPanes = panesRef.current;
          const removeIdx = latestPanes.findIndex((p) => p.id === paneId);
          if (removeIdx >= 0) {
            const nextPanes = latestPanes.filter((p) => p.id !== paneId);
            const curSizes = sizesRef.current;
            const nextSizes =
              curSizes.length === latestPanes.length
                ? curSizes.filter((_, i) => i !== removeIdx)
                : nextPanes.map(() => 1);
            panesRef.current = nextPanes;
            sizesRef.current = nextSizes;
            setPanes(nextPanes);
            setSizes(nextSizes);
            if (activeIdRef.current === paneId) {
              const nextActive =
                nextPanes[Math.min(removeIdx, nextPanes.length - 1)]?.id ?? "";
              activeIdRef.current = nextActive;
              setActiveId(nextActive);
            }
            delete scrollRatiosRef.current[paneId];
          }
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        showToast(`合回主窗口失败：${msg}`);
      }
    },
    [currentWebviewLabel, guardPaneDirty, isDetachedWindow, showToast, toDetachedInit],
  );

  const mergeAllBack = useCallback(async () => {
    if (!(await guardAllDirty())) return;

    const curPanes = panesRef.current;
    const payload =
      curPanes.length > 0
        ? curPanes.map((p) => toDetachedInit(p))
        : [
            {
              filePath: null,
              mockFileName: null,
              mode: settingsRef.current.defaultView,
              scrollRatio: 0,
            } satisfies DetachedPaneInit,
          ];
    try {
      await invoke<string>("merge_panes_to_window", {
        sourceLabel: currentWebviewLabel,
        targetLabel: "main",
        panes: payload,
        closeSource: true,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      showToast(`合回主窗口失败：${msg}`);
    }
  }, [currentWebviewLabel, guardAllDirty, showToast, toDetachedInit]);

  const acceptMergedPanes = useCallback(
    async (items: DetachedPaneInit[]) => {
      if (!Array.isArray(items) || items.length === 0) return;

      const built: PaneState[] = [];
      for (const item of items) {
        const id = nextPaneId();
        scrollRatiosRef.current[id] = item.scrollRatio || 0;
        if (item.filePath) {
          try {
            const doc = await loadRealDocument(item.filePath);
            built.push({
              id,
              doc,
              mockFileName: null,
              mode: doc.fileType === "txt" ? "source" : item.mode,
              scrollRatio: item.scrollRatio || 0,
              pendingHeading: null,
              refreshFlash: false,
              history: [item.filePath],
              historyIdx: 0,
            });
          } catch {
            const name = basename(item.filePath);
            built.push({
              id,
              doc: {
                kind: "real",
                path: item.filePath,
                name,
                folderName: parentDirName(item.filePath),
                fileType: detectFileType(name) ?? "txt",
                content: "",
                renderedHtml: "",
                properties: [],
                deleted: true,
                refreshTick: 0,
              },
              mockFileName: null,
              mode: item.mode,
              scrollRatio: 0,
              pendingHeading: null,
              refreshFlash: false,
              history: [item.filePath],
              historyIdx: 0,
            });
          }
        } else {
          built.push({
            id,
            doc: null,
            mockFileName: item.mockFileName ?? null,
            mode: item.mode,
            scrollRatio: item.scrollRatio || 0,
            pendingHeading: null,
            refreshFlash: false,
            history: [],
            historyIdx: -1,
          });
        }
      }

      const prevPanes = panesRef.current;
      const prevSizes = sizesRef.current;
      const onlyBlank =
        prevPanes.length === 1 &&
        !prevPanes[0].doc &&
        !prevPanes[0].mockFileName;

      if (prevPanes.length === 0 || onlyBlank) {
        const nextSizes = built.map(() => 1);
        const nextActive = built[built.length - 1].id;
        panesRef.current = built;
        sizesRef.current = nextSizes;
        activeIdRef.current = nextActive;
        setPanes(built);
        setSizes(nextSizes);
        setActiveId(nextActive);
      } else {
        const baseSizes =
          prevSizes.length === prevPanes.length
            ? [...prevSizes]
            : prevPanes.map(() => 1);
        const avg =
          baseSizes.reduce((a, b) => a + b, 0) / Math.max(1, baseSizes.length);
        const nextPanes = [...prevPanes, ...built];
        const nextSizes = [...baseSizes, ...built.map(() => avg || 1)];
        const nextActive = built[built.length - 1].id;
        panesRef.current = nextPanes;
        sizesRef.current = nextSizes;
        activeIdRef.current = nextActive;
        setPanes(nextPanes);
        setSizes(nextSizes);
        setActiveId(nextActive);
      }
      showToast("已合并回当前窗口");
    },
    [loadRealDocument, showToast],
  );

  const movePane = useCallback((fromId: string, toId: string) => {
    if (!fromId || !toId || fromId === toId) return;
    const prevPanes = panesRef.current;
    const fromIdx = prevPanes.findIndex((p) => p.id === fromId);
    const toIdx = prevPanes.findIndex((p) => p.id === toId);
    if (fromIdx < 0 || toIdx < 0 || fromIdx === toIdx) return;

    const rects: Record<string, DOMRect> = {};
    document
      .querySelectorAll<HTMLElement>(".pane[data-pane-id]")
      .forEach((el) => {
        const pid = el.dataset.paneId;
        if (pid) rects[pid] = el.getBoundingClientRect();
      });
    flipRectsRef.current = rects;

    const nextPanes = [...prevPanes];
    const [moved] = nextPanes.splice(fromIdx, 1);
    nextPanes.splice(toIdx, 0, moved);

    const prevSizes = sizesRef.current;
    const nextSizes =
      prevSizes.length === prevPanes.length
        ? [...prevSizes]
        : prevPanes.map(() => 1);
    const [movedWeight] = nextSizes.splice(fromIdx, 1);
    nextSizes.splice(toIdx, 0, movedWeight);

    panesRef.current = nextPanes;
    sizesRef.current = nextSizes;
    activeIdRef.current = fromId;
    setPanes(nextPanes);
    setSizes(nextSizes);
    setActiveId(fromId);
    setReorderTick((t) => t + 1);
  }, []);

  // FLIP 换位平滑动画
  useLayoutEffect(() => {
    if (reorderTick === 0) return;
    const prevRects = flipRectsRef.current;
    flipRectsRef.current = {};
    const movedEls: HTMLElement[] = [];

    document
      .querySelectorAll<HTMLElement>(".pane[data-pane-id]")
      .forEach((el) => {
        const pid = el.dataset.paneId;
        if (!pid || !prevRects[pid]) return;
        const nextRect = el.getBoundingClientRect();
        const dx = prevRects[pid].left - nextRect.left;
        const dy = prevRects[pid].top - nextRect.top;
        if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return;
        el.style.transition = "none";
        el.style.transform = `translate(${dx}px, ${dy}px)`;
        movedEls.push(el);
      });

    if (movedEls.length === 0) return;
    void document.body.offsetHeight;
    const rafId = window.requestAnimationFrame(() => {
      for (const el of movedEls) {
        el.style.transition = "transform 260ms cubic-bezier(0.22, 1, 0.36, 1)";
        el.style.transform = "";
      }
    });
    const cleanupTimer = window.setTimeout(() => {
      for (const el of movedEls) {
        el.style.transition = "";
        el.style.transform = "";
      }
    }, 290);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.clearTimeout(cleanupTimer);
    };
  }, [reorderTick]);

  const handlePaneHeadMouseDown = useCallback(
    (e: React.MouseEvent<HTMLDivElement>, paneId: string) => {
      if (e.button !== 0) return;
      const targetEl = e.target as HTMLElement | null;
      if (targetEl?.closest("button")) return;

      e.preventDefault();
      window.getSelection()?.removeAllRanges();

      const pane = panesRef.current.find((p) => p.id === paneId);
      const label = pane?.doc?.name ?? pane?.mockFileName ?? "空白栏";
      const modeBadge = pane?.mode === "source" ? "源码" : "预览";
      const snippet = pane ? extractPaneSnippet(pane) : "空栏位";
      const startX = e.clientX;
      const startY = e.clientY;
      let started = false;
      let disposed = false;
      let currentTargetId: string | null = null;
      let currentDetach = false;
      let currentMergeTarget: string | null = null;
      let lastClientX = e.clientX;
      let lastClientY = e.clientY;
      let hoverSeq = 0;
      let lastHoverAt = 0;

      const cleanup = () => {
        disposed = true;
        document.body.classList.remove("reordering");
        setPaneDrag(null);
        void invoke("clear_merge_hover").catch(() => {});
        window.removeEventListener("mousemove", onMove);
        window.removeEventListener("mouseup", onUp);
        window.removeEventListener("keydown", onKeyDown);
      };

      const findTargetPane = (cx: number, cy: number): string | null => {
        const paneEls = document.querySelectorAll<HTMLElement>(
          ".pane[data-pane-id]",
        );
        for (const el of paneEls) {
          const r = el.getBoundingClientRect();
          if (cx >= r.left && cx <= r.right && cy >= r.top && cy <= r.bottom) {
            const pid = el.dataset.paneId ?? null;
            return pid && pid !== paneId ? pid : null;
          }
        }
        return null;
      };

      const renderDragGhost = () => {
        setPaneDrag({
          fromId: paneId,
          label,
          modeBadge,
          snippet,
          x: lastClientX,
          y: lastClientY,
          targetId: currentTargetId,
          detach: currentDetach,
          mergeTarget: currentMergeTarget,
        });
      };

      const onMove = (ev: MouseEvent) => {
        const dx = ev.clientX - startX;
        const dy = ev.clientY - startY;
        lastClientX = ev.clientX;
        lastClientY = ev.clientY;
        if (!started) {
          if (Math.hypot(dx, dy) < 5) return;
          started = true;
          document.body.classList.add("reordering");
          window.getSelection()?.removeAllRanges();
        }
        const outOfBounds =
          ev.clientX < -24 ||
          ev.clientX > window.innerWidth + 24 ||
          ev.clientY < -24 ||
          ev.clientY > window.innerHeight + 24;
        const canDetachThis = !isDetachedWindow || panesRef.current.length > 1;
        currentDetach = outOfBounds && canDetachThis;
        currentTargetId = outOfBounds
          ? null
          : findTargetPane(ev.clientX, ev.clientY);

        if (outOfBounds) {
          const now = Date.now();
          if (now - lastHoverAt >= 45) {
            lastHoverAt = now;
            const seq = ++hoverSeq;
            const sx = window.screenX + ev.clientX;
            const sy = window.screenY + ev.clientY;
            void invoke<string | null>("update_merge_hover", {
              sourceLabel: currentWebviewLabel,
              title: label,
              screenX: sx,
              screenY: sy,
            })
              .then((hit) => {
                if (disposed || seq !== hoverSeq) return;
                currentMergeTarget = hit;
                renderDragGhost();
              })
              .catch(() => {});
          }
        } else if (currentMergeTarget !== null) {
          hoverSeq += 1;
          currentMergeTarget = null;
          void invoke("clear_merge_hover").catch(() => {});
        }

        renderDragGhost();
      };

      const onUp = async (ev: MouseEvent) => {
        const wasStarted = started;
        const outOfBounds =
          ev.clientX < -24 ||
          ev.clientX > window.innerWidth + 24 ||
          ev.clientY < -24 ||
          ev.clientY > window.innerHeight + 24;
        let mergeTarget = wasStarted ? currentMergeTarget : null;
        if (wasStarted && outOfBounds && !mergeTarget) {
          try {
            mergeTarget = await invoke<string | null>("update_merge_hover", {
              sourceLabel: currentWebviewLabel,
              title: label,
              screenX: window.screenX + ev.clientX,
              screenY: window.screenY + ev.clientY,
            });
          } catch {
            mergeTarget = null;
          }
        }
        const shouldDetach = wasStarted && !mergeTarget && currentDetach;
        const dropOnId =
          wasStarted && !mergeTarget && !shouldDetach
            ? currentTargetId
            : null;
        cleanup();
        if (mergeTarget) {
          void mergePaneBack(paneId, mergeTarget);
        } else if (shouldDetach) {
          const sx = window.screenX + ev.clientX - 140;
          const sy = window.screenY + ev.clientY - 30;
          void detachPane(paneId, sx, sy);
        } else if (dropOnId && dropOnId !== paneId) {
          movePane(paneId, dropOnId);
        }
      };

      const onKeyDown = (ev: KeyboardEvent) => {
        if (ev.key === "Escape") {
          started = false;
          currentTargetId = null;
          currentDetach = false;
          currentMergeTarget = null;
          cleanup();
        }
      };

      window.addEventListener("mousemove", onMove);
      window.addEventListener("mouseup", onUp);
      window.addEventListener("keydown", onKeyDown);
    },
    [
      currentWebviewLabel,
      detachPane,
      isDetachedWindow,
      mergePaneBack,
      movePane,
    ],
  );

  const activePane = panes.find((p) => p.id === activeId) ?? panes[0] ?? null;
  const activeRealDoc = activePane?.doc ?? null;
  const activeMockName = activePane?.mockFileName ?? null;
  const activeMockFile =
    !activeRealDoc && activeMockName
      ? (MOCK_FILES[activeMockName] ?? null)
      : null;
  const activeFileType = activeRealDoc
    ? activeRealDoc.fileType
    : (activeMockFile?.type ?? null);
  const hasOpenPaneContent = !!(activeRealDoc || activeMockFile);
  const canPreview = activeFileType !== null && activeFileType !== "txt";
  const canEdit =
    !!activeRealDoc &&
    ["md", "txt", "code", "html"].includes(activeRealDoc.fileType);
  const isEditing = !!activePane && activePane.mode === "edit";
  const isDirty = !!activePane && isPaneDirty(activePane);
  const canGoBack = !!activePane && activePane.historyIdx > 0;
  const canGoForward =
    !!activePane &&
    activePane.historyIdx >= 0 &&
    activePane.historyIdx < activePane.history.length - 1;

  // 同步原生 Mac 菜单栏的勾选状态与可用性
  useEffect(() => {
    const mode = activePane?.mode ?? "preview";
    void invoke("sync_menu_state", {
      payload: {
        mode: !canPreview && mode === "preview" ? "source" : mode,
        canPreview,
        layout,
        sidebarHidden,
        themeMode: settings.theme,
        hasOpenPane: hasOpenPaneContent,
        canReopen: closedPanes.length > 0,
        paneCount: panes.length,
        canGoBack,
        canGoForward,
        canEdit,
        isEditing,
        isDirty,
      },
    }).catch(() => {});
  }, [
    activePane?.mode,
    canEdit,
    canGoBack,
    canGoForward,
    canPreview,
    closedPanes.length,
    hasOpenPaneContent,
    isDirty,
    isEditing,
    layout,
    panes.length,
    settings.theme,
    sidebarHidden,
  ]);

  const dispatchAction = useCallback(
    (actionId: string) => {
      if (actionId.startsWith("recent:open:")) {
        const filePath = actionId.slice("recent:open:".length);
        void openRealFileInPane(filePath);
        return;
      }

      switch (actionId) {
        case "app:about":
        case "app:update":
          setSettingsSection("about");
          setSettingsOpen(true);
          break;
        case "app:settings":
          setSettingsSection("look");
          setSettingsOpen((prev) => !prev);
          break;
        case "file:newwin":
          void invoke("detach_pane_to_window", {
            init: {
              filePath: null,
              mockFileName: null,
              mode: settings.defaultView,
              scrollRatio: 0,
            },
            title: "Markdown 阅读器",
          }).catch((err) => {
            showToast(
              `无法新建窗口：${err instanceof Error ? err.message : String(err)}`,
            );
          });
          break;
        case "file:addpane":
          addEmptyPane();
          break;
        case "file:open":
          void openFileDialog();
          break;
        case "file:openfolder":
          void openFolderDialog();
          break;
        case "file:reopen":
          void reopenClosedPane();
          break;
        case "file:save":
          if (activePane && activePane.mode === "edit") {
            void savePaneEdit(activePane.id);
          }
          break;
        case "file:closepane":
          if (activePane) void closePane(activePane.id);
          break;
        case "recent:clear":
          clearRecentFiles();
          showToast("已清除最近打开记录");
          break;
        case "edit:toggle":
          if (activePane) {
            if (activePane.mode === "edit") {
              const targetMode: PaneMode =
                activePane.preEditMode ??
                (activeRealDoc?.fileType === "txt"
                  ? "source"
                  : settings.defaultView);
              void setPaneMode(activePane.id, targetMode);
            } else {
              enterEditMode(activePane.id);
            }
          }
          break;
        case "view:source":
          if (activePane && hasOpenPaneContent) {
            void setPaneMode(activePane.id, "source");
          }
          break;
        case "view:preview":
          if (activePane && hasOpenPaneContent && canPreview) {
            void setPaneMode(activePane.id, "preview");
          }
          break;
        case "layout:row":
          setLayout("row");
          break;
        case "layout:col":
          setLayout("col");
          break;
        case "layout:grid":
          setLayout("grid");
          break;
        case "view:sidebar":
          setSidebarHidden((prev) => !prev);
          break;
        case "theme:light":
          updateSettings({ theme: "light" });
          break;
        case "theme:dark":
          updateSettings({ theme: "dark" });
          break;
        case "theme:eye":
          updateSettings({ theme: "eye" });
          break;
        case "theme:auto":
          updateSettings({ theme: "auto" });
          break;
        case "view:zoom_in":
          lastMenuZoomAtRef.current = Date.now();
          setFontSize((prev) => clampFontSize(prev + 1));
          break;
        case "view:zoom_out":
          lastMenuZoomAtRef.current = Date.now();
          setFontSize((prev) => clampFontSize(prev - 1));
          break;
        case "view:zoom_reset":
          setFontSize(settings.defaultFontSize);
          break;
        case "go:back":
          void navigateHistory(-1);
          break;
        case "go:forward":
          void navigateHistory(1);
          break;
        case "go:nextpane":
          cyclePane(1);
          break;
        case "go:prevpane":
          cyclePane(-1);
          break;
        case "go:gotofile":
          if (!folderIndexRef.current) {
            showToast("请先按 ⇧⌘O 打开一个文件夹");
          } else {
            setQuickOpenOpen(true);
          }
          break;
        case "help:keys":
          setSettingsSection("key");
          setSettingsOpen(true);
          break;
        case "help:docs":
        case "help:changelog":
        case "help:feedback":
          setSettingsSection("about");
          setSettingsOpen(true);
          break;
        default:
          showToast("该功能将在后续版本开放");
          break;
      }
    },
    [
      activePane,
      activeRealDoc?.fileType,
      addEmptyPane,
      canPreview,
      closePane,
      cyclePane,
      enterEditMode,
      hasOpenPaneContent,
      navigateHistory,
      openFileDialog,
      openFolderDialog,
      openRealFileInPane,
      reopenClosedPane,
      savePaneEdit,
      setPaneMode,
      settings.defaultFontSize,
      settings.defaultView,
      showToast,
      updateSettings,
    ],
  );

  // 监听当前窗口的原生菜单点击与快捷键
  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | null = null;
    try {
      void getCurrentWebview()
        .listen<string>("menu-action", (event) => {
          dispatchAction(event.payload);
        })
        .then((fn) => {
          if (disposed) fn();
          else unlisten = fn;
        })
        .catch(() => {});
    } catch {
      // 忽略非 Tauri 预览环境
    }
    return () => {
      disposed = true;
      if (unlisten) unlisten();
    };
  }, [dispatchAction]);

  // 监听跨窗拖拽合并悬停与合并落入事件
  const acceptMergedPanesRef = useRef(acceptMergedPanes);
  acceptMergedPanesRef.current = acceptMergedPanes;

  useEffect(() => {
    let disposed = false;
    let unlistenHover: (() => void) | null = null;
    let unlistenMerge: (() => void) | null = null;

    try {
      const wv = getCurrentWebview();
      void wv
        .listen<{ active: boolean; title: string }>("merge-hover", (event) => {
          if (disposed) return;
          setMergeHover(
            event.payload?.active
              ? { active: true, title: event.payload.title || "" }
              : { active: false, title: "" },
          );
        })
        .then((fn) => {
          if (disposed) fn();
          else unlistenHover = fn;
        })
        .catch(() => {});

      void wv
        .listen<DetachedPaneInit[]>("merge-panes", (event) => {
          if (disposed) return;
          void acceptMergedPanesRef.current(event.payload);
        })
        .then((fn) => {
          if (disposed) fn();
          else unlistenMerge = fn;
        })
        .catch(() => {});
    } catch {
      // 忽略非 Tauri 预览环境
    }

    return () => {
      disposed = true;
      if (unlistenHover) unlistenHover();
      if (unlistenMerge) unlistenMerge();
    };
  }, []);

  // 接收双击 .md 启动或运行中再双击传来的文件路径
  const openRealFileRef = useRef(openRealFileInPane);
  openRealFileRef.current = openRealFileInPane;

  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | null = null;

    void listen<string[]>("opened-files", (event) => {
      if (
        disposed ||
        !Array.isArray(event.payload) ||
        event.payload.length === 0
      ) {
        return;
      }
      const targetPath = event.payload[event.payload.length - 1];
      const behavior = settingsRef.current.doubleClickBehavior;
      if (behavior === "new_window") {
        void invoke("detach_pane_to_window", {
          init: {
            filePath: targetPath,
            mockFileName: null,
            mode: settingsRef.current.defaultView,
            scrollRatio: 0,
          },
          title: basename(targetPath),
        }).catch(() => {});
        return;
      }
      const curPanes = panesRef.current;
      const curActive = curPanes.find((p) => p.id === activeIdRef.current);
      const isCurBlank = curActive && !curActive.doc && !curActive.mockFileName;
      const openInNewPane =
        behavior === "new_pane" && curPanes.length > 0 && !isCurBlank;
      void openRealFileRef.current(targetPath, { openInNewPane });
    }).then((fn) => {
      if (disposed) fn();
      else unlisten = fn;
    });

    return () => {
      disposed = true;
      if (unlisten) unlisten();
    };
  }, []);

  // Esc、⌘+ 兜底与 ⌃⇥ / ⌃⇧⇥ 切栏快捷键
  const cyclePaneRef = useRef(cyclePane);
  cyclePaneRef.current = cyclePane;

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setSettingsOpen(false);
        setQuickOpenOpen(false);
        return;
      }
      if (e.ctrlKey && !e.metaKey && e.key === "Tab") {
        e.preventDefault();
        cyclePaneRef.current(e.shiftKey ? -1 : 1);
        return;
      }
      if (e.metaKey && e.key === "+") {
        e.preventDefault();
        if (Date.now() - lastMenuZoomAtRef.current > 120) {
          setFontSize((prev) => clampFontSize(prev + 1));
        }
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  // 窗口关闭保护：存在未保存编辑时弹窗询问
  const guardAllDirtyRef = useRef(guardAllDirty);
  guardAllDirtyRef.current = guardAllDirty;

  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | null = null;
    try {
      void getCurrentWindow()
        .onCloseRequested(async (event) => {
          if (closingApprovedRef.current) return;
          if (!panesRef.current.some(isPaneDirty)) return;
          event.preventDefault();
          const ok = await guardAllDirtyRef.current();
          if (ok && !disposed) {
            closingApprovedRef.current = true;
            await invoke("force_close_window").catch(() => {});
          }
        })
        .then((fn) => {
          if (disposed) fn();
          else unlisten = fn;
        })
        .catch(() => {});
    } catch {
      // 忽略非 Tauri 预览环境
    }
    return () => {
      disposed = true;
      if (unlisten) unlisten();
    };
  }, []);

  // ========== 开发模式自动化测试桥接（发布构建自动剔除） ==========
  const devBridgeRef = useRef<{
    panes: PaneState[];
    activeId: string;
    layout: LayoutMode;
    sizes: number[];
    closedPanes: ClosedPaneRecord[];
    settings: AppSettings;
    fontSize: number;
    resolvedTheme: ResolvedTheme;
    workspaceLoaded: boolean;
    folderIndex: FolderIndex | null;
    unsavedPrompt: typeof unsavedPrompt;
    addEmptyPane: typeof addEmptyPane;
    openRealFileInPane: typeof openRealFileInPane;
    openRealFolder: typeof openRealFolder;
    applyDroppedPaths: typeof applyDroppedPaths;
    handleNativeDropEvent: typeof handleNativeDropEvent;
    setPaneMode: typeof setPaneMode;
    setLayout: typeof setLayout;
    setSizes: typeof setSizes;
    closePane: typeof closePane;
    reopenClosedPane: typeof reopenClosedPane;
    updateSettings: typeof updateSettings;
    dispatchAction: typeof dispatchAction;
    setSettingsOpen: typeof setSettingsOpen;
    handleChangeDraft: typeof handleChangeDraft;
    savePaneEdit: typeof savePaneEdit;
    discardPaneEdit: typeof discardPaneEdit;
    resolveConflict: typeof resolveConflict;
    handleUnsavedChoice: typeof handleUnsavedChoice;
  } | null>(null);

  devBridgeRef.current = {
    panes,
    activeId,
    layout,
    sizes,
    closedPanes,
    settings,
    fontSize,
    resolvedTheme,
    workspaceLoaded,
    folderIndex,
    unsavedPrompt,
    addEmptyPane,
    openRealFileInPane,
    openRealFolder,
    applyDroppedPaths,
    handleNativeDropEvent,
    setPaneMode,
    setLayout,
    setSizes,
    closePane,
    reopenClosedPane,
    updateSettings,
    dispatchAction,
    setSettingsOpen,
    handleChangeDraft,
    savePaneEdit,
    discardPaneEdit,
    resolveConflict,
    handleUnsavedChoice,
  };

  useEffect(() => {
    if (!import.meta.env.DEV || !import.meta.hot || isDetachedWindow) return;
    const hot = import.meta.hot;

    const handler = async (payload: {
      id: string;
      action: string;
      filename?: string;
      ratio?: number;
      probe?: string;
      settingsPatch?: Partial<AppSettings>;
      zoom?: string;
      query?: string;
      cmd?: Record<string, unknown>;
    }) => {
      const snap = devBridgeRef.current;
      try {
        if (payload.action === "multipane_cmd") {
          const cmd = payload.cmd ?? {};
          const op = String(cmd.op ?? "");
          let resolvedTarget: DropTarget | null = null;
          let dragMidState: {
            hasDraggingPane: boolean;
            hasReorderOverlay: boolean;
            hasCardGhost: boolean;
            detachReady: boolean;
            ghostTitle: string | null;
            selectionText: string;
          } | null = null;
          let narrowCheck: {
            paneWidth: number;
            buttons: Array<{ text: string; right: number; clipped: boolean }>;
            allInside: boolean;
          } | null = null;
          let windowLabels: string[] | null = null;

          if (op === "open_files_in_panes") {
            const items = Array.isArray(cmd.items)
              ? (cmd.items as Array<{ filename: string; mode: PaneMode }>)
              : [];
            const docs = await Promise.all(
              items.map(async (item) => {
                const path = `/Users/denvolatos/Developer/markdown-reader/测试笔记/${item.filename}`;
                const doc = await loadRealDocument(path);
                return { doc, mode: item.mode, path };
              }),
            );
            const built: PaneState[] = docs.map((d, idx) => ({
              id: `pane-test-${idx + 1}`,
              doc: d.doc,
              mockFileName: null,
              mode:
                d.doc.fileType === "txt"
                  ? "source"
                  : d.doc.fileType === "pdf" || d.doc.fileType === "img"
                    ? "preview"
                    : d.mode,
              scrollRatio: 0,
              pendingHeading: null,
              refreshFlash: false,
              history: [d.path],
              historyIdx: 0,
            }));
            const builtSizes = built.map(() => 1);
            const builtActive = built[0]?.id ?? "";
            panesRef.current = built;
            sizesRef.current = builtSizes;
            activeIdRef.current = builtActive;
            setPanes(built);
            setSizes(builtSizes);
            if (built[0]) setActiveId(built[0].id);
            await new Promise((r) => window.setTimeout(r, 80));
          } else if (op === "add_empty_pane") {
            snap?.addEmptyPane();
            await new Promise((r) => window.setTimeout(r, 60));
          } else if (op === "set_layout") {
            snap?.setLayout((cmd.layout as LayoutMode) ?? "row");
            await new Promise((r) => window.setTimeout(r, 60));
          } else if (op === "set_sizes") {
            const nextSizes = Array.isArray(cmd.sizes)
              ? (cmd.sizes as number[])
              : [];
            snap?.setSizes(nextSizes);
            await new Promise((r) => window.setTimeout(r, 60));
          } else if (op === "simulate_drop") {
            const paths = Array.isArray(cmd.paths)
              ? (cmd.paths as string[])
              : [];
            const targetIdx =
              typeof cmd.targetIndex === "number" ? cmd.targetIndex : 0;
            const zone = (cmd.zone as "here" | "new" | "empty") ?? "here";
            const targetPane = snap?.panes[targetIdx] ?? null;
            await snap?.applyDroppedPaths(paths, {
              targetPaneId: targetPane?.id ?? null,
              zone,
              dir: snap?.layout === "col" ? "col" : "row",
            });
            await new Promise((r) => window.setTimeout(r, 80));
          } else if (op === "simulate_native_drop") {
            const pos =
              (cmd.position as { x: number; y: number } | undefined) ?? {
                x: 0,
                y: 0,
              };
            const paths = Array.isArray(cmd.paths)
              ? (cmd.paths as string[])
              : [];
            if (typeof cmd.mockDragName === "string" && cmd.mockDragName) {
              sidebarDragRef.current = {
                kind: "mock",
                name: cmd.mockDragName,
              };
            }
            if (typeof cmd.realDragPath === "string" && cmd.realDragPath) {
              sidebarDragRef.current = {
                kind: "real",
                path: cmd.realDragPath,
              };
            }
            resolvedTarget =
              (await snap?.handleNativeDropEvent({
                type: "drop",
                paths,
                position: pos,
              })) ?? null;
            await new Promise((r) => window.setTimeout(r, 80));
          } else if (op === "close_pane_at") {
            const idx = typeof cmd.index === "number" ? cmd.index : 0;
            const target = snap?.panes[idx];
            if (target) void snap?.closePane(target.id);
            await new Promise((r) => window.setTimeout(r, 60));
          } else if (op === "set_editor_draft") {
            const idx = typeof cmd.index === "number" ? cmd.index : 0;
            const text = String(cmd.content ?? "");
            const target = snap?.panes[idx];
            if (target) snap?.handleChangeDraft(target.id, text);
            await new Promise((r) => window.setTimeout(r, 60));
          } else if (op === "click_edit_action") {
            const idx = typeof cmd.index === "number" ? cmd.index : 0;
            const kind = String(cmd.kind ?? "");
            const target = snap?.panes[idx];
            if (kind === "save" && target) {
              await snap?.savePaneEdit(target.id);
            } else if (kind === "discard" && target) {
              snap?.discardPaneEdit(target.id);
            } else if (kind === "use_external" && target) {
              await snap?.resolveConflict(target.id, "external");
            } else if (kind === "keep_mine" && target) {
              await snap?.resolveConflict(target.id, "keep");
            } else if (kind === "modal_save") {
              snap?.handleUnsavedChoice("save");
            } else if (kind === "modal_discard") {
              snap?.handleUnsavedChoice("discard");
            } else if (kind === "modal_cancel") {
              snap?.handleUnsavedChoice("cancel");
            }
            await new Promise((r) => window.setTimeout(r, 80));
          } else if (op === "reopen_closed") {
            await snap?.reopenClosedPane();
            await new Promise((r) => window.setTimeout(r, 80));
          } else if (op === "simulate_pane_drag") {
            const fromIndex =
              typeof cmd.fromIndex === "number" ? cmd.fromIndex : 0;
            const toIndex = typeof cmd.toIndex === "number" ? cmd.toIndex : 1;
            const paneEls = document.querySelectorAll<HTMLElement>(
              ".pane[data-pane-id]",
            );
            const fromEl = paneEls[fromIndex];
            const toEl = paneEls[toIndex];
            const headEl = fromEl?.querySelector<HTMLElement>(".pane-head");
            if (fromEl && toEl && headEl) {
              const hr = headEl.getBoundingClientRect();
              const tr = toEl.getBoundingClientRect();
              const sx = Math.round(hr.left + hr.width * 0.35);
              const sy = Math.round(hr.top + hr.height * 0.5);
              const tx = Math.round(tr.left + tr.width * 0.5);
              const ty = Math.round(tr.top + tr.height * 0.5);
              headEl.dispatchEvent(
                new MouseEvent("mousedown", {
                  bubbles: true,
                  cancelable: true,
                  button: 0,
                  clientX: sx,
                  clientY: sy,
                }),
              );
              await new Promise((r) => window.setTimeout(r, 30));
              window.dispatchEvent(
                new MouseEvent("mousemove", {
                  bubbles: true,
                  cancelable: true,
                  clientX: sx + 12,
                  clientY: sy,
                }),
              );
              window.dispatchEvent(
                new MouseEvent("mousemove", {
                  bubbles: true,
                  cancelable: true,
                  clientX: tx,
                  clientY: ty,
                }),
              );
              await new Promise((r) => window.setTimeout(r, 40));
              dragMidState = {
                hasDraggingPane: !!document.querySelector(".pane.dragging"),
                hasReorderOverlay: !!document.querySelector(".drop-ov.reorder"),
                hasCardGhost: !!document.querySelector(".drag-card-ghost"),
                detachReady: !!document.querySelector(".drag-card-ghost.detach-ready"),
                ghostTitle:
                  document.querySelector(".drag-card-title")?.textContent ??
                  null,
                selectionText: window.getSelection()?.toString() ?? "",
              };
              window.dispatchEvent(
                new MouseEvent("mouseup", {
                  bubbles: true,
                  cancelable: true,
                  clientX: tx,
                  clientY: ty,
                }),
              );
              await new Promise((r) => window.setTimeout(r, 60));
            }
          } else if (op === "simulate_pane_detach") {
            const idx = typeof cmd.index === "number" ? cmd.index : 0;
            const paneEls = document.querySelectorAll<HTMLElement>(
              ".pane[data-pane-id]",
            );
            const fromEl = paneEls[idx];
            const headEl = fromEl?.querySelector<HTMLElement>(".pane-head");
            if (fromEl && headEl) {
              const hr = headEl.getBoundingClientRect();
              const sx = Math.round(hr.left + hr.width * 0.35);
              const sy = Math.round(hr.top + hr.height * 0.5);
              headEl.dispatchEvent(
                new MouseEvent("mousedown", {
                  bubbles: true,
                  cancelable: true,
                  button: 0,
                  clientX: sx,
                  clientY: sy,
                }),
              );
              await new Promise((r) => window.setTimeout(r, 30));
              window.dispatchEvent(
                new MouseEvent("mousemove", {
                  bubbles: true,
                  cancelable: true,
                  clientX: sx + 12,
                  clientY: sy,
                }),
              );
              window.dispatchEvent(
                new MouseEvent("mousemove", {
                  bubbles: true,
                  cancelable: true,
                  clientX: -60,
                  clientY: sy,
                }),
              );
              await new Promise((r) => window.setTimeout(r, 40));
              dragMidState = {
                hasDraggingPane: !!document.querySelector(".pane.dragging"),
                hasReorderOverlay: !!document.querySelector(".drop-ov.reorder"),
                hasCardGhost: !!document.querySelector(".drag-card-ghost"),
                detachReady: !!document.querySelector(
                  ".drag-card-ghost.detach-ready",
                ),
                ghostTitle:
                  document.querySelector(".drag-card-title")?.textContent ??
                  null,
                selectionText: window.getSelection()?.toString() ?? "",
              };
              window.dispatchEvent(
                new MouseEvent("mouseup", {
                  bubbles: true,
                  cancelable: true,
                  clientX: -60,
                  clientY: sy,
                }),
              );
              await new Promise((r) => window.setTimeout(r, 400));
              windowLabels = await invoke<string[]>("list_window_labels").catch(
                () => [],
              );
            }
          } else if (op === "check_narrow_head") {
            const targetIdx = typeof cmd.index === "number" ? cmd.index : 0;
            const targetEl = document.querySelectorAll<HTMLElement>(
              ".pane[data-pane-id]",
            )[targetIdx];
            if (targetEl) {
              const pr = targetEl.getBoundingClientRect();
              const btns = [
                ...targetEl.querySelectorAll<HTMLButtonElement>(".pane-head button"),
              ]
                .filter((b) => {
                  const s = window.getComputedStyle(b);
                  return s.display !== "none" && s.visibility !== "hidden";
                })
                .map((b) => {
                  const br = b.getBoundingClientRect();
                  return {
                    text: (b.textContent || "").trim(),
                    right: Math.round(br.right),
                    clipped: br.right > pr.right + 0.5,
                  };
                });
              narrowCheck = {
                paneWidth: Math.round(pr.width),
                buttons: btns,
                allInside: btns.every((b) => !b.clipped),
              };
            }
          } else if (op === "close_detached_windows") {
            const labels = await invoke<string[]>("list_window_labels").catch(
              () => [],
            );
            for (const lbl of labels) {
              if (lbl !== "main") {
                await invoke("close_window_by_label", { label: lbl }).catch(
                  () => {},
                );
              }
            }
            await new Promise((r) => window.setTimeout(r, 150));
            windowLabels = await invoke<string[]>("list_window_labels").catch(
              () => [],
            );
          } else if (op === "test_merge_flow") {
            const step = String(cmd.step ?? "");
            const srcLabel = String(cmd.sourceLabel ?? "pane-win-1");
            if (step === "hover_main") {
              const rect = await invoke<[number, number, number, number] | null>(
                "get_window_screen_rect",
                { label: "main" },
              );
              if (rect) {
                const hit = await invoke<string | null>("update_merge_hover", {
                  sourceLabel: srcLabel,
                  title: String(cmd.title ?? "关联笔记.md"),
                  screenX: rect[0] + rect[2] / 2,
                  screenY: rect[1] + rect[3] / 2,
                });
                await new Promise((r) => window.setTimeout(r, 60));
                resolvedTarget = hit
                  ? { targetPaneId: hit, zone: "here", dir: "row" }
                  : null;
              }
            } else if (step === "merge_now") {
              const items = Array.isArray(cmd.panes)
                ? (cmd.panes as DetachedPaneInit[])
                : [];
              await invoke<string>("merge_panes_to_window", {
                sourceLabel: srcLabel,
                targetLabel: "main",
                panes: items,
                closeSource: true,
              });
              await new Promise((r) => window.setTimeout(r, 250));
              windowLabels = await invoke<string[]>("list_window_labels").catch(
                () => [],
              );
            }
          } else if (op === "open_folder") {
            const folderPath = String(cmd.path ?? "");
            if (folderPath && snap) {
              await snap.openRealFolder(folderPath);
              setSidebarHidden(false);
              await new Promise((r) => window.setTimeout(r, 80));
            }
          } else if (op === "dispatch_action") {
            const act = String(cmd.menuAction ?? "");
            if (act) snap?.dispatchAction(act);
            await new Promise((r) => window.setTimeout(r, 80));
          } else if (op === "click_sidebar_file") {
            const targetName = String(cmd.filename ?? "");
            const metaKey = Boolean(cmd.metaKey);
            const fileEls = [
              ...document.querySelectorAll<HTMLElement>(".tree .file[data-file-path]"),
            ];
            const found = fileEls.find(
              (el) => basename(el.dataset.filePath ?? "") === targetName,
            );
            if (found) {
              found.dispatchEvent(
                new MouseEvent("click", {
                  bubbles: true,
                  cancelable: true,
                  metaKey,
                }),
              );
              await new Promise((r) => window.setTimeout(r, 100));
            }
          } else if (op === "click_wiki_link") {
            const pIdx = typeof cmd.paneIndex === "number" ? cmd.paneIndex : 0;
            const targetSub = String(cmd.target ?? "");
            const metaKey = Boolean(cmd.metaKey);
            const paneEl = document.querySelectorAll<HTMLElement>(
              ".pane[data-pane-id]",
            )[pIdx];
            const links = [
              ...(paneEl?.querySelectorAll<HTMLAnchorElement>("a.wiki") ?? []),
            ];
            const linkEl = links.find((a) => {
              const wt = a.dataset.wikiTarget ?? "";
              const txt = a.textContent ?? "";
              return !targetSub || wt.includes(targetSub) || txt.includes(targetSub);
            });
            if (linkEl) {
              linkEl.dispatchEvent(
                new MouseEvent("click", {
                  bubbles: true,
                  cancelable: true,
                  metaKey,
                }),
              );
              await new Promise((r) => window.setTimeout(r, 120));
            }
          } else if (op === "pdf_action") {
            const pIdx = typeof cmd.index === "number" ? cmd.index : 0;
            const kind = String(cmd.kind ?? "");
            const paneEl = document.querySelectorAll<HTMLElement>(
              ".pane[data-pane-id]",
            )[pIdx];
            if (paneEl) {
              if (kind === "zoom_in") {
                paneEl
                  .querySelector<HTMLButtonElement>('[data-pdf-action="zoom-in"]')
                  ?.click();
                await new Promise((r) => window.setTimeout(r, 200));
              } else if (kind === "next_page") {
                paneEl
                  .querySelector<HTMLButtonElement>('[data-pdf-action="next"]')
                  ?.click();
                await new Promise((r) => window.setTimeout(r, 180));
              } else if (kind === "search") {
                const inputEl = paneEl.querySelector<HTMLInputElement>(
                  ".pdf-search-box input",
                );
                if (inputEl) {
                  const setter = Object.getOwnPropertyDescriptor(
                    HTMLInputElement.prototype,
                    "value",
                  )?.set;
                  setter?.call(inputEl, String(cmd.query ?? ""));
                  inputEl.dispatchEvent(new Event("input", { bubbles: true }));
                  await new Promise((r) => window.setTimeout(r, 250));
                }
              }
            }
          }

          await new Promise((r) => window.setTimeout(r, 40));
          const latest = devBridgeRef.current!;
          const rects = [
            ...document.querySelectorAll<HTMLElement>(".pane[data-pane-id]"),
          ].map((el) => {
            const r = el.getBoundingClientRect();
            return {
              id: el.dataset.paneId,
              empty: el.dataset.paneEmpty === "true",
              left: Math.round(r.left),
              top: Math.round(r.top),
              width: Math.round(r.width),
              height: Math.round(r.height),
            };
          });
          const splitChildren = splitContainerRef.current
            ? [...splitContainerRef.current.children].map((el) => ({
                tag: el.tagName,
                cls: el.className,
                paneId: (el as HTMLElement).dataset?.paneId ?? null,
                title:
                  el.querySelector(".pane-head .name")?.textContent ?? null,
              }))
            : [];
          const toastEl = document.querySelector<HTMLElement>(".toast.show");
          const mergeOverlayEl =
            document.querySelector<HTMLElement>(".merge-drop-ov");

          const sidebarState = {
            rootTitle:
              document.querySelector<HTMLElement>(".side-head .side-title")
                ?.textContent ?? null,
            folderRootPath: latest.folderIndex?.rootPath ?? null,
            folders: [
              ...document.querySelectorAll<HTMLElement>(".tree .folder"),
            ].map((el) => (el.textContent || "").replace(/^[▸▾]\s*/, "").trim()),
            files: [
              ...document.querySelectorAll<HTMLElement>(".tree .file"),
            ].map((el) => ({
              name: el.dataset.filePath
                ? basename(el.dataset.filePath)
                : (el.querySelector(".fname")?.textContent ?? ""),
              path: el.dataset.filePath ?? null,
            })),
          };
          const wikiLinksByPane = [
            ...document.querySelectorAll<HTMLElement>(".pane[data-pane-id]"),
          ].map((paneEl) =>
            [...paneEl.querySelectorAll<HTMLAnchorElement>("a.wiki")].map(
              (a) => ({
                text: a.textContent ?? "",
                target: a.dataset.wikiTarget ?? "",
                heading: a.dataset.wikiHeading ?? "",
                exists: a.dataset.wikiExists === "true",
              }),
            ),
          );

          hot.send("md-reader:test-res", {
            id: payload.id,
            ok: true,
            data: {
              workspaceLoaded: latest.workspaceLoaded,
              layout: latest.layout,
              activeId: latest.activeId,
              sizes: latest.sizes,
              dpr: window.devicePixelRatio || 1,
              isMacOs: IS_MACOS,
              resolvedTarget,
              dragMidState,
              narrowCheck,
              windowLabels,
              mergeOverlayText: mergeOverlayEl?.textContent ?? null,
              quickOpenVisible: !!document.querySelector(".quick-open"),
              unsavedModal: {
                visible: !!document.querySelector(".unsaved-dialog"),
                title:
                  document.querySelector<HTMLElement>(".unsaved-dialog .ud-title")
                    ?.textContent ?? null,
              },
              editStates: latest.panes.map((p) => {
                const el = document.querySelector<HTMLElement>(
                  `.pane[data-pane-id="${p.id}"]`,
                );
                const ta = el?.querySelector<HTMLTextAreaElement>(
                  "textarea.editor",
                );
                return {
                  id: p.id,
                  mode: p.mode,
                  isDirty: isPaneDirty(p),
                  hasEditBar: !!el?.querySelector(".edit-bar"),
                  hasConflictBar: !!el?.querySelector(".conflict-bar"),
                  hasTextarea: !!ta,
                  textareaValue: ta?.value ?? null,
                  draftContent: p.draftContent ?? null,
                  docContent: p.doc?.content ?? null,
                };
              }),
              formatStates: latest.panes.map((p) => {
                const el = document.querySelector<HTMLElement>(
                  `.pane[data-pane-id="${p.id}"]`,
                );
                const iframe = el?.querySelector<HTMLIFrameElement>(
                  "iframe.html-sandbox-frame",
                );
                const img = el?.querySelector<HTMLImageElement>(".img-stage img");
                const pdfEl = el?.querySelector<HTMLElement>(".pdf-viewer");
                return {
                  id: p.id,
                  fileType: p.doc?.fileType ?? null,
                  hljsCount:
                    el?.querySelectorAll(".hljs span[class^='hljs-']").length ?? 0,
                  imgNaturalWidth: img?.naturalWidth ?? 0,
                  htmlSandboxAttr: iframe?.getAttribute("sandbox"),
                  pdfPages: pdfEl ? Number(pdfEl.dataset.pdfPages || 0) : null,
                  pdfCurrentPage: pdfEl
                    ? Number(pdfEl.dataset.pdfCurrentPage || 0)
                    : null,
                  pdfZoom: pdfEl ? Number(pdfEl.dataset.pdfZoom || 0) : null,
                  pdfMatches: pdfEl
                    ? Number(pdfEl.dataset.pdfMatches || 0)
                    : null,
                  pdfHasCanvas: !!pdfEl?.querySelector("canvas"),
                };
              }),
              sidebarState,
              wikiLinksByPane,
              closedCount: latest.closedPanes.length,
              toast: toastEl?.textContent ?? null,
              rects,
              splitChildren,
              panes: latest.panes.map((p) => ({
                id: p.id,
                name: p.doc?.name ?? p.mockFileName ?? null,
                path: p.doc?.path ?? null,
                mode: p.mode,
              })),
            },
          });
          return;
        }

        if (payload.action === "update_settings" && payload.settingsPatch) {
          snap?.updateSettings(payload.settingsPatch);
          await new Promise((r) => window.setTimeout(r, 80));
          const after = devBridgeRef.current;
          hot.send("md-reader:test-res", {
            id: payload.id,
            ok: true,
            data: { settings: after?.settings },
          });
          return;
        }

        if (payload.action === "get_ui_state") {
          const win = document.querySelector<HTMLElement>(".window");
          const firstPane = document.querySelector<HTMLElement>(".pane");
          hot.send("md-reader:test-res", {
            id: payload.id,
            ok: true,
            data: {
              workspaceLoaded: snap?.workspaceLoaded ?? false,
              settings: snap?.settings,
              fontSize: snap?.fontSize,
              resolvedTheme: snap?.resolvedTheme,
              dataThemeAttr: win?.dataset.theme ?? null,
              dataGlassAttr: win?.dataset.glass ?? null,
              bodyBg: window.getComputedStyle(document.body).backgroundColor,
              paneBg: firstPane
                ? window.getComputedStyle(firstPane).backgroundColor
                : null,
              cssFs: win?.style.getPropertyValue("--fs") ?? "",
              cssMaxWidth: win?.style.getPropertyValue("--md-max-width") ?? "",
            },
          });
          return;
        }

        if (payload.action === "reload_app") {
          hot.send("md-reader:test-res", {
            id: payload.id,
            ok: true,
            data: { reloading: true },
          });
          window.setTimeout(() => window.location.reload(), 40);
          return;
        }

        hot.send("md-reader:test-res", {
          id: payload.id,
          ok: false,
          error: "unsupported action",
        });
      } catch (err) {
        hot.send("md-reader:test-res", {
          id: payload.id,
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    };

    hot.on("md-reader:test-cmd", handler);
    return () => {
      hot.off("md-reader:test-cmd", handler);
    };
  }, [isDetachedWindow, loadRealDocument]);

  const titleFolderName =
    folderIndex?.rootName ??
    (activeRealDoc ? activeRealDoc.folderName : "Markdown 阅读器");
  const titleFileName = activeRealDoc ? activeRealDoc.name : activeMockName;

  const renderPaneCard = (pane: PaneState, flexStyle: CSSProperties) => {
    const paneDropZone =
      dropTarget &&
      dropTarget.targetPaneId === pane.id &&
      dropTarget.zone !== "empty"
        ? dropTarget.zone
        : null;
    return (
      <PaneCard
        key={pane.id}
        pane={pane}
        isActive={pane.id === activeId}
        isDirty={isPaneDirty(pane)}
        canReorder={true}
        canDetach={!isDetachedWindow || panes.length > 1}
        canMergeBack={isDetachedWindow}
        isDragging={paneDrag?.fromId === pane.id}
        isReorderTarget={paneDrag?.targetId === pane.id}
        reorderTick={reorderTick}
        style={flexStyle}
        mockFile={
          pane.mockFileName ? (MOCK_FILES[pane.mockFileName] ?? null) : null
        }
        showLineNumbers={settings.showLineNumbers}
        showProperties={settings.showProperties}
        wrapLines={settings.wrapLines}
        tabSize={settings.tabSize}
        autoRefresh={settings.autoRefresh}
        wikiClickMode={settings.wikiClickMode}
        dropZone={paneDropZone}
        dropDir={dropTarget?.dir ?? "row"}
        onActivate={setActiveId}
        onHeadMouseDown={handlePaneHeadMouseDown}
        onDetach={(pid) => void detachPane(pid)}
        onMergeBack={(pid) => void mergePaneBack(pid)}
        onHeadingScrolled={(pid) =>
          setPanes((prev) =>
            prev.map((p) =>
              p.id === pid ? { ...p, pendingHeading: null } : p,
            ),
          )
        }
        onScrollRatioChange={(pid, ratio) => {
          scrollRatiosRef.current[pid] = ratio;
          syncScrollFrom(pid, ratio);
        }}
        onChangeMode={(pid, mode) => void setPaneMode(pid, mode)}
        onChangeDraft={handleChangeDraft}
        onSaveEdit={(pid) => void savePaneEdit(pid)}
        onDiscardEdit={discardPaneEdit}
        onResolveConflict={(pid, choice) => void resolveConflict(pid, choice)}
        onClose={(pid) => void closePane(pid)}
        onOpenFileDialog={(pid) => void openFileDialog(pid)}
        onSelectMockFile={(name, newPane, pid) =>
          void handleSelectMockFile(name, newPane, pid)
        }
        onOpenWikiTarget={(srcPaneId, targetPath, heading, newPane) =>
          void openRealFileInPane(targetPath, {
            targetPaneId: srcPaneId,
            openInNewPane: newPane,
            insertAfterPaneId: srcPaneId,
            heading,
          })
        }
        onWatchedUpdate={handleWatchedUpdate}
        onToggleTask={(pid, line, checked) => void toggleTask(pid, line, checked)}
        onWatchedDelete={handleWatchedDelete}
        onInternalDragOver={handleInternalDragOver}
        onInternalDragLeave={handleInternalDragLeave}
        onInternalDrop={handleInternalDrop}
        onShowToast={showToast}
      />
    );
  };

  const gridRows: PaneState[][] = [];
  if (layout === "grid") {
    for (let i = 0; i < panes.length; i += 2) {
      gridRows.push(panes.slice(i, i + 2));
    }
  }

  const windowVars = {
    "--fs": `${fontSize}px`,
    "--font-body": BODY_FONT_CSS[settings.bodyFont],
    "--font-code": CODE_FONT_CSS[settings.codeFont],
    "--md-max-width": settings.contentWidth === "full" ? "100%" : "760px",
    "--md-line-height": LINE_HEIGHT_CSS[settings.lineHeight],
    "--tab-size": String(settings.tabSize),
  } as CSSProperties;

  return (
    <div
      className="window"
      data-theme={resolvedTheme}
      data-glass={settings.liquidGlass ? "on" : "off"}
      style={windowVars}
    >
      <TitleBar
        folderName={titleFolderName}
        activeFile={titleFileName}
        showMergeAll={isDetachedWindow}
        onToggleSidebar={() => setSidebarHidden((prev) => !prev)}
        onAddPaneClick={addEmptyPane}
        onMergeAllBack={() => void mergeAllBack()}
      />

      <div className="body">
        <Sidebar
          hidden={sidebarHidden}
          tree={MOCK_TREE}
          activeFile={activeRealDoc ? null : activeMockName}
          folderIndex={folderIndex}
          filteredTree={filteredTree}
          activeRealPath={activeRealDoc?.path ?? null}
          onSelectFile={(name, openInNewPane) =>
            void handleSelectMockFile(name, openInNewPane)
          }
          onSelectRealFile={(filePath, openInNewPane) =>
            void openRealFileInPane(filePath, { openInNewPane })
          }
          onStartMockDrag={(name) => {
            if (mockDragEndTimerRef.current !== null) {
              window.clearTimeout(mockDragEndTimerRef.current);
              mockDragEndTimerRef.current = null;
            }
            sidebarDragRef.current = { kind: "mock", name };
          }}
          onStartRealDrag={(filePath) => {
            if (mockDragEndTimerRef.current !== null) {
              window.clearTimeout(mockDragEndTimerRef.current);
              mockDragEndTimerRef.current = null;
            }
            sidebarDragRef.current = { kind: "real", path: filePath };
          }}
          onEndMockDrag={() => {
            if (mockDragEndTimerRef.current !== null) {
              window.clearTimeout(mockDragEndTimerRef.current);
            }
            mockDragEndTimerRef.current = window.setTimeout(() => {
              sidebarDragRef.current = null;
              setDropTarget(null);
              mockDragEndTimerRef.current = null;
            }, 80);
          }}
          onChangeFolderClick={() => void openFolderDialog()}
          onOpenSettings={() => {
            setSettingsSection("look");
            setSettingsOpen(true);
          }}
        />

        <main
          ref={workspaceRef}
          className="workspace"
          onDragOver={(e) => {
            if (!sidebarDragRef.current) return;
            if ((e.target as HTMLElement).closest(".pane")) return;
            e.preventDefault();
            setDropTarget({
              targetPaneId: null,
              zone: "empty",
              dir: layout === "col" ? "col" : "row",
            });
          }}
          onDrop={(e) => {
            if (!sidebarDragRef.current) return;
            if ((e.target as HTMLElement).closest(".pane")) return;
            e.preventDefault();
            const dragged = sidebarDragRef.current;
            sidebarDragRef.current = null;
            setDropTarget(null);
            if (dragged.kind === "real") {
              void applyDroppedPaths([dragged.path], {
                targetPaneId: null,
                zone: "empty",
                dir: layout === "col" ? "col" : "row",
              });
            } else {
              handleSelectMockFile(dragged.name, true);
            }
          }}
        >
          {panes.length === 0 ? (
            <div
              key="ws-empty"
              className={`empty empty-card${
                dropTarget?.zone === "empty" ? " drop-hot" : ""
              }`}
            >
              <div>
                没有打开的文件
                <br />
                从左侧文件列表点一个，或把文件从 Finder 拖进来
              </div>
              <button
                type="button"
                className="btn"
                onClick={() => void openFileDialog()}
              >
                打开文件…（⌘O）
              </button>
            </div>
          ) : layout === "grid" ? (
            <div
              key="ws-grid"
              ref={splitContainerRef}
              className="split col grid-root"
            >
              {gridRows.flatMap((rowPanes, rowIdx) => {
                const rowWeight =
                  gridRowSizes.length === gridRows.length
                    ? gridRowSizes[rowIdx]
                    : 1;
                const colPair = gridColSizes[rowIdx] ?? [1, 1];
                const elems: ReactNode[] = [];
                if (rowIdx > 0) {
                  elems.push(
                    <div
                      key={`grid-rgutter-${rowIdx}`}
                      className="gutter"
                      onMouseDown={(e) =>
                        handleGridRowGutterMouseDown(
                          e,
                          rowIdx - 1,
                          gridRows.length,
                        )
                      }
                    />,
                  );
                }
                elems.push(
                  <div
                    key={`grid-row-${rowIdx}`}
                    className="grid-row-slot"
                    data-row-idx={rowIdx}
                    style={{ flex: `${rowWeight} 1 0` }}
                  >
                    {rowPanes.length === 1 ? (
                      renderPaneCard(rowPanes[0], { flex: "1 1 0" })
                    ) : (
                      <div className="split row grid-row">
                        {renderPaneCard(rowPanes[0], {
                          flex: `${colPair[0]} 1 0`,
                        })}
                        <div
                          className="gutter"
                          onMouseDown={(e) =>
                            handleGridColGutterMouseDown(e, rowIdx)
                          }
                        />
                        {renderPaneCard(rowPanes[1], {
                          flex: `${colPair[1]} 1 0`,
                        })}
                      </div>
                    )}
                  </div>,
                );
                return elems;
              })}
            </div>
          ) : (
            <div
              key="ws-split"
              ref={splitContainerRef}
              className={`split ${layout === "col" ? "col" : "row"}`}
            >
              {panes.flatMap((pane, idx) => {
                const weight =
                  sizes.length === panes.length ? sizes[idx] : 1;
                const elems: ReactNode[] = [];
                if (idx > 0) {
                  elems.push(
                    <div
                      key={`gutter-${pane.id}`}
                      className={`gutter${
                        draggingGutterIdx === idx - 1 ? " drag" : ""
                      }`}
                      onMouseDown={(e) => handleGutterMouseDown(e, idx - 1)}
                    />,
                  );
                }
                elems.push(renderPaneCard(pane, { flex: `${weight} 1 0` }));
                return elems;
              })}
            </div>
          )}

          <LayoutFab
            layout={layout}
            onSelectLayout={(next) => setLayout(next)}
            onAddPaneClick={addEmptyPane}
          />

          {mergeHover.active && (
            <div className="merge-drop-ov">
              ↙ 松手把「{mergeHover.title || "该栏"}」合回这里
            </div>
          )}
        </main>
      </div>

      <SettingsModal
        open={settingsOpen}
        initialSection={settingsSection}
        settings={settings}
        onUpdateSettings={updateSettings}
        onClose={() => setSettingsOpen(false)}
        onShowToast={showToast}
        recentCount={recentFiles.length}
        onClearRecent={() => {
          clearRecentFiles();
          showToast("已清除最近打开记录");
        }}
      />

      <QuickOpenModal
        open={quickOpenOpen}
        folderIndex={folderIndex}
        settings={settings}
        onSelectFile={(filePath, openInNewPane) =>
          void openRealFileInPane(filePath, { openInNewPane })
        }
        onClose={() => setQuickOpenOpen(false)}
      />

      <UnsavedModal
        open={!!unsavedPrompt}
        title={unsavedPrompt?.title ?? ""}
        message={unsavedPrompt?.message ?? ""}
        onChoice={handleUnsavedChoice}
      />

      {paneDrag && (
        <div
          className={`drag-card-ghost${
            paneDrag.detach || paneDrag.mergeTarget ? " detach-ready" : ""
          }`}
          style={{ left: paneDrag.x + 14, top: paneDrag.y + 14 }}
        >
          <div className="drag-card-head">
            <span className="drag-card-title">{paneDrag.label}</span>
            <span className="drag-card-badge">{paneDrag.modeBadge}</span>
          </div>
          <div className="drag-card-snippet">{paneDrag.snippet}</div>
          {paneDrag.mergeTarget ? (
            <div className="drag-card-detach-bar">↙ 松手合回目标窗口</div>
          ) : (
            paneDrag.detach && (
              <div className="drag-card-detach-bar">↗ 松手拆成独立窗口</div>
            )
          )}
        </div>
      )}

      <div className={`toast${toastMsg ? " show" : ""}`}>{toastMsg ?? ""}</div>
    </div>
  );
}

export default App;
