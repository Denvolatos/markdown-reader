/**
 * 拖动栏与栏之间的分隔条：左右 / 上下布局的主分隔条，以及四宫格里的行、列分隔条。
 */
import type { Dispatch, MouseEvent as ReactMouseEvent, RefObject, SetStateAction } from "react";
import { useCallback } from "react";
import type { LayoutMode, PaneState } from "../types";

export interface GutterDragDeps {
  splitContainerRef: RefObject<HTMLDivElement | null>;
  layout: LayoutMode;
  panes: PaneState[];
  sizes: number[];
  setSizes: Dispatch<SetStateAction<number[]>>;
  setDraggingGutterIdx: Dispatch<SetStateAction<number | null>>;
  gridRowSizes: number[];
  setGridRowSizes: Dispatch<SetStateAction<number[]>>;
  gridColSizes: Record<number, [number, number]>;
  setGridColSizes: Dispatch<SetStateAction<Record<number, [number, number]>>>;
}

export function useGutterDrag({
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
}: GutterDragDeps) {
  const handleGutterMouseDown = useCallback(
    (e: ReactMouseEvent<HTMLDivElement>, gutterIndex: number) => {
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
    (e: ReactMouseEvent<HTMLDivElement>, rowIndex: number, rowCount: number) => {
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
    (e: ReactMouseEvent<HTMLDivElement>, rowIndex: number) => {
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

  return {
    handleGutterMouseDown,
    handleGridRowGutterMouseDown,
    handleGridColGutterMouseDown,
  };
}
