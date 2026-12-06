import { COPY_WORD } from "../app/platform";
import { convertFileSrc } from "@tauri-apps/api/core";
import { exists } from "@tauri-apps/plugin-fs";
import DOMPurify from "dompurify";
import hljs from "highlight.js";
import MarkdownIt from "markdown-it";
import footnotePlugin from "markdown-it-footnote";
import { FrontmatterProperty, extractFrontmatter } from "./frontmatter";
import { mathPlugin } from "./mathPlugin";
import { obsidianPlugin } from "./obsidianPlugin";
import { frontmatterLineCount } from "./taskList";
import {
  basename,
  dirname,
  isExternalUrl,
  resolveRelativePath,
  slugifyHeading,
} from "./pathUtils";
import { FolderIndex } from "../types";

export interface PreparedMarkdownContext {
  baseDir: string | null;
  existingWikiMap: Record<string, string>;
  embeddedImageMap: Record<string, string>;
}

export interface RenderedMarkdownResult {
  html: string;
  properties: FrontmatterProperty[];
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

async function resolveFirstExisting(
  candidates: string[],
): Promise<string | null> {
  for (const candidate of candidates) {
    try {
      if (await exists(candidate)) {
        return candidate;
      }
    } catch {
      // 忽略超出权限范围或路径检查异常
    }
  }
  return null;
}

function pickClosestPath(
  candidates: string[],
  currentFilePath: string,
): string | null {
  if (!candidates || candidates.length === 0) return null;
  if (candidates.length === 1) return candidates[0];

  const curDirParts = dirname(currentFilePath).split("/").filter(Boolean);
  let best = candidates[0];
  let bestCommon = -1;

  for (const cand of candidates) {
    const parts = dirname(cand).split("/").filter(Boolean);
    let common = 0;
    const limit = Math.min(curDirParts.length, parts.length);
    while (common < limit && curDirParts[common] === parts[common]) {
      common += 1;
    }
    if (
      common > bestCommon ||
      (common === bestCommon && cand.length < best.length)
    ) {
      bestCommon = common;
      best = cand;
    }
  }
  return best;
}

export async function prepareMarkdownContext(
  markdown: string,
  filePath: string | null,
  folderIndex?: FolderIndex | null,
): Promise<PreparedMarkdownContext> {
  if (!filePath) {
    return { baseDir: null, existingWikiMap: {}, embeddedImageMap: {} };
  }

  const baseDir = dirname(filePath);
  const existingWikiMap: Record<string, string> = {};
  const embeddedImageMap: Record<string, string> = {};

  const wikiTargets = new Set<string>();
  const embedTargets = new Set<string>();

  const embedRegex = /!\[\[([^\]\n]+)\]\]/g;
  let m: RegExpExecArray | null;
  while ((m = embedRegex.exec(markdown)) !== null) {
    const target = m[1].split("|")[0].trim();
    if (target) embedTargets.add(target);
  }

  const wikiRegex = /(?<!!)\[\[([^\]\n]+)\]\]/g;
  while ((m = wikiRegex.exec(markdown)) !== null) {
    const left = m[1].split("|")[0].trim();
    const filePart = left.split("#")[0].trim();
    if (filePart) wikiTargets.add(filePart);
  }

  await Promise.all([
    ...[...wikiTargets].map(async (target) => {
      const clean = target.replace(/\.(md|markdown)$/i, "");
      const candidates = [
        resolveRelativePath(baseDir, `${clean}.md`),
        resolveRelativePath(baseDir, `${clean}.markdown`),
        resolveRelativePath(baseDir, target),
      ];
      let found = await resolveFirstExisting(candidates);
      if (!found && folderIndex) {
        const relCleanKey = clean.replace(/^\/+/, "").toLowerCase();
        const relRawKey = target.replace(/^\/+/, "").toLowerCase();
        const stemKey = basename(clean).toLowerCase();
        const fileNameKey = basename(target).toLowerCase();
        found =
          folderIndex.mdByRelNoExt[relCleanKey] ??
          folderIndex.fileByRelPath[relRawKey] ??
          pickClosestPath(folderIndex.mdByStem[stemKey] ?? [], filePath) ??
          pickClosestPath(folderIndex.fileByName[fileNameKey] ?? [], filePath);
      }
      if (found) {
        existingWikiMap[target] = found;
        existingWikiMap[clean] = found;
      }
    }),
    ...[...embedTargets].map(async (target) => {
      const candidates = [
        resolveRelativePath(baseDir, target),
        resolveRelativePath(baseDir, `images/${target}`),
        resolveRelativePath(baseDir, `assets/${target}`),
      ];
      let found = await resolveFirstExisting(candidates);
      if (!found && folderIndex) {
        const relKey = target.replace(/^\/+/, "").toLowerCase();
        const nameKey = basename(target).toLowerCase();
        found =
          folderIndex.fileByRelPath[relKey] ??
          pickClosestPath(folderIndex.fileByName[nameKey] ?? [], filePath);
      }
      if (found) {
        embeddedImageMap[target] = found;
      }
    }),
  ]);

  return { baseDir, existingWikiMap, embeddedImageMap };
}

