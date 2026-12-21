import {
  type CSSProperties,
  type ReactNode,
  useCallback,
  useEffect,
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
import { StatusBar } from "./components/StatusBar";
import { docStatsFromHtml, formatDocStats } from "./markdown/stats";
import { OutlinePanel } from "./components/OutlinePanel";
import { PaneCard } from "./components/PaneCard";
import { QuickOpenModal } from "./components/QuickOpenModal";
import { SettingsModal } from "./components/SettingsModal";
import { useAppUpdate } from "./hooks/useAppUpdate";
import { Sidebar } from "./components/Sidebar";
import { TitleBar } from "./components/TitleBar";
import { UnsavedModal } from "./components/UnsavedModal";
import { MOCK_FILES, MOCK_TREE } from "./data/mockData";
import {
  CODE_EXTS,
  detectFileType,
  getExtension,
  HTML_EXTS,
  IMG_EXTS,
  renderCodeToSafeHtml,
} from "./fs/fileTypes";
import { filterFolderTree, scanFolder } from "./fs/folderScanner";
import { useFileDrop } from "./hooks/useFileDrop";
import { useFolderWatcher } from "./hooks/useFolderWatcher";
import { useGutterDrag } from "./hooks/useGutterDrag";
import { usePaneWindows } from "./hooks/usePaneWindows";
import { usePaneHeadDrag, type PaneDragState } from "./hooks/usePaneHeadDrag";
import { useStartupRestore } from "./hooks/useStartupRestore";
import {
  usePaneEditing,
  type UnsavedPromptState,
} from "./hooks/usePaneEditing";
import { useSyncScroll } from "./hooks/useSyncScroll";
import { basename, normPath, parentDirName } from "./markdown/pathUtils";
import {
  prepareMarkdownContext,
  renderMarkdownToSafeHtml,
} from "./markdown/renderMarkdown";
import { extractOutline, type OutlineItem } from "./markdown/outline";
import { toggleTaskAtLine } from "./markdown/taskList";
import {
  resolveTheme,
  resolveCurrentWebviewLabel,
  IS_MACOS,
  IS_WINDOWS,
  kb,
  LINE_HEIGHT_CSS,
  BODY_FONT_CSS,
  CODE_FONT_CSS,
  isPaneDirty,
  nextPaneId,
  createInitialPane,
} from "./app/helpers";
import type { DetachedPaneInit } from "./app/helpers";
import { runMenuAction } from "./app/menuActions";
import { winShortcutAction } from "./app/winShortcuts";
import { printRenderedNote } from "./app/print";
import { useDevBridge, type DevBridgeSnapshot } from "./dev/useDevBridge";

import {
  clampFontSize,
  DEFAULT_SETTINGS,
  saveRecentFiles,
  saveSettings,
  saveWorkspace,
} from "./store/settingsStore";
import {
  AppSettings,
  ClosedPaneRecord,
  DropTarget,
  FolderIndex,
  LayoutMode,
  PaneMode,
  PaneState,
  PersistedWorkspace,
  RealDocument,
  SettingsSectionId,
} from "./types";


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
  const [sidebarView, setSidebarView] = useState<"files" | "outline">("files");
  /** 专注模式：只留当前栏的正文，侧边栏、标题栏按钮和其他栏都藏起来 */
  const [focusMode, setFocusMode] = useState(false);
  const [panes, setPanes] = useState<PaneState[]>(() => [createInitialPane()]);
  const [activeId, setActiveId] = useState<string>("pane-1");
  const [layout, setLayout] = useState<LayoutMode>("row");
  const [sizes, setSizes] = useState<number[]>([1]);
  const [closedPanes, setClosedPanes] = useState<ClosedPaneRecord[]>([]);
  const [dropTarget, setDropTarget] = useState<DropTarget | null>(null);
  const [draggingGutterIdx, setDraggingGutterIdx] = useState<number | null>(
    null,
  );
  const [paneDrag, setPaneDrag] = useState<PaneDragState | null>(null);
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
  const [unsavedPrompt, setUnsavedPrompt] =
    useState<UnsavedPromptState | null>(null);
  const [pdfOutlines, setPdfOutlines] = useState<Record<string, OutlineItem[]>>(
    {},
  );
  const [pdfPages, setPdfPages] = useState<Record<string, number>>({});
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

  const {
    handleUnsavedChoice,
    savePaneEdit,
    enterEditMode,
    discardPaneEdit,
    handleChangeDraft,
    resolveConflict,
    guardPaneDirty,
    guardAllDirty,
  } = usePaneEditing({
    panes,
    panesRef,
    setPanes,
    settings,
    settingsRef,
    folderIndexRef,
    recentSavedRef,
    setUnsavedPrompt,
    showToast,
  });
  const syncScrollFrom = useSyncScroll(settingsRef, panesRef);

  const openRealFileInPane = useCallback(
    async (
      filePath: string,
      options?: {
        targetPaneId?: string;
        openInNewPane?: boolean;
        insertAfterPaneId?: string;
        /** 新栏插在这一栏的前面（左边 / 上面）；和 insertAfterPaneId 同时给时以它为准 */
        insertBeforePaneId?: string;
        heading?: string;
        pushHistory?: boolean;
      },
    ) => {
      try {
        filePath = normPath(filePath); // Windows：反斜杠统一成正斜杠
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
          const beforeIdx = options?.insertBeforePaneId
            ? prev.findIndex((p) => p.id === options.insertBeforePaneId)
            : -1;
          const anchorId = options?.insertAfterPaneId ?? activeIdRef.current;
          const anchorIdx = prev.findIndex((p) => p.id === anchorId);
          const insertAt =
            beforeIdx >= 0
              ? beforeIdx
              : anchorIdx >= 0
                ? anchorIdx + 1
                : prev.length;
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

        // 换了文件，这一栏记的滚动位置作废，免得之后被重新创建时滚到旧文件的位置
        delete scrollRatiosRef.current[effectiveId];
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
  useStartupRestore({
    isDetachedWindow,
    loadRealDocument,
    openRealFileInPane,
    panesRef,
    sizesRef,
    activeIdRef,
    scrollRatiosRef,
    folderIndexRef,
    setSettings,
    setSettingsLoaded,
    setFontSize,
    setRecentFiles,
    setLayout,
    setSidebarHidden,
    setPanes,
    setSizes,
    setActiveId,
    setOpenedFolder,
    setFolderIndex,
    setWorkspaceLoaded,
  });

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
  /** 跟随系统时不能把窗口外观锁死，否则读不到系统的深浅色变化 */
  const followSystem = settings.theme === "auto";

  useEffect(() => {
    if (IS_WINDOWS) {
      // Windows 11：浅色 / 深色主题用 Mica 背景；护眼主题有自己的底色，不用。
      // Rust 告诉我们 Mica 真的开了（Windows 10 不支持），背景才透明
      document.documentElement.dataset.glass = "off";
      void invoke<boolean>("set_liquid_glass", {
        enabled: resolvedTheme === "light" || resolvedTheme === "dark",
        resolvedTheme,
        followSystem,
      })
        .then((on) => {
          document.documentElement.dataset.mica = on ? "on" : "off";
        })
        .catch(() => {
          document.documentElement.dataset.mica = "off";
        });
      return;
    }
    // 液态玻璃是 Mac 专属外观
    const glassOn = settings.liquidGlass;
    document.documentElement.dataset.glass = glassOn ? "on" : "off";
    void invoke("set_liquid_glass", {
      enabled: glassOn,
      resolvedTheme,
      followSystem,
    }).catch(() => {});
  }, [settings.liquidGlass, resolvedTheme, followSystem]);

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
        const idx = await scanFolder(normPath(dirPath));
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
      delete scrollRatiosRef.current[effectiveId];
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

  const {
    applyDroppedPaths,
    handleNativeDropEvent,
    handleInternalDragOver,
    handleInternalDragLeave,
    handleInternalDrop,
  } = useFileDrop({
    panes,
    activeId,
    layout,
    settings,
    workspaceRef,
    sidebarDragRef,
    mockDragEndTimerRef,
    setDropTarget,
    openRealFileInPane,
    handleSelectMockFile,
    showToast,
  });

  // 分隔缝拖动调大小
  const {
    handleGutterMouseDown,
    handleGridRowGutterMouseDown,
    handleGridColGutterMouseDown,
  } = useGutterDrag({
    splitContainerRef,
    layout,
    panes,
    sizes,
    setSizes,
    setDraggingGutterIdx,
    gridRowSizes,
    setGridRowSizes,
    gridColSizes,
    setGridColSizes,
  });

  useEffect(() => {
    return () => {
      document.body.classList.remove("reordering");
      void invoke("clear_merge_hover").catch(() => {});
    };
  }, []);

  const { detachPane, mergePaneBack, mergeAllBack, acceptMergedPanes } = usePaneWindows({
    currentWebviewLabel,
    isDetachedWindow,
    panesRef,
    sizesRef,
    activeIdRef,
    settingsRef,
    scrollRatiosRef,
    setPanes,
    setSizes,
    setActiveId,
    loadRealDocument,
    guardPaneDirty,
    guardAllDirty,
    showToast,
  });

  const { handlePaneHeadMouseDown } = usePaneHeadDrag({
    currentWebviewLabel,
    isDetachedWindow,
    panesRef,
    sizesRef,
    activeIdRef,
    flipRectsRef,
    reorderTick,
    setPanes,
    setSizes,
    setActiveId,
    setPaneDrag,
    setReorderTick,
    detachPane,
    mergePaneBack,
  });

  const activePane = panes.find((p) => p.id === activeId) ?? panes[0] ?? null;
  const activeRealDoc = activePane?.doc ?? null;
  // 侧边栏「大纲」：当前栏是 Markdown 或 PDF 时显示对应大纲/目录
  const activeOutlineKind: "md" | "pdf" | "none" =
    activeRealDoc?.fileType === "md"
      ? "md"
      : activeRealDoc?.fileType === "pdf"
        ? "pdf"
        : "none";
  const activeOutline = useMemo(() => {
    if (activeOutlineKind === "md" && activeRealDoc) {
      return extractOutline(activeRealDoc.renderedHtml);
    }
    if (activeOutlineKind === "pdf" && activePane) {
      return pdfOutlines[activePane.id] ?? [];
    }
    return null;
  }, [
    activeOutlineKind,
    activeRealDoc?.renderedHtml,
    activePane?.id,
    pdfOutlines,
  ]);
  const handlePdfOutline = useCallback((paneId: string, items: OutlineItem[]) => {
    setPdfOutlines((prev) => ({ ...prev, [paneId]: items }));
  }, []);
  const handlePdfPageChange = useCallback((paneId: string, page: number) => {
    setPdfPages((prev) =>
      prev[paneId] === page ? prev : { ...prev, [paneId]: page },
    );
  }, []);
  const handlePdfPageHandled = useCallback((paneId: string) => {
    setPanes((prev) =>
      prev.map((p) =>
        p.id === paneId ? { ...p, pendingPdfPage: null } : p,
      ),
    );
  }, []);
  const jumpToOutlineItem = useCallback(
    (item: OutlineItem) => {
      const target = panesRef.current.find((p) => p.id === activeIdRef.current);
      if (!target?.doc) return;
      if (target.doc.fileType === "pdf") {
        if (item.page != null) {
          setPanes((prev) =>
            prev.map((p) =>
              p.id === target.id ? { ...p, pendingPdfPage: item.page } : p,
            ),
          );
        } else {
          showToast("该目录项没有指定页码");
        }
        return;
      }
      if (target.mode === "edit") {
        showToast("正在编辑，先保存或切回预览再跳转");
        return;
      }
      setPanes((prev) =>
        prev.map((p) =>
          p.id === target.id
            ? {
                ...p,
                pendingHeading: item.id,
                mode: p.mode === "source" ? "preview" : p.mode,
              }
            : p,
        ),
      );
    },
    [showToast],
  );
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

  const toggleFocusMode = useCallback(() => {
    setFocusMode((prev) => {
      if (!prev) showToast(kb("专注模式：按 Esc 或 ⇧⌘F 退出"));
      return !prev;
    });
  }, [showToast]);

  // 专注模式下按 Esc 退出（输入框、编辑框里的 Esc 不拦）
  useEffect(() => {
    if (!focusMode) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if ((e.target as HTMLElement | null)?.closest("input, textarea")) return;
      setFocusMode(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [focusMode]);

  // 打印 / 存储为 PDF：拿当前栏已经画好的 .md DOM（含 Mermaid 图），保证图能印出来
  const printActivePane = useCallback(() => {
    const pane = panesRef.current.find((p) => p.id === activeIdRef.current);
    const doc = pane?.doc;
    if (!doc || doc.fileType !== "md") {
      showToast("目前只能打印 Markdown 笔记：先点一下要打印的那一栏");
      return;
    }
    const mdEl = document.querySelector<HTMLElement>(
      `[data-pane-id="${CSS.escape(pane.id)}"] .pane-body .md`,
    );
    const htmlToPrint = mdEl ? mdEl.innerHTML : doc.renderedHtml;
    const title = doc.name.replace(/\.(md|markdown)$/i, "");
    void printRenderedNote(htmlToPrint, title).catch((err) => {
      showToast(`无法打印：${err instanceof Error ? err.message : String(err)}`);
    });
  }, [showToast]);

  const dispatchAction = useCallback(
    (actionId: string) => {
      runMenuAction(actionId, {
        activePane,
        activeRealDoc,
        hasOpenPaneContent,
        canPreview,
        settings,
        folderIndexRef,
        lastMenuZoomAtRef,
        showToast,
        updateSettings,
        setSettingsSection,
        setSettingsOpen,
        setPaneMode,
        setLayout,
        setFontSize,
        setSidebarHidden,
        setQuickOpenOpen,
        navigateHistory,
        cyclePane,
        savePaneEdit,
        reopenClosedPane,
        openRealFileInPane,
        openFolderDialog,
        openFileDialog,
        enterEditMode,
        closePane,
        clearRecentFiles,
        addEmptyPane,
        printActivePane,
        toggleFocusMode,
      });
    },
    [
      activePane,
      activeRealDoc,
      addEmptyPane,
      canPreview,
      clearRecentFiles,
      closePane,
      cyclePane,
      enterEditMode,
      folderIndexRef,
      hasOpenPaneContent,
      lastMenuZoomAtRef,
      navigateHistory,
      openFileDialog,
      openFolderDialog,
      openRealFileInPane,
      printActivePane,
      reopenClosedPane,
      savePaneEdit,
      setFontSize,
      setLayout,
      setPaneMode,
      setQuickOpenOpen,
      setSettingsOpen,
      setSettingsSection,
      setSidebarHidden,
      settings,
      showToast,
      updateSettings,
      toggleFocusMode,
    ],
  );

  // 右键菜单照原生软件：只在选中的文字上、或输入框里显示系统菜单（拷贝、查询等）；
  // 其他地方不弹，避免出现浏览器自带的「重新载入」——点了会丢掉没保存的编辑
  useEffect(() => {
    const onContextMenu = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest("textarea, input")) return;
      const sel = window.getSelection();
      const hasSelection = !!sel && !sel.isCollapsed && sel.toString().trim() !== "";
      if (hasSelection && target?.closest(".md, .src, .frontmatter-bar, .textLayer")) return;
      e.preventDefault();
    };
    window.addEventListener("contextmenu", onContextMenu);
    return () => window.removeEventListener("contextmenu", onContextMenu);
  }, []);

  // Windows：菜单快捷键由网页自己接（见 winShortcuts.ts），记下刚执行过的动作，
  // 万一原生菜单也响应了同一下按键，不会执行两次
  const lastKeyActionRef = useRef<{ id: string; at: number } | null>(null);
  const dispatchActionRef = useRef(dispatchAction);
  dispatchActionRef.current = dispatchAction;
  useEffect(() => {
    if (!IS_WINDOWS) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const id = winShortcutAction(e);
      if (!id) return;
      e.preventDefault();
      if (e.repeat && !id.startsWith("view:zoom")) return;
      lastKeyActionRef.current = { id, at: Date.now() };
      if (id === "window:close") {
        // 和菜单一样走正常关闭流程，未保存提醒照常生效
        void getCurrentWindow().close();
        return;
      }
      dispatchActionRef.current(id);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  // 监听当前窗口的原生菜单点击与快捷键
  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | null = null;
    try {
      void getCurrentWebview()
        .listen<string>("menu-action", (event) => {
          const last = lastKeyActionRef.current;
          if (last && last.id === event.payload && Date.now() - last.at < 400) return;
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
      // Windows 的放大已由快捷键表处理（那边会 preventDefault）
      if (!e.defaultPrevented && (IS_WINDOWS ? e.ctrlKey : e.metaKey) && e.key === "+") {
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

  // 软件内更新：装之前要知道每个窗口有没有未保存的修改，所以各窗口都把状态报给 Rust
  const hasDirtyPane = panes.some(isPaneDirty);
  useEffect(() => {
    void invoke("set_window_dirty", { dirty: hasDirtyPane }).catch(() => {});
  }, [hasDirtyPane]);

  const appUpdate = useAppUpdate({
    autoCheck:
      settingsLoaded && settings.autoCheckUpdate && !isDetachedWindow && !import.meta.env.DEV,
    guardAllDirty,
    showToast,
  });

  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | null = null;
    try {
      void getCurrentWindow()
        .onCloseRequested(async (event) => {
          // 主窗口照 Mac 原生软件：不销毁，只藏起来，程序留在程序坞（点图标再显示）
          if (!isDetachedWindow) {
            event.preventDefault();
            if (panesRef.current.some(isPaneDirty)) {
              const ok = await guardAllDirtyRef.current();
              if (!ok || disposed) return;
            }
            // Windows 习惯：关主窗口就是退出；Mac 才只藏起来
            await invoke(IS_MACOS ? "hide_window" : "force_close_window").catch(() => {});
            return;
          }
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
  const devBridgeRef = useRef<DevBridgeSnapshot | null>(null);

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
    appUpdate,
    discardPaneEdit,
    resolveConflict,
    handleUnsavedChoice,
  };

  useDevBridge({
    devBridgeRef,
    isDetachedWindow,
    loadRealDocument,
    panesRef,
    activeIdRef,
    sizesRef,
    splitContainerRef,
    sidebarDragRef,
    setPanes,
    setActiveId,
    setSizes,
    setSidebarHidden,
  });

  const titleFolderName =
    folderIndex?.rootName ??
    (activeRealDoc ? activeRealDoc.folderName : "Markdown 阅读器");
  const titleFileName = activeRealDoc ? activeRealDoc.name : activeMockName;

  // Windows 底部状态栏：当前栏的字数和阅读时间（Mac 版仍显示在每一栏的左下角）
  const activeHtml =
    IS_WINDOWS && activeRealDoc?.fileType === "md" ? activeRealDoc.renderedHtml : "";
  const statusStats = useMemo(
    () => (activeHtml ? formatDocStats(docStatsFromHtml(activeHtml)) : ""),
    [activeHtml],
  );
  const zoomPercent = Math.round((fontSize / settings.defaultFontSize) * 100);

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
        initialScrollRatio={scrollRatiosRef.current[pane.id]}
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
        resolvedTheme={resolvedTheme}
        pdfFollowTheme={settings.pdfFollowTheme}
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
        onPdfOutline={handlePdfOutline}
        onPdfPageChange={handlePdfPageChange}
        onPdfPageHandled={handlePdfPageHandled}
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
      className={`window${focusMode ? " focus-mode" : ""}`}
      data-theme={resolvedTheme}
      data-eye-tint={settings.eyeTint}
      data-glass={settings.liquidGlass && !IS_WINDOWS ? "on" : "off"}
      style={windowVars}
    >
      <TitleBar
        // Windows：顶栏固定写软件名（文件夹名在侧栏顶部、文件名在栏头，各只出现一次，
        // 避免顶栏一会儿是软件名一会儿是文件夹名，看不出是什么）
        folderName={IS_WINDOWS ? "Markdown 阅读器" : titleFolderName}
        activeFile={IS_WINDOWS ? null : titleFileName}
        showMergeAll={isDetachedWindow}
        onToggleSidebar={() => setSidebarHidden((prev) => !prev)}
        onAddPaneClick={addEmptyPane}
        onMergeAllBack={() => void mergeAllBack()}
      />

      <div className="body">
        <Sidebar
          hidden={sidebarHidden}
          view={sidebarView}
          onChangeView={setSidebarView}
          outlinePanel={
            <OutlinePanel
              kind={activeOutlineKind}
              items={activeOutline}
              paneId={activePane?.doc ? activePane.id : null}
              activePdfPage={
                activePane?.id ? (pdfPages[activePane.id] ?? 1) : null
              }
              onJump={jumpToOutlineItem}
            />
          }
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
                {IS_WINDOWS
                  ? "从左侧文件列表点一个，或把文件从文件资源管理器拖进来"
                  : "从左侧文件列表点一个，或把文件从 Finder 拖进来"}
              </div>
              <button
                type="button"
                className="btn"
                onClick={() => void openFileDialog()}
              >
                {IS_WINDOWS ? "打开文件…" : "打开文件…（⌘O）"}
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

          {/* Windows 的排列按钮在底部状态栏里 */}
          {!IS_WINDOWS && (
            <LayoutFab
              layout={layout}
              onSelectLayout={(next) => setLayout(next)}
              onAddPaneClick={addEmptyPane}
            />
          )}

          {mergeHover.active && (
            <div className="merge-drop-ov">
              ↙ 松手把「{mergeHover.title || "该栏"}」合回这里
            </div>
          )}
        </main>
      </div>

      {IS_WINDOWS && (
        <StatusBar
          stats={statusStats}
          zoomPercent={zoomPercent}
          layout={layout}
          onSelectLayout={(next) => setLayout(next)}
          onAddPaneClick={addEmptyPane}
          onZoomReset={() => setFontSize(settings.defaultFontSize)}
          singlePane={isDetachedWindow}
        />
      )}

      <SettingsModal
        open={settingsOpen}
        initialSection={settingsSection}
        settings={settings}
        onUpdateSettings={updateSettings}
        onClose={() => setSettingsOpen(false)}
        onShowToast={showToast}
        appUpdate={appUpdate}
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

      {appUpdate.noticeVersion && (
        <div className="update-note" role="status">
          <span>有新版本 {appUpdate.noticeVersion}</span>
          <button
            type="button"
            className="primary"
            onClick={() => {
              setSettingsSection("about");
              setSettingsOpen(true);
              void appUpdate.install();
            }}
          >
            更新
          </button>
          <button type="button" onClick={appUpdate.dismissNotice}>
            以后再说
          </button>
        </div>
      )}

      <div className={`toast${toastMsg ? " show" : ""}`}>{toastMsg ?? ""}</div>
    </div>
  );
}

export default App;
