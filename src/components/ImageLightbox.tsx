import { useEffect } from "react";
import { createPortal } from "react-dom";

interface ImageLightboxProps {
  src: string;
  alt: string;
  onClose: () => void;
}

/** 点笔记里的图片放大看：铺满窗口，点任意处或按 Esc 关闭 */
export function ImageLightbox({ src, alt, onClose }: ImageLightboxProps) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  // 直接挂到 body 上：栏的外层有动画用的 transform，挂在栏里会被裁成栏那么大
  return createPortal(
    <div
      className="lightbox"
      role="dialog"
      aria-label={alt ? `放大查看：${alt}` : "放大查看图片"}
      onClick={onClose}
    >
      <img src={src} alt={alt} draggable={false} />
      {alt && <div className="lightbox-cap">{alt}</div>}
    </div>,
    document.body,
  );
}
