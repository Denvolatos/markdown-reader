import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { IS_WINDOWS, kb } from "../app/helpers";

interface TitleBarProps {
  folderName: string;
  activeFile: string | null;
  showMergeAll?: boolean;
  onToggleSidebar: () => void;
  onAddPaneClick: () => void;
  onMergeAllBack?: () => void;
}

/** Windows：系统标题栏去掉了，最小化 / 最大化 / 关闭由我们自己画 */
function WindowControls() {
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    const win = getCurrentWindow();
    let unlisten: (() => void) | undefined;
    let alive = true;
    const sync = () => {
      win.isMaximized().then((m) => alive && setMaximized(m)).catch(() => {});
    };
    sync();
    win
      .onResized(sync)
      .then((fn) => {
        if (alive) unlisten = fn;
        else fn();
      })
      .catch(() => {});
    return () => {
      alive = false;
      unlisten?.();
    };
  }, []);

  const win = () => getCurrentWindow();
  return (
    <div className="win-controls">
      <button
        type="button"
        className="win-btn"
        onClick={() => void win().minimize()}
        title="最小化"
        aria-label="最小化"
      >
        <svg viewBox="0 0 10 10">
          <line x1="0" y1="5.5" x2="10" y2="5.5" />
        </svg>
      </button>
      <button
        type="button"
        className="win-btn"
        onClick={() => void win().toggleMaximize()}
        title={maximized ? "向下还原" : "最大化"}
        aria-label={maximized ? "向下还原" : "最大化"}
      >
        {maximized ? (
          <svg viewBox="0 0 10 10">
            <rect x="0.5" y="2.5" width="7" height="7" rx="1" />
            <path d="M2.5 2.5V1.5a1 1 0 0 1 1-1h5a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1h-1" />
          </svg>
        ) : (
          <svg viewBox="0 0 10 10">
            <rect x="0.5" y="0.5" width="9" height="9" rx="1" />
          </svg>
        )}
      </button>
      <button
        type="button"
        className="win-btn win-close"
        onClick={() => void win().close()}
        title="关闭"
        aria-label="关闭"
      >
        <svg viewBox="0 0 10 10">
          <line x1="0.5" y1="0.5" x2="9.5" y2="9.5" />
          <line x1="9.5" y1="0.5" x2="0.5" y2="9.5" />
        </svg>
      </button>
    </div>
  );
}

export function TitleBar({
  folderName,
  activeFile,
  showMergeAll,
  onToggleSidebar,
  onAddPaneClick,
  onMergeAllBack,
}: TitleBarProps) {
  const openMenu = (e: React.MouseEvent<HTMLButtonElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    void invoke("popup_menu", { x: r.left, y: r.bottom + 2 }).catch((err) =>
      console.error("弹出菜单失败", err),
    );
  };

  return (
    <header className="titlebar" data-tauri-drag-region>
      <div className="traffic-lights-spacer" data-tauri-drag-region />
      {IS_WINDOWS && (
        <button
          type="button"
          className="ibtn menu-btn"
          onClick={openMenu}
          title="菜单"
          aria-label="菜单"
        >
          <svg
            viewBox="0 0 20 20"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
          >
            <line x1="4" y1="6" x2="16" y2="6" />
            <line x1="4" y1="10" x2="16" y2="10" />
            <line x1="4" y1="14" x2="16" y2="14" />
          </svg>
        </button>
      )}
      <button
        type="button"
        className="ibtn"
        onClick={onToggleSidebar}
        title={kb("显示/隐藏文件列表（⌥⌘S）")}
        aria-label="显示或隐藏文件列表"
      >
        <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6">
          <rect x="2.5" y="3.5" width="15" height="13" rx="3" />
          <line x1="7.5" y1="3.5" x2="7.5" y2="16.5" />
        </svg>
      </button>
      <span className="crumb">
        {folderName}
        {activeFile ? (
          <>
            {" / "}
            <b>{activeFile}</b>
          </>
        ) : null}
      </span>
      <div className="grow" data-tauri-drag-region />
      {showMergeAll && onMergeAllBack && (
        <button
          type="button"
          className="merge-back-pill"
          onClick={onMergeAllBack}
          title="把当前窗口全部合回主窗口"
          aria-label="合回主窗口"
        >
          ↙ 合回主窗口
        </button>
      )}
      <button
        type="button"
        className="ibtn"
        onClick={onAddPaneClick}
        title={kb("新开一栏（⌘T）")}
        aria-label="新开一栏"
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
      {IS_WINDOWS && <WindowControls />}
    </header>
  );
}
