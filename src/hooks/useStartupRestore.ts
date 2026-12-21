/**
 * 启动时恢复：读入设置和最近文件；主窗口恢复上次的栏、布局和文件夹，
 * 拆出来的独立窗口则读取主窗口交给它的那一栏。
 */
import { invoke } from "@tauri-apps/api/core";
import type { Dispatch, MutableRefObject, SetStateAction } from "react";
import { useEffect } from "react";
import { nextPaneId, reservePaneId, type DetachedPaneInit } from "../app/helpers";
import { IS_WINDOWS } from "../app/platform";
import { MOCK_FILES } from "../data/mockData";
import { detectFileType } from "../fs/fileTypes";
import { scanFolder } from "../fs/folderScanner";
import { basename, isSameWindowsPath, parentDirName } from "../markdown/pathUtils";
import { loadPersistedState } from "../store/settingsStore";
import type {
  AppSettings,
  FolderIndex,
  LayoutMode,
  PaneMode,
  PaneState,
  RealDocument,
} from "../types";

export interface StartupRestoreDeps {
  isDetachedWindow: boolean;
  loadRealDocument: (filePath: string) => Promise<RealDocument>;
  openRealFileInPane: (filePath: string, options?: { targetPaneId?: string; openInNewPane?: boolean; insertAfterPaneId?: string; insertBeforePaneId?: string; heading?: string; pushHistory?: boolean }) => Promise<unknown>;
  panesRef: MutableRefObject<PaneState[]>;
  sizesRef: MutableRefObject<number[]>;
  activeIdRef: MutableRefObject<string>;
  scrollRatiosRef: MutableRefObject<Record<string, number>>;
  folderIndexRef: MutableRefObject<FolderIndex | null>;
  setSettings: Dispatch<SetStateAction<AppSettings>>;
  setSettingsLoaded: Dispatch<SetStateAction<boolean>>;
  setFontSize: Dispatch<SetStateAction<number>>;
  setRecentFiles: Dispatch<SetStateAction<string[]>>;
  setLayout: Dispatch<SetStateAction<LayoutMode>>;
  setSidebarHidden: Dispatch<SetStateAction<boolean>>;
  setPanes: Dispatch<SetStateAction<PaneState[]>>;
  setSizes: Dispatch<SetStateAction<number[]>>;
  setActiveId: Dispatch<SetStateAction<string>>;
  setOpenedFolder: Dispatch<SetStateAction<string | null>>;
  setFolderIndex: Dispatch<SetStateAction<FolderIndex | null>>;
  setWorkspaceLoaded: Dispatch<SetStateAction<boolean>>;
}

export function useStartupRestore({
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
}: StartupRestoreDeps): void {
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
          // 恢复的栏占着这些编号，之后新开的栏要从它们后面编，否则会撞号（两栏同时显示为当前栏）。
          // 以前撞号时存下的重复编号，这里换成新编号
          const usedIds = new Set<string>();
          for (const saved of workspace.panes) if (saved.id) reservePaneId(saved.id);
          const built = await Promise.all(
            workspace.panes.map(async (saved, idx) => {
              let id = saved.id || `pane-restored-${idx + 1}`;
              if (usedIds.has(id)) id = nextPaneId();
              usedIds.add(id);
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
          // Windows：更新重启时会带着上次双击的文件再启动一次；恢复的栏里已经有它，就切过去，不再开一栏
          const openedPane = IS_WINDOWS
            ? restoredPanes?.find((p) => p.doc && isSameWindowsPath(p.doc.path, target))
            : undefined;
          if (openedPane) {
            activeIdRef.current = openedPane.id;
            setActiveId(openedPane.id);
            setWorkspaceLoaded(true);
            return;
          }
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
}
