import { useEffect, useRef } from "react";

export type UnsavedChoice = "save" | "discard" | "cancel";

interface UnsavedModalProps {
  open: boolean;
  title: string;
  message: string;
  onChoice: (choice: UnsavedChoice) => void;
}

export function UnsavedModal({
  open,
  title,
  message,
  onChoice,
}: UnsavedModalProps) {
  const saveBtnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const focusTimer = window.setTimeout(() => {
      saveBtnRef.current?.focus();
    }, 20);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onChoice("cancel");
      } else if (e.key === "Enter") {
        const activeTag = document.activeElement?.tagName;
        if (activeTag !== "BUTTON") {
          e.preventDefault();
          e.stopPropagation();
          onChoice("save");
        }
      }
    };

    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [open, onChoice]);

  if (!open) return null;

  return (
    <div
      className="unsaved-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) {
          onChoice("cancel");
        }
      }}
    >
      <div
        className="unsaved-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="unsaved-dialog-title"
      >
        <div className="ud-title" id="unsaved-dialog-title">
          {title}
        </div>
        <div className="ud-msg">{message}</div>
        <div className="ud-actions">
          <button
            type="button"
            className="btn"
            data-unsaved-btn="cancel"
            onClick={() => onChoice("cancel")}
          >
            取消
          </button>
          <button
            type="button"
            className="btn danger"
            data-unsaved-btn="discard"
            onClick={() => onChoice("discard")}
          >
            不保存
          </button>
          <button
            ref={saveBtnRef}
            type="button"
            className="btn primary"
            data-unsaved-btn="save"
            onClick={() => onChoice("save")}
          >
            保存
          </button>
        </div>
      </div>
    </div>
  );
}
