import { describe, expect, test } from "vitest";
import { frontmatterLineCount, lineEndOffset, toggleTaskAtLine } from "./taskList";

describe("toggleTaskAtLine", () => {
  const doc = ["# 清单", "", "- [ ] 第一项", "- [x] 第二项", "  * [ ] 缩进子项", "普通一行"].join("\n");

  test("勾上：只改方框里那个字符", () => {
    const r = toggleTaskAtLine(doc, 2, true);
    expect(r).toEqual({ ok: true, content: doc.replace("- [ ] 第一项", "- [x] 第一项") });
  });

  test("取消勾选", () => {
    const r = toggleTaskAtLine(doc, 3, false);
    expect(r.ok && r.content.split("\n")[3]).toBe("- [ ] 第二项");
  });

  test("缩进的子项也能改，缩进不变", () => {
    const r = toggleTaskAtLine(doc, 4, true);
    expect(r.ok && r.content.split("\n")[4]).toBe("  * [x] 缩进子项");
  });

  test("有序列表、引用里的任务项", () => {
    expect(toggleTaskAtLine("1. [ ] a", 0, true)).toEqual({ ok: true, content: "1. [x] a" });
    expect(toggleTaskAtLine("2) [X] a", 0, false)).toEqual({ ok: true, content: "2) [ ] a" });
    expect(toggleTaskAtLine("> - [ ] a", 0, true)).toEqual({ ok: true, content: "> - [x] a" });
  });

  test("保留 Windows 换行符 \\r\\n", () => {
    const crlf = "- [ ] a\r\n- [ ] b\r\n";
    const r = toggleTaskAtLine(crlf, 1, true);
    expect(r).toEqual({ ok: true, content: "- [ ] a\r\n- [x] b\r\n" });
  });

  test("状态对不上（文件被别处改过）就拒绝", () => {
    expect(toggleTaskAtLine(doc, 3, true)).toEqual({ ok: false, reason: "state-changed" });
  });

  test("不是任务行、行号越界都拒绝", () => {
    expect(toggleTaskAtLine(doc, 5, true)).toEqual({ ok: false, reason: "not-task" });
    expect(toggleTaskAtLine(doc, 0, true)).toEqual({ ok: false, reason: "not-task" });
    expect(toggleTaskAtLine(doc, 99, true)).toEqual({ ok: false, reason: "no-line" });
    expect(toggleTaskAtLine(doc, -1, true)).toEqual({ ok: false, reason: "no-line" });
  });
});

describe("frontmatterLineCount", () => {
  test("没有 frontmatter 是 0", () => {
    expect(frontmatterLineCount("# hi\n")).toBe(0);
  });
  test("三行 frontmatter 加两条分隔线", () => {
    expect(frontmatterLineCount("---\na: 1\nb: 2\n---\n# hi")).toBe(4);
  });
});

describe("lineEndOffset", () => {
  test("光标落在指定行末尾", () => {
    const t = "ab\n- 我的决定：\ncd";
    expect(t.slice(0, lineEndOffset(t, 1))).toBe("ab\n- 我的决定：");
    expect(lineEndOffset(t, 0)).toBe(2);
    expect(lineEndOffset(t, 99)).toBe(t.length);
  });
  test("\\r\\n 换行时停在 \\r 前面", () => {
    expect(lineEndOffset("ab\r\ncd", 0)).toBe(2);
  });
});