export function renderMarkdownToSafeHtml(
  markdown: string,
  context: PreparedMarkdownContext,
  convertPathToSrc: (absPath: string) => string = convertFileSrc,
): RenderedMarkdownResult {
  const { body, properties } = extractFrontmatter(markdown);

  const md = new MarkdownIt({
    html: true,
    linkify: true,
    typographer: false,
  });

  // 每个块（段落、标题、列表项……）记下它在源文件里的行号，双击时据此跳到编辑位置
  const lineOffset = frontmatterLineCount(markdown);
  md.core.ruler.push("source_line", (state) => {
    for (const token of state.tokens) {
      if (token.block && token.nesting === 1 && token.map) {
        token.attrSet("data-source-line", String(token.map[0] + lineOffset));
      }
    }
  });

  // 代码块：Mermaid / 高亮 + 语言标签 + 拷贝按钮
  md.renderer.rules.fence = (tokens, idx) => {
    const token = tokens[idx];
    const info = token.info.trim();
    const rawLang = info.split(/\s+/)[0] || "";
    const lang = rawLang.toLowerCase();
    const srcLine = token.map ? ` data-source-line="${token.map[0] + lineOffset}"` : "";

    if (lang === "mermaid") {
      return `<div class="mermaid-block"${srcLine}><pre class="mermaid-src">${escapeHtml(token.content)}</pre></div>\n`;
    }

    if (lang === "graph") {
      return `<div class="graph-callout"${srcLine}><span class="graph-callout-text">📈 这是交互图，请在 Obsidian 中查看</span><button type="button" class="btn graph-open-btn" data-open-obsidian>在 Obsidian 中打开</button></div>\n`;
    }

    let highlighted: string;
    if (rawLang && hljs.getLanguage(rawLang)) {
      highlighted = hljs.highlight(token.content, {
        language: rawLang,
        ignoreIllegals: true,
      }).value;
    } else {
      highlighted = escapeHtml(token.content);
    }

    const langBadge = rawLang
      ? `<span class="code-lang">${escapeHtml(rawLang)}</span>`
      : `<span class="code-lang">code</span>`;

    return `<div class="code-block"${srcLine}><div class="code-header">${langBadge}<button type="button" class="code-copy" data-copy-code>${COPY_WORD}</button></div><pre><code class="hljs${
      rawLang ? ` language-${escapeHtml(rawLang)}` : ""
    }">${highlighted}</code></pre></div>\n`;
  };

  // 标准 Markdown 图片相对路径解析
  const defaultImageRender =
    md.renderer.rules.image ||
    ((tokens, idx, options, _env, self) =>
      self.renderToken(tokens, idx, options));

  md.renderer.rules.image = (tokens, idx, options, env, self) => {
    const token = tokens[idx];
    const srcAttr = token.attrGet("src");
    if (typeof srcAttr === "string" && context.baseDir && !isExternalUrl(srcAttr)) {
      const absPath = resolveRelativePath(context.baseDir, srcAttr);
      token.attrSet("src", convertPathToSrc(absPath));
    }
    token.attrJoin("class", "md-img");
    return defaultImageRender(tokens, idx, options, env, self);
  };

  // 标题锚点 id（供 [[文件#标题]] 跳转定位）
  const seenSlugs = new Map<string, number>();
  const defaultHeadingOpen =
    md.renderer.rules.heading_open ||
    ((tokens, idx, options, _env, self) =>
      self.renderToken(tokens, idx, options));

  md.renderer.rules.heading_open = (tokens, idx, options, env, self) => {
    const nextToken = tokens[idx + 1];
    if (nextToken && nextToken.type === "inline") {
      const baseSlug = slugifyHeading(nextToken.content) || "section";
      const count = seenSlugs.get(baseSlug) ?? 0;
      seenSlugs.set(baseSlug, count + 1);
      const finalSlug = count === 0 ? baseSlug : `${baseSlug}-${count}`;
      tokens[idx].attrSet("id", finalSlug);
    }
    return defaultHeadingOpen(tokens, idx, options, env, self);
  };

  // 标题末尾的「#」按钮：鼠标移上去才显示，点击拷贝 [[文件名#标题]] 链接
  const defaultHeadingClose =
    md.renderer.rules.heading_close ||
    ((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options));
  md.renderer.rules.heading_close = (tokens, idx, options, env, self) =>
    `<button type="button" class="heading-link" data-heading-link title="${COPY_WORD}链接到这一节" aria-label="${COPY_WORD}链接到这一节">#</button>` +
    defaultHeadingClose(tokens, idx, options, env, self);

  md.use(mathPlugin);
  // 脚注 [^1]：正文里显示上标数字，文末列出注释，两边可互相跳转
  md.use(footnotePlugin);
  md.renderer.rules.footnote_caption = (tokens, idx) => {
    const meta = tokens[idx].meta as { id: number; subId: number };
    const n = String(meta.id + 1);
    return meta.subId > 0 ? `${n}:${meta.subId}` : n;
  };
  md.use(obsidianPlugin, {
    existingWikiMap: context.existingWikiMap,
    embeddedImageMap: context.embeddedImageMap,
    convertPathToSrc,
    lineOffset,
  });

  const rawHtml = md.render(body);

  const safeHtml = DOMPurify.sanitize(rawHtml, {
    USE_PROFILES: { html: true, mathMl: true, svg: true },
    ADD_TAGS: ["details", "summary", "input", "button"],
    ADD_ATTR: [
      "data-wiki-target",
      "data-wiki-heading",
      "data-wiki-exists",
      "data-copy-code",
      "data-heading-link",
      "data-task-line",
      "data-source-line",
      "data-open-obsidian",
      "disabled",
      "checked",
      "type",
      "open",
      "aria-hidden",
      "target",
      "rel",
    ],
    ALLOWED_URI_REGEXP:
      /^(?:(?:(?:f|ht)tps?|mailto|tel|callto|sms|cid|xmpp|asset):|[^a-z]|[a-z+.\-]+(?:[^a-z+.\-:]|$))/i,
  });

  return { html: safeHtml, properties };
}
