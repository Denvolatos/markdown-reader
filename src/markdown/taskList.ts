/**
 * 任务清单（- [ ] / - [x]）的勾选写回。
 *
 * 只改源文件里那一行方框中的一个字符，其余字节（缩进、换行符、其他行）一律不动。
 */

/** 一行任务项：可选的引用前缀 `>`、缩进、列表符号（- * + 或 1. 1)），然后是 [ ] / [x] */
const TASK_LINE = /^((?:[ \t]*>)*[ \t]*(?:[-*+]|\d+[.)])[ \t]+\[)( |x|X)(\])/;

export type ToggleTaskResult =
  | { ok: true; content: string }
  | { ok: false; reason: "no-line" | "not-task" | "state-changed" };

/**
 * 把第 `line` 行（从 0 开始，按整个文件算）的方框切换成 `nextChecked`。
 * `nextChecked` 必须和当前状态相反，否则说明文件已经被别处改过，返回 state-changed。
 */
export function toggleTaskAtLine(
  content: string,
  line: number,
  nextChecked: boolean,
): ToggleTaskResult {
  const lines = content.split("\n");
  if (!Number.isInteger(line) || line < 0 || line >= lines.length) {
    return { ok: false, reason: "no-line" };
  }
  const m = lines[line].match(TASK_LINE);
  if (!m) return { ok: false, reason: "not-task" };
  const isChecked = m[2] !== " ";
  if (isChecked === nextChecked) return { ok: false, reason: "state-changed" };
  lines[line] =
    m[1] + (nextChecked ? "x" : " ") + lines[line].slice(m[1].length + 1);
  return { ok: true, content: lines.join("\n") };
}

/** frontmatter 占了多少行：渲染时正文从这一行开始，任务行号要加上它 */
export function frontmatterLineCount(markdown: string): number {
  const match = markdown.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  if (!match) return 0;
  return match[0].split("\n").length - (match[0].endsWith("\n") ? 1 : 0);
}

/** 第 `line` 行（从 0 开始）行尾在整段文本里的字符位置；行号越界时取最后一行 */
export function lineEndOffset(content: string, line: number): number {
  const lines = content.split("\n");
  const target = Math.min(Math.max(line, 0), lines.length - 1);
  let offset = 0;
  for (let i = 0; i < target; i++) offset += lines[i].length + 1;
  return offset + lines[target].replace(/\r$/, "").length;
}
