/**
 * 拖放：把文件从 Finder 拖进窗口，或从侧边栏拖进某一栏。
 * 先按鼠标位置算出落点（某栏的哪一侧、还是替换这一栏），再打开文件。
 */
import type { Dispatch, DragEvent as ReactDragEvent, MutableRefObject, RefObject, SetStateAction } from "react";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { useCallback, useEffect, useRef } from "react";
import { nativeDragPosToClient, type NativeDragPayload } from "../app/helpers";
import { getExtension, isExtEnabledBySettings } from "../fs/fileTypes";
import { basename } from "../markdown/pathUtils";
import type { AppSettings, DropTarget, LayoutMode, PaneState } from "../types";

export interface FileDropDeps {
  panes: PaneState[];
  activeId: string;
  layout: LayoutMode;
  settings: AppSettings;
  workspaceRef: RefObject<HTMLElement | null>;
  sidebarDragRef: MutableRefObject<{ kind: "mock"; name: string } | { kind: "real"; path: string } | null>;
  mockDragEndTimerRef: MutableRefObject<number | null>;
  setDropTarget: Dispatch<SetStateAction<DropTarget | null>>;
  openRealFileInPane: (filePath: string, options?: { targetPaneId?: string; openInNewPane?: boolean; insertAfterPaneId?: string; insertBeforePaneId?: string; heading?: string; pushHistory?: boolean }) => Promise<unknown>;
  handleSelectMockFile: (name: string, openInNewPane: boolean, targetPaneId?: string) => Promise<unknown>;
  showToast: (msg: string) => void;
}

export function useFileDrop({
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
}: FileDropDeps) {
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
          // 一栏分三块：前 1/4 在左边（上面）新开一栏，后 1/4 在右边（下面）新开一栏，中间在这一栏打开。
          // 空栏整栏都算「在这一栏打开」
          const isEmptyPane = el.dataset.paneEmpty === "true";
          const frac =
            dir === "row"
              ? (clientX - rect.left) / Math.max(1, rect.width)
              : (clientY - rect.top) / Math.max(1, rect.height);
          const zone: DropTarget["zone"] = isEmptyPane
            ? "here"
            : frac < 0.25
              ? "before"
              : frac > 0.75
                ? "new"
                : "here";
          return {
            targetPaneId: el.dataset.paneId ?? null,
            zone,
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

      // 在左边（上面）新开：每个都插在目标栏前面，拖进来几个文件就按原顺序排在它左边
      if (target.zone === "before") {
        for (const p of validPaths) {
          await openRealFileInPane(p, {
            openInNewPane: true,
            insertBeforePaneId: target.targetPaneId,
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
          // 示例文件（原型用）不分左右，新开一律放右边
          const isNew =
            target?.zone === "new" ||
            target?.zone === "before" ||
            !target?.targetPaneId;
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
    (e: ReactDragEvent<HTMLElement>, _paneId: string) => {
      if (!sidebarDragRef.current) return;
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = "copy";
      setDropTarget(resolveDropTarget(e.clientX, e.clientY, layout));
    },
    [layout, resolveDropTarget],
  );

  const handleInternalDragLeave = useCallback(
    (e: ReactDragEvent<HTMLElement>) => {
      if (!sidebarDragRef.current) return;
      if (!e.currentTarget.contains(e.relatedTarget as Node)) {
        setDropTarget(null);
      }
    },
    [],
  );

  const handleInternalDrop = useCallback(
    (e: ReactDragEvent<HTMLElement>, paneId: string) => {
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
        const isNew = target?.zone === "new" || target?.zone === "before";
        handleSelectMockFile(dragged.name, isNew, paneId);
      }
    },
    [applyDroppedPaths, handleSelectMockFile, layout, resolveDropTarget],
  );

  return {
    applyDroppedPaths,
    handleNativeDropEvent,
    handleInternalDragOver,
    handleInternalDragLeave,
    handleInternalDrop,
  };
}
