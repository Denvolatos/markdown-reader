import { kb } from "../app/helpers";
import { LayoutMode } from "../types";
import { LayoutIcon, PlusIcon } from "./Icons";

interface StatusBarProps {
  /** 当前栏的字数和阅读时间；没有就留空 */
  stats: string;
  /** 文字缩放，100 = 设置里的默认字号 */
  zoomPercent: number;
  layout: LayoutMode;
  onSelectLayout: (layout: LayoutMode) => void;
  onAddPaneClick: () => void;
  onZoomReset: () => void;
  /** 拆出来的独立窗口只放一栏：不显示排列和新开一栏 */
  singlePane?: boolean;
}

const LAYOUTS: { kind: LayoutMode; label: string }[] = [
  { kind: "row", label: kb("左右并排（⌃⌘1）") },
  { kind: "col", label: kb("上下排列（⌃⌘2）") },
  { kind: "grid", label: kb("四宫格（⌃⌘3）") },
];

/** Windows 底部状态栏：左边字数，右边缩放和排列方式（代替 Mac 版右下角的悬浮按钮） */
export function StatusBar({
  stats,
  zoomPercent,
  layout,
  onSelectLayout,
  onAddPaneClick,
  onZoomReset,
  singlePane = false,
}: StatusBarProps) {
  return (
    <footer className="statusbar">
      <span className="sb-text" aria-label="字数和阅读时间">
        {stats}
      </span>
      <span className="grow" />
      <button
        type="button"
        className="sb-btn sb-zoom"
        onClick={onZoomReset}
        title={kb("文字缩放，点一下恢复默认大小（⌘0）")}
      >
        {zoomPercent}%
      </button>
      {!singlePane && (
        <>
          <span className="sb-sep" />
          {LAYOUTS.map(({ kind, label }) => (
            <button
              key={kind}
              type="button"
              className={`sb-btn${layout === kind ? " on" : ""}`}
              onClick={() => onSelectLayout(kind)}
              title={label}
              aria-label={label}
              aria-pressed={layout === kind}
            >
              <LayoutIcon kind={kind as "row" | "col" | "grid"} />
            </button>
          ))}
          <button
            type="button"
            className="sb-btn"
            onClick={onAddPaneClick}
            title={kb("新开一栏（⌘T）")}
            aria-label="新开一栏"
          >
            <PlusIcon />
          </button>
        </>
      )}
    </footer>
  );
}
