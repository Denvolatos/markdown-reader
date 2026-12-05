// @vitest-environment jsdom
import { describe, expect, test } from "vitest";
import { renderMarkdownToSafeHtml, type PreparedMarkdownContext } from "./renderMarkdown";
import { toggleTaskAtLine } from "./taskList";

const ctx = (over: Partial<PreparedMarkdownContext> = {}): PreparedMarkdownContext => ({
  baseDir: "/notes",
  existingWikiMap: {},
  embeddedImageMap: {},
  ...over,
});
const toSrc = (p: string) => `asset://localhost${p}`;
const render = (md: string, c = ctx()) => renderMarkdownToSafeHtml(md, c, toSrc).html;
const dom = (html: string) => {
  const el = document.createElement("div");
  el.innerHTML = html;
  return el;
};

describe("基本渲染", () => {
  test("标题带锚点 id，重名自动加序号", () => {
    const el = dom(render("# 第一章\n\n## 第一章"));
    expect([...el.querySelectorAll("h1,h2")].map((h) => h.id)).toEqual(["第一章", "第一章-1"]);
  });

  test("代码块有语言标签和拷贝按钮", () => {
    const el = dom(render("```python\nprint(1)\n```"));
    expect(el.querySelector(".code-lang")?.textContent).toBe("python");
    expect(el.querySelector("[data-copy-code]")).not.toBeNull();
  });

  test("相对路径图片换成本地地址", () => {
    const el = dom(render("![图](img/a.png)"));
    expect(el.querySelector("img")?.getAttribute("src")).toBe("asset://localhost/notes/img/a.png");
  });

  test("脚本和事件属性被过滤掉", () => {
    const html = render('<script>alert(1)</script><img src="x.png" onerror="alert(1)">');
    expect(html).not.toContain("<script");
    expect(html).not.toContain("onerror");
  });

  test("frontmatter 变成属性，不出现在正文", () => {
    const r = renderMarkdownToSafeHtml("---\ntags: 工具\n---\n正文", ctx(), toSrc);
    expect(r.properties).toEqual([{ key: "tags", value: "工具" }]);
    expect(r.html).not.toContain("tags");
  });
});

describe("公式", () => {
  test("行内和块级公式交给 KaTeX", () => {
    const el = dom(render("行内 $a^2$\n\n$$\\frac{1}{s}$$"));
    expect(el.querySelectorAll(".katex").length).toBeGreaterThanOrEqual(2);
  });
});

describe("Obsidian 写法", () => {
  test("双链：存在的和不存在的分开标记", () => {
    const el = dom(
      render("[[笔记A]] 和 [[缺失]]", ctx({ existingWikiMap: { 笔记A: "/notes/笔记A.md" } })),
    );
    const links = [...el.querySelectorAll("a.wiki")];
    expect(links).toHaveLength(2);
    expect(links[0].getAttribute("data-wiki-target")).toBe("/notes/笔记A.md");
    expect(links[1].classList.contains("missing")).toBe(true);
    expect(links[1].hasAttribute("data-wiki-target")).toBe(false);
  });

  test("图片嵌入 ![[x.png]]", () => {
    const el = dom(render("![[x.png]]", ctx({ embeddedImageMap: { "x.png": "/notes/x.png" } })));
    expect(el.querySelector("img")?.getAttribute("src")).toBe("asset://localhost/notes/x.png");
  });

  test("提示框 > [!tip]", () => {
    const el = dom(render("> [!tip] 小贴士\n> 内容"));
    expect(el.innerHTML).toMatch(/callout/);
    expect(el.textContent).toContain("小贴士");
  });
});

describe("任务清单", () => {
  const md = "---\ntitle: t\n---\n# 清单\n\n- [ ] 一\n- [x] 二\n  - [ ] 子项\n\n```\n- [ ] 代码里的不算\n```\n";

  test("方框可点，带整个文件里的行号（算上 frontmatter）", () => {
    const boxes = [...dom(render(md)).querySelectorAll<HTMLInputElement>("input.task-checkbox")];
    expect(boxes).toHaveLength(3);
    expect(boxes.map((b) => b.getAttribute("data-task-line"))).toEqual(["5", "6", "7"]);
    expect(boxes.map((b) => b.hasAttribute("checked"))).toEqual([false, true, false]);
    expect(boxes.every((b) => !b.hasAttribute("disabled"))).toBe(true);
  });

  test("按渲染出的行号写回，改的正是那一行", () => {
    const box = dom(render(md)).querySelectorAll("input.task-checkbox")[2];
    const r = toggleTaskAtLine(md, Number(box.getAttribute("data-task-line")), true);
    expect(r.ok && r.content).toBe(md.replace("  - [ ] 子项", "  - [x] 子项"));
  });
});

describe("源文件行号", () => {
  test("段落、标题、列表项、代码块都带行号（算上 frontmatter）", () => {
    const md = "---\na: 1\n---\n# 标题\n\n段落\n\n- 我的决定：\n\n```\ncode\n```\n";
    const el = dom(render(md));
    expect(el.querySelector("h1")?.getAttribute("data-source-line")).toBe("3");
    expect(el.querySelector("p")?.getAttribute("data-source-line")).toBe("5");
    expect(el.querySelector("li")?.getAttribute("data-source-line")).toBe("7");
    expect(el.querySelector(".code-block")?.getAttribute("data-source-line")).toBe("9");
    expect(md.split("\n")[7]).toBe("- 我的决定：");
  });
});

describe("文档大纲", () => {
  test("按顺序取出标题、层级和锚点，重名带后缀，代码块里的 # 不算", async () => {
    const { extractOutline, outlineBaseLevel } = await import("./outline");
    const html = render("## 第一章\n\n正文\n\n### 小节\n\n```\n# 不是标题\n```\n\n## 第一章\n");
    const items = extractOutline(html);
    expect(items).toEqual([
      { level: 2, text: "第一章", id: "第一章" },
      { level: 3, text: "小节", id: "小节" },
      { level: 2, text: "第一章", id: "第一章-1" },
    ]);
    expect(outlineBaseLevel(items)).toBe(2);
  });

  test("没有标题时是空的", async () => {
    const { extractOutline } = await import("./outline");
    expect(extractOutline(render("只有一段文字"))).toEqual([]);
    expect(extractOutline("")).toEqual([]);
  });
});
