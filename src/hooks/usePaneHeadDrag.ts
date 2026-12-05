/**
 * 按住栏头拖动：在窗口内调换栏的顺序，拖出窗口拆成独立窗口，拖到另一个窗口上合并。
 */
import { invoke } from "@tauri-apps/api/core";
import type { Dispatch, MouseEvent as ReactMouseEvent, MutableRefObject, SetStateAction } from "react";
import { useCallback, useLayoutEffect } from "react";
import { extractPaneSnippet } from "../app/helpers";
import type { PaneState } from "../types";

/** 拖动栏头时浮在鼠标旁的预览卡片状态 */
export interface PaneDragState {
  fromId: string;
  label: string;
  modeBadge: string;
  snippet: string;
  x: number;
  y: number;
  targetId: string | null;
  detach: boolean;
  mergeTarget: string | null;
}

export interface PaneHeadDragDeps {
  currentWebviewLabel: string;
  isDetachedWindow: boolean;
  panesRef: MutableRefObject<PaneState[]>;
  sizesRef: MutableRefObject<number[]>;
  activeIdRef: MutableRefObject<string>;
  flipRectsRef: MutableRefObject<Record<string, DOMRect>>;
  reorderTick: number;
  setPanes: Dispatch<SetStateAction<PaneState[]>>;
  setSizes: Dispatch<SetStateAction<number[]>>;
  setActiveId: Dispatch<SetStateAction<string>>;
  setPaneDrag: Dispatch<SetStateAction<PaneDragState | null>>;
  setReorderTick: Dispatch<SetStateAction<number>>;
  detachPane: (paneId: string, screenX?: number, screenY?: number) => Promise<unknown>;
  mergePaneBack: (paneId: string, targetLabel?: string) => Promise<unknown>;
}

export function usePaneHeadDrag({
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
}: PaneHeadDragDeps) {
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
    (e: ReactMouseEvent<HTMLDivElement>, paneId: string) => {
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

  return { handlePaneHeadMouseDown };
}
