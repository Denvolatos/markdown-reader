import type MarkdownIt from "markdown-it";

type MdInstance = ReturnType<typeof MarkdownIt>;

export interface ObsidianPluginOptions {
  existingWikiMap: Record<string, string>;
  embeddedImageMap: Record<string, string>;
  convertPathToSrc: (absPath: string) => string;
  /** 正文前被 frontmatter 占掉的行数，用来把任务项换算成整个文件里的行号 */
  lineOffset?: number;
}

interface CalloutMeta {
  kind: string;
  icon: string;
  defaultTitle: string;
}

const CALLOUT_MAP: Record<string, CalloutMeta> = {
  note: { kind: "note", icon: "ℹ️", defaultTitle: "Note" },
  info: { kind: "info", icon: "ℹ️", defaultTitle: "Info" },
  tip: { kind: "tip", icon: "💡", defaultTitle: "Tip" },
  hint: { kind: "tip", icon: "💡", defaultTitle: "Hint" },
  warning: { kind: "warning", icon: "⚠️", defaultTitle: "Warning" },
  warn: { kind: "warning", icon: "⚠️", defaultTitle: "Warning" },
  caution: { kind: "caution", icon: "🔥", defaultTitle: "Caution" },
  danger: { kind: "caution", icon: "🔥", defaultTitle: "Danger" },
  error: { kind: "caution", icon: "🔥", defaultTitle: "Error" },
  important: { kind: "important", icon: "❗", defaultTitle: "Important" },
  question: { kind: "question", icon: "❓", defaultTitle: "Question" },
  help: { kind: "question", icon: "❓", defaultTitle: "Help" },
  faq: { kind: "question", icon: "❓", defaultTitle: "FAQ" },
  example: { kind: "example", icon: "🧪", defaultTitle: "Example" },
  quote: { kind: "quote", icon: "💬", defaultTitle: "Quote" },
  cite: { kind: "quote", icon: "💬", defaultTitle: "Cite" },
};

const IMAGE_EXTS = new Set(["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp"]);

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function isImageName(target: string): boolean {
  const clean = target.split("#")[0].trim();
  const dot = clean.lastIndexOf(".");
  if (dot < 0) return false;
  return IMAGE_EXTS.has(clean.slice(dot + 1).toLowerCase());
}

function lookupWikiTarget(
  filePart: string,
  map: Record<string, string>,
): string | null {
  const clean = filePart.trim();
  if (!clean) return null;
  if (map[clean]) return map[clean];
  const noExt = clean.replace(/\.md$/i, "");
  if (map[noExt]) return map[noExt];
  const lower = noExt.toLowerCase();
  for (const [k, v] of Object.entries(map)) {
    if (k.replace(/\.md$/i, "").toLowerCase() === lower) {
      return v;
    }
  }
  return null;
}

