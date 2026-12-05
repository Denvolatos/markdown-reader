/** 字数和阅读时间：中文按字、英文按词数，代码块和公式不算 */

export interface DocStats {
  /** 中文字（含日文假名、韩文）个数 */
  cjkChars: number;
  /** 英文等按空格分隔的词数 */
  words: number;
  /** 约多少分钟读完（至少 1） */
  minutes: number;
}

/** 中文每分钟约 400 字，英文每分钟约 200 词 */
const CJK_PER_MIN = 400;
const WORDS_PER_MIN = 200;

const CJK_RE = /[぀-ヿ㐀-䶿一-鿿豈-﫿가-힯]/g;

export function countText(text: string): Omit<DocStats, "minutes"> {
  const cjkChars = (text.match(CJK_RE) ?? []).length;
  const words = text
    .replace(CJK_RE, " ")
    // 中文标点、全角符号也当分隔符：「matrix，3」是两个词
    .replace(/[\u3000-\u303f\uff00-\uffef]/g, " ")
    .split(/\s+/)
    .filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
  return { cjkChars, words };
}

/** 从渲染好的 HTML 统计：去掉代码块、公式、按钮之类不算阅读内容的部分 */
export function docStatsFromHtml(html: string): DocStats {
  if (!html) return { cjkChars: 0, words: 0, minutes: 0 };
  const doc = new DOMParser().parseFromString(html, "text/html");
  doc
    .querySelectorAll(
      "pre, .code-block, .mermaid-block, .graph-callout, .katex, .katex-display, button, .frontmatter-bar",
    )
    .forEach((el) => el.remove());
  const { cjkChars, words } = countText(doc.body.textContent ?? "");
  const raw = cjkChars / CJK_PER_MIN + words / WORDS_PER_MIN;
  return { cjkChars, words, minutes: cjkChars + words === 0 ? 0 : Math.max(1, Math.round(raw)) };
}

/** 显示用：「1,234 字 · 约 4 分钟」；纯英文显示「1,234 词」 */
export function formatDocStats(s: DocStats): string {
  if (s.cjkChars + s.words === 0) return "";
  const n = (x: number) => x.toLocaleString("zh-CN");
  const parts: string[] = [];
  if (s.cjkChars > 0) parts.push(`${n(s.cjkChars)} 字`);
  if (s.words > 0) parts.push(s.cjkChars > 0 ? `${n(s.words)} 个英文词` : `${n(s.words)} 词`);
  return `${parts.join(" + ")} · 约 ${s.minutes} 分钟`;
}
