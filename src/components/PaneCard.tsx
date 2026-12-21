import {
  type CSSProperties,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { exists } from "@tauri-apps/plugin-fs";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useFileWatcher } from "../hooks/useFileWatcher";
import { slugifyHeading } from "../markdown/pathUtils";
import { headingLinkText, headingText, type OutlineItem } from "../markdown/outline";
import { docStatsFromHtml, formatDocStats } from "../markdown/stats";
import { lineEndOffset } from "../markdown/taskList";
import {
  MockFile,
  PaneMode,
  PaneState,
  ResolvedTheme,
  WikiClickMode,
} from "../types";
import { COPY_WORD, IS_WINDOWS, kb } from "../app/helpers";
import { ImageLightbox } from "./ImageLightbox";
import { PdfViewer } from "./PdfViewer";

let mermaidRenderSeq = 0;

/** 文件所在文件夹或它的上级里有 .obsidian 文件夹，就说明它在某个 Obsidian 库里 */
async function isInObsidianVault(filePath: string): Promise<boolean> {
  const parts = filePath.split("/").filter(Boolean);
  // Windows 的路径以盘符开头（D:/…），前面不加 /
  const lead = /^[A-Za-z]:$/.test(parts[0] ?? "") ? "" : "/";
  for (let n = parts.length - 1; n >= 1; n -= 1) {
    try {
      if (await exists(`${lead}${parts.slice(0, n).join("/")}/.obsidian`)) return true;
    } catch {
      // 超出可读范围（比如家目录以外）就停
      return false;
    }
  }
  return false;
}

interface PaneCardProps {
  pane: PaneState;
  /** 这一栏最近一次滚到的位置（0–1）。栏被重新创建（比如四宫格里挪了位置）时用它回到原处，
   *  而不是 pane.scrollRatio 里打开文件那一刻的旧值 */
  initialScrollRatio?: number;
  isActive: boolean;
  isDirty: boolean;
  canReorder: boolean;
  canDetach: boolean;
  canMergeBack: boolean;
  isDragging: boolean;
  isReorderTarget: boolean;
  reorderTick: number;
  style?: CSSProperties;
  mockFile: MockFile | null;
  showLineNumbers: boolean;
  showProperties: boolean;
  wrapLines: boolean;
  tabSize: number;
  autoRefresh: boolean;
  wikiClickMode: WikiClickMode;
  resolvedTheme: ResolvedTheme;
  pdfFollowTheme: boolean;
  dropZone: "here" | "before" | "new" | null;
  dropDir: "row" | "col";
  onActivate: (paneId: string) => void;
  onHeadMouseDown: (e: React.MouseEvent<HTMLDivElement>, paneId: string) => void;
  onDetach: (paneId: string) => void;
  onMergeBack: (paneId: string) => void;
  onHeadingScrolled: (paneId: string) => void;
  onScrollRatioChange: (paneId: string, ratio: number) => void;
  onChangeMode: (paneId: string, mode: PaneMode) => void;
  onChangeDraft: (paneId: string, nextDraft: string) => void;
  onSaveEdit: (paneId: string) => void;
  onDiscardEdit: (paneId: string) => void;
  onResolveConflict: (paneId: string, choice: "external" | "keep") => void;
  onClose: (paneId: string) => void;
  onOpenFileDialog: (paneId: string) => void;
  onSelectMockFile: (
    name: string,
    openInNewPane: boolean,
    targetPaneId?: string,
  ) => void;
  onOpenWikiTarget: (
    sourcePaneId: string,
    targetAbsPath: string,
    heading: string,
    openInNewPane: boolean,
  ) => void;
  onWatchedUpdate: (paneId: string, newContent: string) => void | Promise<void>;
  onWatchedDelete: (paneId: string) => void;
  onToggleTask: (paneId: string, line: number, checked: boolean) => void;
  onPdfOutline: (paneId: string, items: OutlineItem[]) => void;
  onPdfPageChange: (paneId: string, page: number) => void;
  onPdfPageHandled: (paneId: string) => void;
  onInternalDragOver: (
    e: React.DragEvent<HTMLElement>,
    paneId: string,
  ) => void;
  onInternalDragLeave: (
    e: React.DragEvent<HTMLElement>,
    paneId: string,
  ) => void;
  onInternalDrop: (e: React.DragEvent<HTMLElement>, paneId: string) => void;
  onShowToast: (msg: string) => void;
}

