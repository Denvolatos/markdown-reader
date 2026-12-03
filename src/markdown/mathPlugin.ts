import type MarkdownIt from "markdown-it";

type MdInstance = ReturnType<typeof MarkdownIt>;
type StateInline = Parameters<Parameters<MdInstance["inline"]["ruler"]["before"]>[2]>[0];
type StateBlock = Parameters<Parameters<MdInstance["block"]["ruler"]["before"]>[2]>[0];
import katex from "katex";

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderKatexSafe(tex: string, displayMode: boolean): string {
  try {
    return katex.renderToString(tex, {
      displayMode,
      throwOnError: false,
      errorColor: "#d33",
      strict: false,
    });
  } catch {
    const escaped = escapeHtml(tex);
    return displayMode
      ? `<div class="math-error">$$${escaped}$$</div>`
      : `<span class="math-error">$${escaped}$</span>`;
  }
}

function isEscaped(src: string, pos: number): boolean {
  let backslashes = 0;
  for (let i = pos - 1; i >= 0 && src[i] === "\\"; i--) {
    backslashes++;
  }
  return backslashes % 2 === 1;
}

function mathInlineRule(state: StateInline, silent: boolean): boolean {
  const start = state.pos;
  const src = state.src;

  if (src[start] !== "$") return false;
  if (isEscaped(src, start)) return false;

  // 支持行内 $$...$$
  if (src[start + 1] === "$") {
    const closeIdx = src.indexOf("$$", start + 2);
    if (closeIdx < 0) return false;
    const content = src.slice(start + 2, closeIdx).trim();
    if (!content) return false;
    if (!silent) {
      const token = state.push("math_inline_display", "math", 0);
      token.markup = "$$";
      token.content = content;
    }
    state.pos = closeIdx + 2;
    return true;
  }

  const afterOpen = src[start + 1];
  if (!afterOpen || /\s/.test(afterOpen)) return false;

  let pos = start + 1;
  while (pos < state.posMax) {
    const ch = src[pos];
    if (ch === "\n") return false;
    if (ch === "$" && !isEscaped(src, pos)) {
      if (src[pos + 1] === "$") {
        pos += 2;
        continue;
      }
      const beforeClose = src[pos - 1];
      const afterClose = src[pos + 1];
      const validClose =
        beforeClose &&
        !/\s/.test(beforeClose) &&
        (!afterClose || !/[0-9]/.test(afterClose));
      if (validClose && pos > start + 1) {
        if (!silent) {
          const token = state.push("math_inline", "math", 0);
          token.markup = "$";
          token.content = src.slice(start + 1, pos);
        }
        state.pos = pos + 1;
        return true;
      }
    }
    pos++;
  }

  return false;
}

function mathBlockRule(
  state: StateBlock,
  startLine: number,
  endLine: number,
  silent: boolean,
): boolean {
  let pos = state.bMarks[startLine] + state.tShift[startLine];
  let max = state.eMarks[startLine];

  if (pos + 2 > max) return false;
  if (state.src.slice(pos, pos + 2) !== "$$") return false;

  pos += 2;
  let firstLine = state.src.slice(pos, max);

  // 单行 $$ ... $$
  const trimmedFirst = firstLine.trim();
  if (trimmedFirst.endsWith("$$") && trimmedFirst.length > 2) {
    if (silent) return true;
    const content = trimmedFirst.slice(0, -2).trim();
    const token = state.push("math_block", "math", 0);
    token.block = true;
    token.content = content;
    token.map = [startLine, startLine + 1];
    token.markup = "$$";
    state.line = startLine + 1;
    return true;
  }

  // 多行块公式
  if (firstLine.trim() !== "") return false;
  if (silent) return true;

  let nextLine = startLine;
  let found = false;
  let lastLineContent = "";

  while (nextLine + 1 < endLine) {
    nextLine++;
    pos = state.bMarks[nextLine] + state.tShift[nextLine];
    max = state.eMarks[nextLine];
    if (pos < max && state.sCount[nextLine] < state.blkIndent) break;

    const lineText = state.src.slice(pos, max);
    if (lineText.trim() === "$$") {
      found = true;
      break;
    }
    if (lineText.trim().endsWith("$$")) {
      lastLineContent = lineText.trim().slice(0, -2);
      found = true;
      break;
    }
  }

  if (!found) return false;

  const lines: string[] = [];
  for (let i = startLine + 1; i < nextLine; i++) {
    const lPos = state.bMarks[i] + state.tShift[i];
    const lMax = state.eMarks[i];
    lines.push(state.src.slice(lPos, lMax));
  }
  if (lastLineContent) lines.push(lastLineContent);

  const token = state.push("math_block", "math", 0);
  token.block = true;
  token.content = lines.join("\n").trim();
  token.map = [startLine, nextLine + 1];
  token.markup = "$$";
  state.line = nextLine + 1;
  return true;
}

export function mathPlugin(md: MdInstance): void {
  md.block.ruler.before("fence", "math_block", mathBlockRule, {
    alt: ["paragraph", "reference", "blockquote", "list"],
  });
  md.inline.ruler.before("escape", "math_inline", mathInlineRule);

  md.renderer.rules.math_inline = (tokens, idx) =>
    renderKatexSafe(tokens[idx].content, false);

  md.renderer.rules.math_inline_display = (tokens, idx) =>
    `<div class="katex-block">${renderKatexSafe(tokens[idx].content, true)}</div>`;

  md.renderer.rules.math_block = (tokens, idx) =>
    `<div class="katex-block">${renderKatexSafe(tokens[idx].content, true)}</div>\n`;
}
