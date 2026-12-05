import { useEffect, useRef, useState } from "react";
import { OutlineItem, outlineBaseLevel } from "../markdown/outline";

interface OutlinePanelProps {
  /** 当前栏的标题；null 表示当前栏不是 Markdown 笔记 */
  items: OutlineItem[] | null;
  /** 当前栏的 id，用来找到它的滚动区域、高亮读到哪一节 */
  paneId: string | null;
  onJump: (id: string) => void;
}

/** 侧边栏「大纲」：列出当前笔记的标题，点击跳转，滚动时高亮当前所在的一节 */
export function OutlinePanel({ items, paneId, onJump }: OutlinePanelProps) {
  const [activeId, setActiveId] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);

  // 跟踪当前栏的滚动：最后一个已经滚过栏顶部（留 80px 余量）的标题就是「当前一节」
  useEffect(() => {
    setActiveId(null);
    if (!paneId || !items || items.length === 0) return;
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
  }, [paneId, items]);

  // 高亮的一节始终在大纲里可见
  useEffect(() => {
    if (!activeId) return;
    listRef.current
      ?.querySelector<HTMLElement>(`[data-outline-id="${CSS.escape(activeId)}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [activeId]);

  if (!items) {
    return <div className="tree-empty">当前这一栏不是 Markdown 笔记，没有大纲</div>;
  }
  if (items.length === 0) {
    return <div className="tree-empty">这篇笔记里没有标题</div>;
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
          onClick={() => onJump(it.id)}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") onJump(it.id);
          }}
        >
          {it.text}
        </div>
      ))}
    </div>
  );
}