export function obsidianPlugin(
  md: MdInstance,
  options: ObsidianPluginOptions,
): void {
  // 1. ![[图片嵌入]]
  md.inline.ruler.before("image", "obsidian_embed", (state, silent) => {
    const start = state.pos;
    if (state.src.slice(start, start + 3) !== "![[") return false;
    const close = state.src.indexOf("]]", start + 3);
    if (close < 0) return false;

    const raw = state.src.slice(start + 3, close).trim();
    if (!raw) return false;
    if (silent) {
      state.pos = close + 2;
      return true;
    }

    const pipeIdx = raw.indexOf("|");
    const target = (pipeIdx >= 0 ? raw.slice(0, pipeIdx) : raw).trim();
    const extra = pipeIdx >= 0 ? raw.slice(pipeIdx + 1).trim() : "";

    const token = state.push("obsidian_embed", "", 0);
    token.meta = { target, extra };
    state.pos = close + 2;
    return true;
  });

  md.renderer.rules.obsidian_embed = (tokens, idx) => {
    const { target, extra } = tokens[idx].meta as {
      target: string;
      extra: string;
    };
    const resolved = lookupWikiTarget(target, options.embeddedImageMap);
    if (resolved) {
      const src = escapeHtml(options.convertPathToSrc(resolved));
      const widthAttr = /^\d+$/.test(extra)
        ? ` style="max-width:${extra}px"`
        : "";
      const alt = !/^\d+$/.test(extra) && extra ? extra : target;
      return `<img class="md-img" src="${src}" alt="${escapeHtml(alt)}"${widthAttr} />`;
    }
    if (isImageName(target)) {
      return `<span class="wiki-img-missing">未找到图片：${escapeHtml(target)}</span>`;
    }
    return `<a class="wiki missing" title="未找到这个文件">${escapeHtml(target)}</a>`;
  };

  // 2. [[双链]] / [[文件|别名]] / [[文件#标题]]
  md.inline.ruler.before("link", "obsidian_wikilink", (state, silent) => {
    const start = state.pos;
    if (state.src.slice(start, start + 2) !== "[[") return false;
    if (start > 0 && state.src[start - 1] === "!") return false;

    const close = state.src.indexOf("]]", start + 2);
    if (close < 0) return false;

    const raw = state.src.slice(start + 2, close).trim();
    if (!raw || raw.includes("\n")) return false;
    if (silent) {
      state.pos = close + 2;
      return true;
    }

    const pipeIdx = raw.indexOf("|");
    const left = (pipeIdx >= 0 ? raw.slice(0, pipeIdx) : raw).trim();
    const alias = pipeIdx >= 0 ? raw.slice(pipeIdx + 1).trim() : "";

    const hashIdx = left.indexOf("#");
    const filePart = (hashIdx >= 0 ? left.slice(0, hashIdx) : left).trim();
    const headingPart = hashIdx >= 0 ? left.slice(hashIdx + 1).trim() : "";

    const label =
      alias ||
      (filePart && headingPart
        ? `${filePart} › ${headingPart}`
        : filePart || headingPart);

    const token = state.push("obsidian_wikilink", "", 0);
    token.meta = { filePart, headingPart, label };
    state.pos = close + 2;
    return true;
  });

  md.renderer.rules.obsidian_wikilink = (tokens, idx) => {
    const { filePart, headingPart, label } = tokens[idx].meta as {
      filePart: string;
      headingPart: string;
      label: string;
    };

    if (!filePart && headingPart) {
      return `<a class="wiki" href="#" data-wiki-target="" data-wiki-heading="${escapeHtml(
        headingPart,
      )}" data-wiki-exists="true">${escapeHtml(label)}</a>`;
    }

    const resolved = lookupWikiTarget(filePart, options.existingWikiMap);
    if (resolved) {
      return `<a class="wiki" href="#" data-wiki-target="${escapeHtml(
        resolved,
      )}" data-wiki-heading="${escapeHtml(
        headingPart,
      )}" data-wiki-exists="true">${escapeHtml(label)}</a>`;
    }

    return `<a class="wiki missing" title="未找到这个文件">${escapeHtml(
      label,
    )}</a>`;
  };

  // 3. Obsidian Callout：> [!type] 标题
  md.core.ruler.after("block", "obsidian_callouts", (state) => {
    const tokens = state.tokens;
    for (let i = 0; i < tokens.length; i++) {
      if (tokens[i].type !== "blockquote_open") continue;

      let depth = 1;
      let closeIdx = i + 1;
      while (closeIdx < tokens.length && depth > 0) {
        if (tokens[closeIdx].type === "blockquote_open") depth++;
        else if (tokens[closeIdx].type === "blockquote_close") depth--;
        if (depth === 0) break;
        closeIdx++;
      }
      if (closeIdx >= tokens.length) continue;

      const pOpen = tokens[i + 1];
      const inlineTok = tokens[i + 2];
      const pClose = tokens[i + 3];
      if (
        !pOpen ||
        !inlineTok ||
        !pClose ||
        pOpen.type !== "paragraph_open" ||
        inlineTok.type !== "inline" ||
        pClose.type !== "paragraph_close"
      ) {
        continue;
      }

      const firstLine = inlineTok.content.split("\n")[0];
      const m = firstLine.match(
        /^\[!([a-zA-Z0-9_-]+)\]([-+])?(?:[ \t]+(.*))?$/,
      );
      if (!m) continue;

      const rawType = m[1].toLowerCase();
      const fold = m[2] ?? "";
      const customTitle = (m[3] ?? "").trim();
      const meta = CALLOUT_MAP[rawType] ?? {
        kind: "note",
        icon: "ℹ️",
        defaultTitle: m[1],
      };

      // 从 inline token 中移除第一行 [!type] 标题，保留其余正文行
      const newlineIdx = inlineTok.content.indexOf("\n");
      let removeInitialParagraph = false;
      if (newlineIdx >= 0) {
        inlineTok.content = inlineTok.content.slice(newlineIdx + 1);
      } else {
        removeInitialParagraph = true;
      }

      const titleText = customTitle || meta.defaultTitle;
      const titleHtml = md.renderInline(titleText);

      const openHtml = new state.Token("html_block", "", 0);
      const closeHtml = new state.Token("html_block", "", 0);

      if (fold === "-" || fold === "+") {
        const openAttr = fold === "+" ? " open" : "";
        openHtml.content = `<details class="callout callout-${meta.kind}"${openAttr}><summary class="ct"><span class="callout-icon">${meta.icon}</span><span class="callout-title">${titleHtml}</span></summary><div class="cb">\n`;
        closeHtml.content = `</div></details>\n`;
      } else {
        openHtml.content = `<div class="callout callout-${meta.kind}"><div class="ct"><span class="callout-icon">${meta.icon}</span><span class="callout-title">${titleHtml}</span></div><div class="cb">\n`;
        closeHtml.content = `</div></div>\n`;
      }

      tokens[i] = openHtml;
      tokens[closeIdx] = closeHtml;

      if (removeInitialParagraph) {
        tokens.splice(i + 1, 3);
        closeIdx -= 3;
      }
      i = closeIdx;
    }
  });

  // 4. 任务列表：- [ ] / - [x]，带上源文件行号，点击后由界面写回文件
  md.core.ruler.after("inline", "obsidian_task_lists", (state) => {
    const tokens = state.tokens;
    for (let i = 2; i < tokens.length; i++) {
      const tok = tokens[i];
      if (tok.type !== "inline" || !tok.children || !tok.children.length) {
        continue;
      }
      const prev1 = tokens[i - 1];
      const prev2 = tokens[i - 2];
      if (
        prev1?.type !== "paragraph_open" ||
        prev2?.type !== "list_item_open"
      ) {
        continue;
      }

      const match = tok.content.match(/^\[( |x|X)\]\s+/);
      if (!match) continue;

      const checked = match[1].toLowerCase() === "x";
      const firstChild = tok.children[0];
      if (firstChild && firstChild.type === "text") {
        firstChild.content = firstChild.content.slice(match[0].length);
      }

      const srcLine = prev2.map ? prev2.map[0] + (options.lineOffset ?? 0) : -1;
      const cbToken = new state.Token("html_inline", "", 0);
      cbToken.content = `<input type="checkbox" class="task-checkbox"${
        srcLine >= 0 ? ` data-task-line="${srcLine}"` : " disabled"
      }${checked ? " checked" : ""} />`;
      tok.children.unshift(cbToken);

      prev2.attrJoin("class", "task-list-item");

      // 给最近的 bullet_list_open 加 task-list 类
      for (let j = i - 3; j >= 0; j--) {
        if (tokens[j].type === "bullet_list_open") {
          tokens[j].attrJoin("class", "task-list");
          break;
        }
        if (tokens[j].type === "ordered_list_open") break;
      }
    }
  });
}
