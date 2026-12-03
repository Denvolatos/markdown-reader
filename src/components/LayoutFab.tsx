import { useEffect, useRef, useState } from "react";
import { LayoutMode } from "../types";

interface LayoutFabProps {
  layout: LayoutMode;
  onSelectLayout: (layout: LayoutMode) => void;
  onAddPaneClick: () => void;
}

export function LayoutFab({
  layout,
  onSelectLayout,
  onAddPaneClick,
}: LayoutFabProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handlePointerDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", handlePointerDown);
    return () => document.removeEventListener("mousedown", handlePointerDown);
  }, []);

  return (
    <div ref={rootRef} className={`layout-fab${open ? " open" : ""}`}>
      <div className="fab-pop">
        <button
          type="button"
          className={`lay${layout === "row" ? " on" : ""}`}
          title="左右并排"
          aria-label="左右并排"
          onClick={() => onSelectLayout("row")}
        >
          <svg viewBox="0 0 22 18" fill="none" stroke="currentColor" strokeWidth="1.6">
            <rect x="1.5" y="1.5" width="19" height="15" rx="3" />
            <line x1="11" y1="1.5" x2="11" y2="16.5" />
          </svg>
        </button>
        <button
          type="button"
          className={`lay${layout === "col" ? " on" : ""}`}
          title="上下排列"
          aria-label="上下排列"
          onClick={() => onSelectLayout("col")}
        >
          <svg viewBox="0 0 22 18" fill="none" stroke="currentColor" strokeWidth="1.6">
            <rect x="1.5" y="1.5" width="19" height="15" rx="3" />
            <line x1="1.5" y1="9" x2="20.5" y2="9" />
          </svg>
        </button>
        <button
          type="button"
          className={`lay${layout === "grid" ? " on" : ""}`}
          title="四宫格"
          aria-label="四宫格"
          onClick={() => onSelectLayout("grid")}
        >
          <svg viewBox="0 0 22 18" fill="none" stroke="currentColor" strokeWidth="1.6">
            <rect x="1.5" y="1.5" width="19" height="15" rx="3" />
            <line x1="11" y1="1.5" x2="11" y2="16.5" />
            <line x1="1.5" y1="9" x2="20.5" y2="9" />
          </svg>
        </button>
        <span className="fab-new">
          <button
            type="button"
            className="lay"
            title="新开一栏"
            aria-label="新开一栏"
            onClick={onAddPaneClick}
          >
            <svg
              viewBox="0 0 20 20"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.7"
              strokeLinecap="round"
            >
              <line x1="10" y1="4" x2="10" y2="16" />
              <line x1="4" y1="10" x2="16" y2="10" />
            </svg>
          </button>
        </span>
      </div>

      <button
        type="button"
        className="fab-btn"
        title="排列"
        aria-label="排列"
        onClick={() => setOpen((prev) => !prev)}
      >
        <svg viewBox="0 0 22 18" fill="none" stroke="currentColor" strokeWidth="1.6">
          <rect x="1.5" y="1.5" width="19" height="15" rx="3" />
          <line x1="11" y1="1.5" x2="11" y2="16.5" />
          <line x1="1.5" y1="9" x2="20.5" y2="9" />
        </svg>
      </button>
    </div>
  );
}
