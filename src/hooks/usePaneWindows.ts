/**
 * 把一栏拆成独立窗口、把独立窗口合并回主窗口，以及主窗口接收合并过来的栏。
 */
import { invoke } from "@tauri-apps/api/core";
import type { Dispatch, MutableRefObject, SetStateAction } from "react";
import { useCallback } from "react";
import { nextPaneId, type DetachedPaneInit } from "../app/helpers";
import { detectFileType } from "../fs/fileTypes";
import { basename, parentDirName } from "../markdown/pathUtils";
import type { AppSettings, PaneMode, PaneState, RealDocument } from "../types";

export interface PaneWindowsDeps {
  currentWebviewLabel: string;
  isDetachedWindow: boolean;
  panesRef: MutableRefObject<PaneState[]>;
  sizesRef: MutableRefObject<number[]>;
  activeIdRef: MutableRefObject<string>;
  settingsRef: MutableRefObject<AppSettings>;
  scrollRatiosRef: MutableRefObject<Record<string, number>>;
  setPanes: Dispatch<SetStateAction<PaneState[]>>;
  setSizes: Dispatch<SetStateAction<number[]>>;
  setActiveId: Dispatch<SetStateAction<string>>;
  loadRealDocument: (filePath: string) => Promise<RealDocument>;
  guardPaneDirty: (paneId: string) => Promise<boolean>;
  guardAllDirty: () => Promise<boolean>;
  showToast: (msg: string) => void;
}

export function usePaneWindows({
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
}: PaneWindowsDeps) {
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

  return { detachPane, mergePaneBack, mergeAllBack, acceptMergedPanes };
}
