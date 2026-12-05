/** 文档大纲：从渲染好的 HTML 里取出所有标题（带锚点 id），给侧边栏的「大纲」用 */

export interface OutlineItem {
  /** 1–6，对应 h1–h6 或 PDF 目录层级 */
  level: number;
  text: string;
  /** 标题的锚点 id（渲染时生成，重名会带 -1、-2 后缀）或 PDF 目录项 id */
  id: string;
  /** PDF 书签对应的页码（1 开始；Markdown 大纲无此字段） */
  page?: number;
}

export function extractOutline(html: string): OutlineItem[] {
  if (!html) return [];
  const doc = new DOMParser().parseFromString(html, "text/html");
  const items: OutlineItem[] = [];
  doc.querySelectorAll<HTMLElement>("h1, h2, h3, h4, h5, h6").forEach((h) => {
    if (!h.id) return;
    const text = headingText(h);
    if (!text) return;
    items.push({ level: Number(h.tagName.slice(1)), text, id: h.id });
  });
  return items;
}

/** 大纲缩进：以文中出现的最高一级标题为第 0 层，避免整篇从 h2 开始时全体多缩一格 */
export function outlineBaseLevel(items: OutlineItem[]): number {
  return items.reduce((min, it) => Math.min(min, it.level), 6);
}

/** 标题的文字，不含末尾的「#」拷贝链接按钮 */
export function headingText(h: Element): string {
  const clone = h.cloneNode(true) as Element;
  clone.querySelectorAll(".heading-link").forEach((b) => b.remove());
  return (clone.textContent ?? "").replace(/\s+/g, " ").trim();
}

/** 拷贝到剪贴板的链接：[[文件名#标题]]（文件名不带 .md），阅读器和 Obsidian 都能跳转 */
export function headingLinkText(fileName: string, heading: string): string {
  const stem = fileName.replace(/\.(md|markdown)$/i, "");
  return `[[${stem}#${heading}]]`;
}