function renderMockPreview(
  file: MockFile,
  onSelectMockFile: (name: string, openInNewPane: boolean) => void,
  onShowToast: (msg: string) => void,
) {
  switch (file.previewKind) {
    case "msms03":
      return (
        <div className="md">
          <h1>L03 旋转矩阵</h1>
          <p>
            旋转矩阵满足 <span className="math-inline">RᵀR = I</span>，且{" "}
            <span className="math-inline">det R = 1</span>。
          </p>
          <div className="math-block">
            <div className="matrix-preview">
              <span>
                R<sub>z</sub>(θ) =
              </span>
              <span className="matrix-grid">
                <span>cos θ</span>
                <span>−sin θ</span>
                <span>0</span>
                <span>sin θ</span>
                <span>cos θ</span>
                <span>0</span>
                <span>0</span>
                <span>0</span>
                <span>1</span>
              </span>
            </div>
          </div>
          <div className="callout">
            <div className="ct">ℹ️ 老师强调</div>
            先判断手性，再写矩阵。
          </div>
          <div className="callout warn">
            <div className="ct">⚠️ 易错点</div>
            转置和求逆只在正交矩阵时相等。
          </div>
          <table>
            <thead>
              <tr>
                <th>性质</th>
                <th>是否成立</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>正交</td>
                <td>✅</td>
              </tr>
              <tr>
                <td>可交换</td>
                <td>❌</td>
              </tr>
            </tbody>
          </table>
          <p>
            相关笔记：
            <a
              className="wiki"
              onClick={(e) =>
                onSelectMockFile("MSMS-L04 欧拉角.md", e.metaKey || e.ctrlKey)
              }
            >
              MSMS-L04 欧拉角
            </a>
            、
            <a
              className="wiki missing"
              title="未找到这个文件"
              onClick={() => onShowToast("未找到「不存在的笔记」")}
            >
              不存在的笔记
            </a>
          </p>
          <div className="img-demo" />
          <p className="caption">frame.png（相对路径图片，这里用色块代替）</p>
          <pre>
            <code>
              R = [<span className="hl-k">cos</span>(t) -
              <span className="hl-k">sin</span>(t);{" "}
              <span className="hl-k">sin</span>(t){" "}
              <span className="hl-k">cos</span>(t)];{" "}
              <span className="hl-c">% 二维旋转</span>
              {"\n"}
              <span className="hl-k">disp</span>(
              <span className="hl-k">det</span>(R))
            </code>
          </pre>
        </div>
      );
    case "msms04":
      return (
        <div className="md">
          <h1>L04 欧拉角</h1>
          <p>
            ZYX 欧拉角：
            <span className="math-inline">
              R = R<sub>z</sub>(ψ) R<sub>y</sub>(θ) R<sub>x</sub>(φ)
            </span>
          </p>
          <div className="callout">
            <div className="ct">💡 记法</div>
            从右往左读，就是绕"新"轴转的顺序。
          </div>
          <p>
            返回：
            <a
              className="wiki"
              onClick={(e) =>
                onSelectMockFile("MSMS-L03 旋转矩阵.md", e.metaKey || e.ctrlKey)
              }
            >
              MSMS-L03 旋转矩阵
            </a>
          </p>
        </div>
      );
    case "plot_bode":
      return (
        <div className="md">
          <pre>
            <code>
              <span className="hl-k">import</span> numpy{" "}
              <span className="hl-k">as</span> np
              {"\n"}
              <span className="hl-c"># 画伯德图</span>
              {"\n"}w = np.logspace(-<span className="hl-n">1</span>,{" "}
              <span className="hl-n">2</span>, <span className="hl-n">200</span>)
              {"\n"}
              <span className="hl-k">print</span>(
              <span className="hl-s">"done"</span>)
            </code>
          </pre>
        </div>
      );
    case "pdf":
      return (
        <>
          <div className="pdf-page">
            <b>L05 讲义</b>
            <br />
            <br />
            PDF 页面（第 9 步用 PDF.js 显示，可缩放、滚动翻页）
          </div>
          <div className="pdf-page">第 2 页</div>
        </>
      );
    case "img":
      return (
        <div className="empty">
          <div
            style={{
              width: "70%",
              height: "60%",
              borderRadius: "10px",
              background: "linear-gradient(135deg, #7fb3ff, #b28cff)",
            }}
          />
        </div>
      );
    default:
      return null;
  }
}

