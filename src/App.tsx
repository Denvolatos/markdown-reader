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
import { PaneCard } from "./components/PaneCard";
import { QuickOpenModal } from "./components/QuickOpenModal";
import { SettingsModal } from "./components/SettingsModal";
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
  isExtEnabledBySettings,
  renderCodeToSafeHtml,
} from "./fs/fileTypes";
import { filterFolderTree, scanFolder } from "./fs/folderScanner";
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
import { basename, parentDirName } from "./markdown/pathUtils";
import {
  prepareMarkdownContext,
  renderMarkdownToSafeHtml,
} from "./markdown/renderMarkdown";
import { toggleTaskAtLine } from "./markdown/taskList";
import {
  resolveTheme,
  nativeDragPosToClient,
  resolveCurrentWebviewLabel,
  LINE_HEIGHT_CSS,
  BODY_FONT_CSS,
  CODE_FONT_CSS,
  isPaneDirty,
  nextPaneId,
  createInitialPane,
} from "./app/helpers";
import type { DetachedPaneInit, NativeDragPayload } from "./app/helpers";
import { runMenuAction } from "./app/menuActions";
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
