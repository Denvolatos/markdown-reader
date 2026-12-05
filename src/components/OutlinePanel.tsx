import { useEffect, useRef, useState } from "react";
import { OutlineItem, outlineBaseLevel } from "../markdown/outline";

interface OutlinePanelProps {
  /** 当前栏大纲类型："none" 表示当前栏既不是笔记也不是 PDF */
  kind: "md" | "pdf" | "none";
  /** 当前栏的标题或 PDF 目录 */
  items: OutlineItem[] | null;
  /** 当前栏的 id，用来找到它的滚动区域、高亮读到哪一节 */
  paneId: string | null;
  /** 当前栏为 PDF 时正在读的页码（1 开始） */
  activePdfPage?: number | null;
  onJump: (item: OutlineItem) => void;
}

/** 侧边栏「大纲」：列出当前 Markdown 标题或 PDF 目录，点击跳转，滚动时高亮当前一节 */
export function OutlinePanel({
  kind,
  items,
  paneId,
  activePdfPage,
  onJump,
}: OutlinePanelProps) {
  const [activeId, setActiveId] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);

  // Markdown：跟踪正文滚动；PDF：按当前页匹配最后一条页码 <= 当前页的目录项
  useEffect(() => {
    if (kind === "pdf") {
      if (!items || items.length === 0) {
        setActiveId(null);
        return;
      }
      const curPage = activePdfPage ?? 1;
      let current: string | null = items[0]?.id ?? null;
      for (const it of items) {
        if (it.page != null && it.page <= curPage) {
          current = it.id;
        }
      }
      setActiveId(current);
      return;
    }

    setActiveId(null);
    if (kind !== "md" || !paneId || !items || items.length === 0) return;
    const body = document.querySelector<HTMLElement>(
      `[data-pane-id="${CSS.escape(paneId)}"] .pane-body`,
    );
    if (!body) return;
    let raf = 0;
    const update = () => {
      raf = 0;
      const top = body.getBoundingClientRect().top + 80;
      let current: string | null = items[0]?.id ?? null;
      for (const it of items) {
        const el = body.querySelector<HTMLElement>(`#${CSS.escape(it.id)}`);
        if (!el) continue;
        if (el.getBoundingClientRect().top <= top) current = it.id;
        else break;
      }
      setActiveId(current);
    };
    const onScroll = () => {
      if (!raf) raf = window.requestAnimationFrame(update);
    };
    update();
    body.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      body.removeEventListener("scroll", onScroll);
      if (raf) window.cancelAnimationFrame(raf);
    };
  }, [kind, paneId, items, activePdfPage]);

  // 高亮的一节始终在大纲里可见
  useEffect(() => {
    if (!activeId) return;
    listRef.current
      ?.querySelector<HTMLElement>(`[data-outline-id="${CSS.escape(activeId)}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [activeId]);

  if (kind === "none" || !items) {
    return <div className="tree-empty">这一栏没有大纲</div>;
  }
  if (items.length === 0) {
    return (
      <div className="tree-empty">
        {kind === "pdf" ? "这份 PDF 没有自带目录" : "这篇笔记里没有标题"}
      </div>
    );
  }

  const base = outlineBaseLevel(items);
  return (
    <div className="outline" ref={listRef}>
      {items.map((it) => (
        <div
          key={it.id}
          data-outline-id={it.id}
          className={`outline-item lv${it.level}${it.id === activeId ? " on" : ""}`}
          style={{ paddingLeft: 10 + (it.level - base) * 14 }}
          title={it.text}
          role="button"
          tabIndex={0}
          onClick={() => onJump(it)}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") onJump(it);
          }}
        >
          <span className="outline-label">{it.text}</span>
          {it.page != null && <span className="outline-page">{it.page}</span>}
        </div>
      ))}
    </div>
  );
}