/** 用一个隐藏的同款排版的 div，量出一段文字在编辑框里占多高（含自动换行） */
function measureTextHeight(ta: HTMLTextAreaElement, text: string): number {
  const cs = window.getComputedStyle(ta);
  const div = document.createElement("div");
  const copy = [
    "fontFamily", "fontSize", "fontWeight", "lineHeight", "letterSpacing",
    "paddingTop", "paddingLeft", "paddingRight", "tabSize", "boxSizing",
  ] as const;
  for (const k of copy) div.style[k] = cs[k];
  div.style.position = "absolute";
  div.style.visibility = "hidden";
  div.style.left = "-9999px";
  div.style.top = "0";
  div.style.width = `${ta.clientWidth}px`;
  div.style.whiteSpace = ta.getAttribute("wrap") === "off" ? "pre" : "pre-wrap";
  div.style.overflowWrap = "break-word";
  div.textContent = text + "\u200b";
  document.body.appendChild(div);
  const h = div.scrollHeight;
  div.remove();
  return h;
}

export function PaneCard({
  pane,
  initialScrollRatio,
  isActive,
  isDirty,
  canReorder,
  canDetach,
  canMergeBack,
  isDragging,
  isReorderTarget,
  reorderTick,
  style,
  mockFile,
  showLineNumbers,
  showProperties,
  wrapLines,
  tabSize,
  autoRefresh,
  wikiClickMode,
  resolvedTheme,
  pdfFollowTheme,
  dropZone,
  dropDir,
  onActivate,
  onHeadMouseDown,
  onDetach,
  onMergeBack,
  onHeadingScrolled,
  onScrollRatioChange,
  onChangeMode,
  onChangeDraft,
  onSaveEdit,
  onDiscardEdit,
  onResolveConflict,
  onClose,
  onOpenFileDialog,
  onSelectMockFile,
  onOpenWikiTarget,
  onWatchedUpdate,
  onWatchedDelete,
  onToggleTask,
  onPdfOutline,
  onPdfPageChange,
  onPdfPageHandled,
  onInternalDragOver,
  onInternalDragLeave,
  onInternalDrop,
  onShowToast,
}: PaneCardProps) {
  const realDoc = pane.doc;
  const mockFileName = pane.mockFileName;
  const mdRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<HTMLTextAreaElement>(null);
  /** 点图片放大看 */
  const [lightbox, setLightbox] = useState<{ src: string; alt: string } | null>(null);
  /** 双击预览后要把光标放到的源文件行号（进入编辑模式后用掉） */
  const pendingCaretLineRef = useRef<number | null>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const startRatio = initialScrollRatio ?? pane.scrollRatio ?? 0;
  const scrollRatioRef = useRef<number>(startRatio || 0);
  const initialScrollPendingRef = useRef<number | null>(
    startRatio > 0 ? startRatio : null,
  );
  const restoringRef = useRef<boolean>(false);
  const prevDocKeyRef = useRef<string | null>(null);
  const prevRefreshTickRef = useRef<number>(0);
  const prevReorderTickRef = useRef<number>(reorderTick);
  const [imgZoom, setImgZoom] = useState(1);

  useEffect(() => {
    setImgZoom(1);
  }, [realDoc?.path]);

  useFileWatcher({
    filePath: realDoc?.path ?? null,
    enabled:
      autoRefresh &&
      !!realDoc &&
      realDoc.fileType !== "pdf" &&
      realDoc.fileType !== "img",
    currentContent: realDoc?.content ?? "",
    isDeleted: !!realDoc?.deleted,
    onUpdated: (newContent) => onWatchedUpdate(pane.id, newContent),
    onDeleted: () => onWatchedDelete(pane.id),
  });

  const scrollToHeading = (heading: string) => {
    if (!mdRef.current) return;
    const slug = slugifyHeading(heading);
    const byId = slug
      ? mdRef.current.querySelector<HTMLElement>(`#${CSS.escape(slug)}`)
      : null;
    if (byId) {
      byId.scrollIntoView({ behavior: "smooth", block: "start" });
      return;
    }
    const headings = mdRef.current.querySelectorAll<HTMLElement>(
      "h1, h2, h3, h4, h5, h6",
    );
    const targetLower = heading.trim().toLowerCase();
    for (const h of headings) {
      if (headingText(h).toLowerCase() === targetLower) {
        h.scrollIntoView({ behavior: "smooth", block: "start" });
        return;
      }
    }
  };

  useEffect(() => {
    if (!pane.pendingHeading || !realDoc || pane.mode !== "preview") return;
    const timer = window.setTimeout(() => {
      scrollToHeading(pane.pendingHeading!);
      onHeadingScrolled(pane.id);
    }, 30);
    return () => window.clearTimeout(timer);
  }, [pane.id, pane.pendingHeading, pane.mode, realDoc, onHeadingScrolled]);

  const docKey = realDoc
    ? `real:${realDoc.path}`
    : mockFileName
      ? `mock:${mockFileName}`
      : null;
  const refreshTick = realDoc?.refreshTick ?? 0;

  useLayoutEffect(() => {
    const el = bodyRef.current;
    if (!el) return;

    const applyRatio = (targetRatio: number) => {
      const node = bodyRef.current;
      if (!node) return;
      const maxScroll = node.scrollHeight - node.clientHeight;
      if (maxScroll > 0) {
        restoringRef.current = true;
        node.scrollTop = Math.round(targetRatio * maxScroll);
        window.requestAnimationFrame(() => {
          restoringRef.current = false;
        });
      }
    };

    if (docKey !== prevDocKeyRef.current) {
      prevDocKeyRef.current = docKey;
      prevRefreshTickRef.current = refreshTick;
      prevReorderTickRef.current = reorderTick;
      const pending = initialScrollPendingRef.current;
      initialScrollPendingRef.current = null;
      if (pending !== null && !pane.pendingHeading) {
        scrollRatioRef.current = pending;
        applyRatio(pending);
        const rafId = window.requestAnimationFrame(() => applyRatio(pending));
        return () => window.cancelAnimationFrame(rafId);
      }
      scrollRatioRef.current = 0;
      el.scrollTop = 0;
      return;
    }

    if (
      refreshTick !== prevRefreshTickRef.current ||
      reorderTick !== prevReorderTickRef.current
    ) {
      prevRefreshTickRef.current = refreshTick;
      prevReorderTickRef.current = reorderTick;
      const savedRatio = scrollRatioRef.current;
      applyRatio(savedRatio);
      const rafId = window.requestAnimationFrame(() => applyRatio(savedRatio));
      return () => window.cancelAnimationFrame(rafId);
    }
  }, [docKey, refreshTick, reorderTick, pane.pendingHeading]);

  const handleBodyScroll = () => {
    if (restoringRef.current) return;
    const el = bodyRef.current;
    if (!el) return;
    const maxScroll = el.scrollHeight - el.clientHeight;
    const ratio = maxScroll > 0 ? el.scrollTop / maxScroll : 0;
    scrollRatioRef.current = ratio;
    onScrollRatioChange(pane.id, ratio);
  };

  // 双击预览里的某一块：进入编辑模式，光标停在那一行末尾（和 VS Code 预览双击一样）
  const handlePreviewDoubleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as Element | null;
    if (!target || target.closest("a, input, button, img, .code-header")) return;
    const block = target.closest<HTMLElement>("[data-source-line]");
    const line = block ? Number(block.dataset.sourceLine) : NaN;
    if (!Number.isInteger(line) || !canEdit) return;
    pendingCaretLineRef.current = line;
    window.getSelection()?.removeAllRanges();
    onChangeMode(pane.id, "edit");
  };

  const handlePreviewClick = async (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;

    // 任务方框：先撤回浏览器自己的勾选，等文件真的存好后再按新内容显示
    const taskBox = target.closest<HTMLInputElement>(
      "input.task-checkbox[data-task-line]",
    );
    if (taskBox) {
      const nextChecked = taskBox.checked;
      e.preventDefault();
      const line = Number(taskBox.dataset.taskLine);
      if (Number.isInteger(line)) onToggleTask(pane.id, line, nextChecked);
      return;
    }

    // 点图片放大看（链接里的图片照常当链接）
    const img = target.closest<HTMLImageElement>("img");
    if (img && !img.closest("a") && mdRef.current?.contains(img)) {
      e.preventDefault();
      setLightbox({ src: img.currentSrc || img.src, alt: img.alt });
      return;
    }

    // 标题末尾的「#」：拷贝 [[文件名#标题]]
    const headingBtn = target.closest<HTMLButtonElement>("[data-heading-link]");
    if (headingBtn) {
      e.preventDefault();
      const h = headingBtn.closest("h1, h2, h3, h4, h5, h6");
      if (!h || !realDoc) return;
      const link = headingLinkText(realDoc.name, headingText(h));
      try {
        await navigator.clipboard.writeText(link);
        onShowToast(`已${COPY_WORD}链接 ${link}`);
      } catch {
        onShowToast(`${COPY_WORD}失败`);
      }
      return;
    }

    const copyBtn = target.closest<HTMLButtonElement>("[data-copy-code]");
    if (copyBtn) {
      e.preventDefault();
      const block = copyBtn.closest(".code-block");
      const codeText = block?.querySelector("pre code")?.textContent ?? "";
      try {
        await navigator.clipboard.writeText(codeText);
        copyBtn.textContent = `已${COPY_WORD}`;
        window.setTimeout(() => {
          copyBtn.textContent = COPY_WORD;
        }, 1500);
      } catch {
        onShowToast(`${COPY_WORD}失败`);
      }
      return;
    }

    const obsidianBtn = target.closest<HTMLButtonElement>("[data-open-obsidian]");
    if (obsidianBtn) {
      e.preventDefault();
      if (!realDoc) return;
      // 不在任何 Obsidian 库里的笔记，Obsidian 只会弹一个空白窗口，先查一下
      if (!(await isInObsidianVault(realDoc.path))) {
        onShowToast("这篇笔记不在 Obsidian 库里，Obsidian 打不开它");
        return;
      }
      const url = `obsidian://open?path=${encodeURIComponent(realDoc.path)}`;
      try {
        await openUrl(url);
      } catch (err) {
        onShowToast(
          `无法在 Obsidian 中打开：${err instanceof Error ? err.message : String(err)}`,
        );
      }
      return;
    }

    const wikiLink = target.closest<HTMLAnchorElement>("a.wiki");
    if (wikiLink) {
      e.preventDefault();
      if (wikiLink.classList.contains("missing")) {
        onShowToast(`未找到「${wikiLink.textContent ?? "该文件"}」`);
        return;
      }
      const targetPath = wikiLink.dataset.wikiTarget ?? "";
      const heading = wikiLink.dataset.wikiHeading ?? "";
      if (!targetPath && heading) {
        scrollToHeading(heading);
        return;
      }
      if (targetPath) {
        const openInNewPane =
          e.metaKey || e.ctrlKey || wikiClickMode === "new_pane";
        onOpenWikiTarget(pane.id, targetPath, heading, openInNewPane);
      }
      return;
    }

    const extLink = target.closest<HTMLAnchorElement>("a[href]");
    if (extLink) {
      const href = extLink.getAttribute("href") ?? "";
      if (/^https?:\/\//i.test(href)) {
        e.preventDefault();
        try {
          await openUrl(href);
        } catch {
          onShowToast("无法打开外部链接");
        }
      } else if (href.startsWith("#")) {
        e.preventDefault();
        scrollToHeading(decodeURIComponent(href.slice(1)));
      }
    }
  };

  const hasContent = !!(realDoc || (mockFileName && mockFile));
  const displayName = realDoc
    ? realDoc.name
    : (mockFileName ?? "空白栏");
  const displayPath = realDoc
    ? realDoc.path
    : (mockFileName ??
      (IS_WINDOWS ? "从左侧列表或文件资源管理器拖入文件" : "从左侧列表或 Finder 拖入文件"));
  const fileType = realDoc ? realDoc.fileType : (mockFile?.type ?? null);
  const sourceText = realDoc ? realDoc.content : mockFile?.src;

  const canPreview = fileType !== null && fileType !== "txt";
  const canEdit =
    fileType !== null && ["md", "txt", "code", "html"].includes(fileType);
  const modes: Array<[PaneMode, string]> = [];
  if (canEdit) modes.push(["source", "源码"]);
  if (canPreview) modes.push(["preview", "预览"]);
  if (canEdit) modes.push(["edit", "✎ 编辑"]);

  const effectiveMode: PaneMode =
    !canPreview && pane.mode === "preview"
      ? "source"
      : !canEdit && pane.mode !== "preview"
        ? "preview"
        : pane.mode;

  // 左下角的字数和阅读时间（只在 Markdown 预览时显示）
  const statsText = useMemo(
    () =>
      realDoc?.fileType === "md" ? formatDocStats(docStatsFromHtml(realDoc.renderedHtml)) : "",
    [realDoc?.fileType, realDoc?.renderedHtml],
  );

  // 预览 Markdown 时：如果正文里有 .mermaid-block，动态加载 mermaid 画成 SVG；主题切换后重画
  useEffect(() => {
    if (realDoc?.fileType !== "md" || effectiveMode !== "preview") return;
    const container = mdRef.current;
    if (!container) return;
    const blocks = [...container.querySelectorAll<HTMLElement>(".mermaid-block")];
    if (blocks.length === 0) return;

    let cancelled = false;
    void (async () => {
      const mermaid = (await import("mermaid")).default;
      if (cancelled) return;
      mermaid.initialize({
        startOnLoad: false,
        securityLevel: "strict",
        theme: resolvedTheme === "dark" ? "dark" : "default",
      });

      for (const block of blocks) {
        if (cancelled) return;
        const srcEl = block.querySelector<HTMLElement>(".mermaid-src");
        const src = block.dataset.mermaidSrc ?? srcEl?.textContent ?? "";
        block.dataset.mermaidSrc = src;

        block.querySelectorAll(".mermaid-svg, .mermaid-error").forEach((el) => el.remove());

        const safePane = pane.id.replace(/[^a-zA-Z0-9_-]/g, "");
        const uid = `md-mmd-${safePane}-${++mermaidRenderSeq}`;
        try {
          const { svg, bindFunctions } = await mermaid.render(uid, src);
          if (cancelled) {
            document.getElementById(uid)?.remove();
            document.getElementById(`d${uid}`)?.remove();
            return;
          }
          const wrap = document.createElement("div");
          wrap.className = "mermaid-svg";
          wrap.innerHTML = svg;
          block.insertBefore(wrap, srcEl ?? null);
          if (srcEl) srcEl.hidden = true;
          bindFunctions?.(wrap);
        } catch (err) {
          document.getElementById(uid)?.remove();
          document.getElementById(`d${uid}`)?.remove();
          if (cancelled) return;
          const msg = err instanceof Error ? err.message : String(err);
          const errEl = document.createElement("div");
          errEl.className = "mermaid-error";
          errEl.textContent = `流程图写法有误：${msg}`;
          block.insertBefore(errEl, srcEl ?? null);
          if (srcEl) srcEl.hidden = false;
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [pane.id, realDoc?.fileType, realDoc?.renderedHtml, effectiveMode, resolvedTheme]);

  // 双击预览进入编辑后：光标放到那一行末尾，并把它滚到编辑框上方三分之一处
  useEffect(() => {
    const line = pendingCaretLineRef.current;
    const ta = editorRef.current;
    if (effectiveMode !== "edit" || line == null || !ta) return;
    pendingCaretLineRef.current = null;
    const caret = lineEndOffset(ta.value, line);
    ta.focus({ preventScroll: true });
    ta.setSelectionRange(caret, caret);
    ta.scrollTop = Math.max(
      0,
      measureTextHeight(ta, ta.value.slice(0, caret)) - ta.clientHeight / 3,
    );
  }, [effectiveMode]);

  return (
    <section
      className={`pane${isActive ? " active" : ""}${isDragging ? " dragging" : ""}${
        effectiveMode === "edit" ? " editing" : ""
      }`}
      style={style}
      data-pane-id={pane.id}
      data-pane-empty={!hasContent ? "true" : undefined}
      onMouseDown={() => onActivate(pane.id)}
      onDragOver={(e) => onInternalDragOver(e, pane.id)}
      onDragLeave={(e) => onInternalDragLeave(e, pane.id)}
      onDrop={(e) => onInternalDrop(e, pane.id)}
    >
      <div
        className={`pane-head${canReorder ? " draggable" : ""}`}
        onMouseDown={(e) => onHeadMouseDown(e, pane.id)}
      >
        <span className="name" title={displayPath}>
          {isDirty && <span className="dirty-dot" title="有未保存的修改" />}
          {displayName}
        </span>
        <span className={`refresh${pane.refreshFlash ? " show" : ""}`}>
          ● 已刷新
        </span>
        {modes.length > 1 && (
          <div className="seg">
            {modes.map(([m, label]) => (
              <button
                key={m}
                type="button"
                className={effectiveMode === m ? "on" : ""}
                title={m === "edit" ? kb("编辑模式（⌘E）") : label}
                onClick={(e) => {
                  e.stopPropagation();
                  onChangeMode(pane.id, m);
                }}
              >
                {m === "edit" ? (
                  <>
                    ✎<span className="edit-word"> 编辑</span>
                  </>
                ) : (
                  label
                )}
              </button>
            ))}
          </div>
        )}
        {canDetach && (
          <button
            type="button"
            className="detach-btn"
            title="拆成独立窗口"
            aria-label="拆成独立窗口"
            onClick={(e) => {
              e.stopPropagation();
              onDetach(pane.id);
            }}
          >
            ↗
          </button>
        )}
        {canMergeBack && (
          <button
            type="button"
            className="merge-btn"
            title="合回主窗口"
            aria-label="合回主窗口"
            onClick={(e) => {
              e.stopPropagation();
              onMergeBack(pane.id);
            }}
          >
            ↙
          </button>
        )}
        <button
          type="button"
          className="close"
          title={kb("关闭这一栏（⌘W）")}
          aria-label="关闭这一栏"
          onClick={(e) => {
            e.stopPropagation();
            onClose(pane.id);
          }}
        >
          ×
        </button>
      </div>

      {realDoc?.deleted && (
        <div className="deleted-bar">
          ⚠️ 文件已被移走或删除（当前保留上次读取的内容，文件恢复后将自动刷新）
        </div>
      )}

      {effectiveMode === "edit" && (
        <div className="edit-bar">
          <span>✎ 编辑中（平时只读，防止误改）</span>
          {isDirty && <span className="dirty-badge">未保存</span>}
          <span className="grow" />
          <button
            type="button"
            className={`btn save-btn${isDirty ? " primary" : ""}`}
            onClick={() => onSaveEdit(pane.id)}
            title={IS_WINDOWS ? kb("保存（⌘S）") : undefined}
          >
            {/* Windows 按钮上不写快捷键，放到鼠标悬停提示里 */}
            {IS_WINDOWS ? "保存" : "保存 ⌘S"}
          </button>
          <button
            type="button"
            className="btn discard-btn"
            onClick={() => onDiscardEdit(pane.id)}
          >
            放弃修改
          </button>
        </div>
      )}

      {effectiveMode === "edit" && pane.externalConflictContent != null && (
        <div className="conflict-bar">
          <span>⚠️ 文件已在别处修改</span>
          <span className="grow" />
          <button
            type="button"
            className="btn"
            data-conflict-btn="external"
            onClick={() => onResolveConflict(pane.id, "external")}
          >
            用外部版本
          </button>
          <button
            type="button"
            className="btn"
            data-conflict-btn="keep"
            onClick={() => onResolveConflict(pane.id, "keep")}
          >
            保留我的修改
          </button>
        </div>
      )}

      <div
        className="pane-body"
        ref={bodyRef}
        onScroll={handleBodyScroll}
        style={{
          overflow:
            realDoc &&
            effectiveMode === "preview" &&
            (realDoc.fileType === "pdf" ||
              realDoc.fileType === "img" ||
              realDoc.fileType === "html")
              ? "hidden"
              : undefined,
        }}
      >
        {!hasContent ? (
          <div className="empty">
            <div>
              空栏位
              <br />
              {IS_WINDOWS
                ? kb("按 ⌘O 打开文件，或直接把笔记从文件资源管理器 / 左侧列表拖进来")
                : "按 ⌘O 打开文件，或直接把笔记从 Finder / 左侧列表拖进来"}
            </div>
            <button
              type="button"
              className="btn"
              onClick={() => onOpenFileDialog(pane.id)}
            >
              {IS_WINDOWS ? "打开文件…" : "打开文件…（⌘O）"}
            </button>
          </div>
        ) : effectiveMode === "edit" && realDoc && canEdit ? (
          <textarea
            ref={editorRef}
            className="editor"
            value={pane.draftContent ?? realDoc.content}
            onChange={(e) => onChangeDraft(pane.id, e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Tab") {
                e.preventDefault();
                const target = e.currentTarget;
                const start = target.selectionStart;
                const end = target.selectionEnd;
                const cur = target.value;
                const indent = " ".repeat(tabSize);
                const nextVal = `${cur.slice(0, start)}${indent}${cur.slice(end)}`;
                onChangeDraft(pane.id, nextVal);
                window.requestAnimationFrame(() => {
                  target.selectionStart = target.selectionEnd =
                    start + tabSize;
                });
              }
            }}
            spellCheck={false}
            wrap={wrapLines ? "soft" : "off"}
            autoFocus
          />
        ) : effectiveMode === "source" && sourceText !== undefined ? (
          <pre className={`src${wrapLines ? "" : " nowrap"}`}>
            {sourceText.split("\n").map((line, idx) => (
              <div key={idx}>
                {showLineNumbers && <span className="ln">{idx + 1}</span>}
                {line}
              </div>
            ))}
          </pre>
        ) : realDoc ? (
          realDoc.fileType === "pdf" ? (
            <PdfViewer
              paneId={pane.id}
              filePath={realDoc.path}
              fileName={realDoc.name}
              pendingPage={pane.pendingPdfPage}
              followTheme={pdfFollowTheme}
              onPendingPageHandled={onPdfPageHandled}
              onOutline={onPdfOutline}
              onCurrentPageChange={onPdfPageChange}
            />
          ) : realDoc.fileType === "img" ? (
            <div className="img-viewer">
              <div className="img-toolbar">
                <button
                  type="button"
                  className="btn"
                  onClick={() =>
                    setImgZoom((z) => Math.max(0.25, Number((z - 0.25).toFixed(2))))
                  }
                >
                  −
                </button>
                <span>{Math.round(imgZoom * 100)}%</span>
                <button
                  type="button"
                  className="btn"
                  onClick={() =>
                    setImgZoom((z) => Math.min(4, Number((z + 0.25).toFixed(2))))
                  }
                >
                  ＋
                </button>
                <button
                  type="button"
                  className="btn"
                  onClick={() => setImgZoom(1)}
                >
                  适应
                </button>
                <span className="spacer" />
                <span>图片只读查看</span>
              </div>
              <div className="img-stage">
                <img
                  src={realDoc.mediaSrc}
                  alt={realDoc.name}
                  style={{ transform: `scale(${imgZoom})` }}
                />
              </div>
            </div>
          ) : realDoc.fileType === "html" ? (
            <iframe
              className="html-sandbox-frame"
              sandbox=""
              srcDoc={realDoc.content}
              title={realDoc.name}
            />
          ) : realDoc.fileType === "code" ? (
            <div className="code-preview" onClick={handlePreviewClick}>
              <div dangerouslySetInnerHTML={{ __html: realDoc.renderedHtml }} />
            </div>
          ) : (
            <div
              className="md"
              ref={mdRef}
              onClick={handlePreviewClick}
              onDoubleClick={handlePreviewDoubleClick}
            >
              {showProperties && realDoc.properties.length > 0 && (
                <div className="frontmatter-bar">
                  {realDoc.properties.map((prop) => (
                    <span key={prop.key} className="fm-item">
                      <span className="fm-key">{prop.key}:</span>
                      <span>{prop.value}</span>
                    </span>
                  ))}
                </div>
              )}
              <div dangerouslySetInnerHTML={{ __html: realDoc.renderedHtml }} />
            </div>
          )
        ) : (
          renderMockPreview(
            mockFile!,
            (name, openInNewPane) =>
              onSelectMockFile(name, openInNewPane, pane.id),
            onShowToast,
          )
        )}
      </div>

      {lightbox && (
        <ImageLightbox
          src={lightbox.src}
          alt={lightbox.alt}
          onClose={() => setLightbox(null)}
        />
      )}

      {/* Windows 的字数在底部状态栏里 */}
      {!IS_WINDOWS && statsText && effectiveMode === "preview" && (
        <div className="doc-stats" aria-label="字数和阅读时间">
          {statsText}
        </div>
      )}

      {dropZone ? (
        <div className={`drop-ov ${dropZone} ${dropDir}`}>
          <div className="z">
            {dropZone === "here"
              ? "在这一栏打开"
              : dropZone === "before"
                ? dropDir === "row"
                  ? "在左边新开一栏"
                  : "在上面新开一栏"
                : dropDir === "row"
                  ? "在右边新开一栏"
                  : "在下面新开一栏"}
          </div>
        </div>
      ) : (
        isReorderTarget && (
          <div className="drop-ov here reorder">
            <div className="z">放到这里</div>
          </div>
        )
      )}
    </section>
  );
}
