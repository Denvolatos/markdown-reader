import { kb } from "../app/helpers";
import { useEffect, useMemo, useRef, useState } from "react";
import { isSupportedSidebarExt } from "../fs/folderScanner";
import { AppSettings, FolderIndex, IndexedFile } from "../types";

interface QuickOpenModalProps {
  open: boolean;
  folderIndex: FolderIndex | null;
  settings: AppSettings;
  onSelectFile: (filePath: string, openInNewPane: boolean) => void;
  onClose: () => void;
}

export function QuickOpenModal({
  open,
  folderIndex,
  settings,
  onSelectFile,
  onClose,
}: QuickOpenModalProps) {
  const [query, setQuery] = useState("");
  const [selectedIdx, setSelectedIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setSelectedIdx(0);
    const id = window.setTimeout(() => inputRef.current?.focus(), 20);
    return () => window.clearTimeout(id);
  }, [open]);

  const candidates = useMemo<IndexedFile[]>(() => {
    if (!folderIndex) return [];
    const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const pool = folderIndex.allFiles.filter((f) => {
      if (settings.sidebarFilterSupported && !isSupportedSidebarExt(f.ext, settings)) {
        return false;
      }
      if (tokens.length === 0) return true;
      const hay = `${f.name} ${f.relPath}`.toLowerCase();
      return tokens.every((t) => hay.includes(t));
    });
    return pool.slice(0, 60);
  }, [folderIndex, query, settings]);

  useEffect(() => {
    setSelectedIdx((prev) =>
      candidates.length === 0 ? 0 : Math.min(prev, candidates.length - 1),
    );
  }, [candidates.length]);

  if (!open) return null;

  return (
    <div
      className="quick-open-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="quick-open" role="dialog" aria-label="快速跳转到文件">
        <input
          ref={inputRef}
          className="qo-input"
          type="text"
          value={query}
          placeholder={kb("输入文件名或子路径筛选…（Enter 当前栏 / ⌘Enter 新开一栏）")}
          onChange={(e) => {
            setQuery(e.target.value);
            setSelectedIdx(0);
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              onClose();
              return;
            }
            if (e.key === "ArrowDown") {
              e.preventDefault();
              if (candidates.length > 0) {
                setSelectedIdx((prev) => (prev + 1) % candidates.length);
              }
              return;
            }
            if (e.key === "ArrowUp") {
              e.preventDefault();
              if (candidates.length > 0) {
                setSelectedIdx(
                  (prev) => (prev - 1 + candidates.length) % candidates.length,
                );
              }
              return;
            }
            if (e.key === "Enter" && candidates[selectedIdx]) {
              e.preventDefault();
              const chosen = candidates[selectedIdx];
              onSelectFile(chosen.path, e.metaKey || e.ctrlKey);
              onClose();
            }
          }}
        />
        <div className="qo-list">
          {candidates.length === 0 ? (
            <div className="qo-empty">没有匹配的文件</div>
          ) : (
            candidates.map((file, idx) => (
              <div
                key={file.path}
                className={`qo-item${idx === selectedIdx ? " sel" : ""}`}
                onMouseEnter={() => setSelectedIdx(idx)}
                onClick={(e) => {
                  onSelectFile(file.path, e.metaKey || e.ctrlKey);
                  onClose();
                }}
              >
                <span className="qo-name">{file.name}</span>
                <span className="qo-rel">{file.relPath}</span>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
