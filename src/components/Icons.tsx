/** Windows 版用的细线图标（Mac 版继续用原来的样子） */

const base = {
  className: "ico",
  viewBox: "0 0 16 16",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.2,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  "aria-hidden": true,
};

export function ChevronIcon({ open }: { open: boolean }) {
  return (
    <svg {...base} className="ico chev" style={{ transform: open ? "rotate(90deg)" : undefined }}>
      <path d="M6 4l4 4-4 4" />
    </svg>
  );
}

export function FolderIcon() {
  return (
    <svg {...base}>
      <path d="M1.8 4.2c0-.7.5-1.2 1.2-1.2h3l1.5 1.6H13c.7 0 1.2.5 1.2 1.2v6.4c0 .7-.5 1.2-1.2 1.2H3c-.7 0-1.2-.5-1.2-1.2z" />
    </svg>
  );
}

const IMAGE_EXTS = new Set(["png", "jpg", "jpeg", "gif", "webp", "bmp", "svg"]);

/** 按扩展名选图标：图片、PDF、其他文档 */
export function FileIcon({ ext }: { ext: string }) {
  const e = ext.toLowerCase();
  if (IMAGE_EXTS.has(e)) {
    return (
      <svg {...base}>
        <rect x="2" y="2.5" width="12" height="11" rx="1.5" />
        <circle cx="5.6" cy="6" r="1.1" />
        <path d="M2.5 12l3.8-3.6 2.6 2.4 1.8-1.6 2.8 2.6" />
      </svg>
    );
  }
  return (
    <svg {...base}>
      <path d="M4 1.8h5l3.2 3.2v8c0 .7-.5 1.2-1.2 1.2H4c-.7 0-1.2-.5-1.2-1.2V3c0-.7.5-1.2 1.2-1.2z" />
      <path d="M9 1.8V5h3.2" />
      {e === "pdf" ? (
        <path d="M5.2 11.2h5.6" />
      ) : (
        <>
          <path d="M5.2 8.2h5.6" />
          <path d="M5.2 10.6h4" />
        </>
      )}
    </svg>
  );
}

export function GearIcon() {
  return (
    <svg {...base}>
      <circle cx="8" cy="8" r="2.1" />
      <path d="M8 1.6v1.6M8 12.8v1.6M1.6 8h1.6M12.8 8h1.6M3.5 3.5l1.1 1.1M11.4 11.4l1.1 1.1M3.5 12.5l1.1-1.1M11.4 4.6l1.1-1.1" />
    </svg>
  );
}

export function LayoutIcon({ kind }: { kind: "row" | "col" | "grid" }) {
  return (
    <svg {...base}>
      <rect x="1.8" y="2.8" width="12.4" height="10.4" rx="1.5" />
      {kind !== "col" && <path d="M8 2.8v10.4" />}
      {kind !== "row" && <path d="M1.8 8h12.4" />}
    </svg>
  );
}

export function PlusIcon() {
  return (
    <svg {...base}>
      <path d="M8 3v10M3 8h10" />
    </svg>
  );
}
