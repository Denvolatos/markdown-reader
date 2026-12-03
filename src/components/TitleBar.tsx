interface TitleBarProps {
  folderName: string;
  activeFile: string | null;
  showMergeAll?: boolean;
  onToggleSidebar: () => void;
  onAddPaneClick: () => void;
  onMergeAllBack?: () => void;
}

export function TitleBar({
  folderName,
  activeFile,
  showMergeAll,
  onToggleSidebar,
  onAddPaneClick,
  onMergeAllBack,
}: TitleBarProps) {
  return (
    <header className="titlebar" data-tauri-drag-region>
      <div className="traffic-lights-spacer" data-tauri-drag-region />
      <button
        type="button"
        className="ibtn"
        onClick={onToggleSidebar}
        title="显示/隐藏文件列表（⌥⌘S）"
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
        title="新开一栏（⌘T）"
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
    </header>
  );
}
