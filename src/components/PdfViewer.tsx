import {
  CSSProperties,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { readFile } from "@tauri-apps/plugin-fs";
import * as pdfjsLib from "pdfjs-dist";
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import type { OutlineItem } from "../markdown/outline";
import { loadPdfPosition, savePdfPosition } from "../store/settingsStore";
import { attachTextSelection } from "./pdfTextSelection";

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

interface PdfOutlineNode {
  title?: string;
  dest?: string | unknown[] | null;
  items?: PdfOutlineNode[];
}

async function resolveDestPage(
  doc: pdfjsLib.PDFDocumentProxy,
  dest: PdfOutlineNode["dest"],
): Promise<number | null> {
  try {
    const resolved =
      typeof dest === "string"
        ? await doc.getDestination(dest)
        : Array.isArray(dest)
          ? dest
          : null;
    if (!Array.isArray(resolved) || resolved[0] == null) return null;
    const ref = resolved[0];
    const pageIndex =
      typeof ref === "number"
        ? ref
        : await doc.getPageIndex(
            ref as Parameters<pdfjsLib.PDFDocumentProxy["getPageIndex"]>[0],
          );
    if (!Number.isFinite(pageIndex)) return null;
    return Math.min(doc.numPages, Math.max(1, pageIndex + 1));
  } catch {
    return null;
  }
}

async function extractPdfOutline(
  doc: pdfjsLib.PDFDocumentProxy,
): Promise<OutlineItem[]> {
  try {
    const raw = (await doc.getOutline()) as PdfOutlineNode[] | null;
    if (!Array.isArray(raw) || raw.length === 0) return [];
    const items: OutlineItem[] = [];
    const walk = async (nodes: PdfOutlineNode[], level: number) => {
      for (const node of nodes) {
        const page = await resolveDestPage(doc, node.dest);
        const clampedLevel = Math.min(6, Math.max(1, level));
        const label =
          (node.title ?? "").trim() || (page ? `第 ${page} 页` : "未命名目录");
        items.push({
          level: clampedLevel,
          text: label,
          id: `pdf-ol-${items.length}`,
          page: page ?? undefined,
        });
        if (Array.isArray(node.items) && node.items.length > 0) {
          await walk(node.items, level + 1);
        }
      }
    };
    await walk(raw, 1);
    return items;
  } catch {
    return [];
  }
}

interface PdfViewerProps {
  paneId: string;
  filePath: string;
  fileName: string;
  pendingPage?: number | null;
  followTheme?: boolean;
  onPendingPageHandled?: (paneId: string) => void;
  onOutline?: (paneId: string, items: OutlineItem[]) => void;
  onCurrentPageChange?: (paneId: string, page: number) => void;
}

const MIN_ZOOM = 0.5;
const MAX_ZOOM = 2.5;
const ZOOM_STEP = 0.2;
/** 页面画到画布上时的基础放大倍数（缩放 100% 时页面 = PDF 尺寸 × 1.2） */
const BASE_SCALE = 1.2;
/** 停止缩放多久后按新尺寸重新画清晰的页面 */
const RERENDER_DELAY = 160;

export function PdfViewer({
  paneId,
  filePath,
  fileName,
  pendingPage,
  followTheme = false,
  onPendingPageHandled,
  onOutline,
  onCurrentPageChange,
}: PdfViewerProps) {
  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [pageSizes, setPageSizes] = useState<
    Record<number, { width: number; height: number }>
  >({});
  const [currentPage, setCurrentPage] = useState(1);
  const [pageInput, setPageInput] = useState("1");
  // zoom：现在显示的缩放；renderZoom：页面实际画出来的缩放。
  // 捏合 / ⌘+滚轮时先用 CSS 直接放大现有画面（跟手），停手后再按新尺寸重画。
  const [zoom, setZoom] = useState(1);
  const [renderZoom, setRenderZoom] = useState(1);
  const [panning, setPanning] = useState(false);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState("");
  const [matchedPages, setMatchedPages] = useState<number[]>([]);
  const [activeMatchIdx, setActiveMatchIdx] = useState(0);

  const containerRef = useRef<HTMLDivElement>(null);
  const pageWrapsRef = useRef<Record<number, HTMLDivElement | null>>({});
  const canvasRefs = useRef<Record<number, HTMLCanvasElement | null>>({});
  const textLayerRefs = useRef<Record<number, HTMLDivElement | null>>({});
  const textLayersRef = useRef<Array<{ cancel: () => void }>>([]);
  /** 每页选字辅助的卸载函数（重画或关掉时调用） */
  const selectionDisposersRef = useRef<Array<() => void>>([]);
  /** 缩放前鼠标所指的内容位置，缩放后据此调滚动条，让这一点留在鼠标下 */
  const zoomAnchorRef = useRef<{ x: number; y: number; cx: number; cy: number } | null>(null);
  const zoomRef = useRef(1);
  zoomRef.current = zoom;
  const hoveringRef = useRef(false);
  const spaceDownRef = useRef(false);
  const pageTextsRef = useRef<Record<number, string>>({});
  const renderTasksRef = useRef<Array<{ cancel?: () => void }>>([]);
  const pendingInitialPageRef = useRef<number | null>(null);
  const positionReadyRef = useRef(false);
  const latestPosRef = useRef<{ page: number; zoom: number }>({
    page: 1,
    zoom: 1,
  });
  const onOutlineRef = useRef(onOutline);
  onOutlineRef.current = onOutline;
  const onCurrentPageChangeRef = useRef(onCurrentPageChange);
  onCurrentPageChangeRef.current = onCurrentPageChange;
  const onPendingPageHandledRef = useRef(onPendingPageHandled);
  onPendingPageHandledRef.current = onPendingPageHandled;

  // 1. 加载本地 PDF 二进制（只读），预量每页宽高占位并恢复上次阅读页码和缩放
  useEffect(() => {
    let disposed = false;
    let activeTask: pdfjsLib.PDFDocumentLoadingTask | null = null;

    setLoading(true);
    setErrorMsg(null);
    setPdfDoc(null);
    setNumPages(0);
    setPageSizes({});
    setCurrentPage(1);
    setPageInput("1");
    setZoom(1);
    setRenderZoom(1);
    setMatchedPages([]);
    setActiveMatchIdx(0);
    pageTextsRef.current = {};
    pendingInitialPageRef.current = null;
    positionReadyRef.current = false;

    void (async () => {
      try {
        const bytes = await readFile(filePath);
        if (disposed) return;
        const loadingTask = pdfjsLib.getDocument({
          data: new Uint8Array(bytes),
        });
        activeTask = loadingTask;
        const doc = await loadingTask.promise;
        if (disposed) {
          void loadingTask.destroy();
          return;
        }

        const saved = await loadPdfPosition(filePath);
        if (disposed) return;
        const initZoom = saved
          ? Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Number(saved.zoom.toFixed(2))))
          : 1;
        const initPage = saved
          ? Math.min(doc.numPages, Math.max(1, Math.round(saved.page)))
          : 1;

        // 所有页一起量（几百页的教材按顺序量会明显变慢）
        const sizes: Record<number, { width: number; height: number }> = {};
        await Promise.all(
          Array.from({ length: doc.numPages }, async (_, idx) => {
            const p = await doc.getPage(idx + 1);
            const vp = p.getViewport({ scale: BASE_SCALE });
            sizes[idx + 1] = { width: vp.width, height: vp.height };
          }),
        );
        if (disposed) return;

        latestPosRef.current = { page: initPage, zoom: initZoom };
        pendingInitialPageRef.current = initPage > 1 ? initPage : null;
        zoomRef.current = initZoom;
        setPageSizes(sizes);
        setZoom(initZoom);
        setRenderZoom(initZoom);
        setCurrentPage(initPage);
        setPageInput(String(initPage));
        setPdfDoc(doc);
        setNumPages(doc.numPages);
        setLoading(false);

        const outlineItems = await extractPdfOutline(doc);
        if (!disposed) {
          onOutlineRef.current?.(paneId, outlineItems);
        }
      } catch (err) {
        if (disposed) return;
        const msg = err instanceof Error ? err.message : String(err);
        setErrorMsg(`无法读取 PDF：${msg}`);
        setLoading(false);
      }
    })();

    return () => {
      disposed = true;
      if (activeTask && !activeTask.destroyed) {
        void activeTask.destroy();
      }
    };
  }, [filePath]);

  // 载入并占位后立刻跳到上次那页（不用平滑滚动）
  useLayoutEffect(() => {
    if (loading || numPages <= 0) return;
    const target = pendingInitialPageRef.current;
    if (target != null) {
      pendingInitialPageRef.current = null;
      const wrap = pageWrapsRef.current[target];
      if (wrap) {
        wrap.scrollIntoView({ behavior: "auto", block: "start" });
      }
    }
    const rafId = window.requestAnimationFrame(() => {
      positionReadyRef.current = true;
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [loading, numPages, filePath]);

  // 翻页或缩放停下 0.5 秒后保存阅读位置；关栏或切换文件时也存一次
  useEffect(() => {
    if (loading || numPages <= 0 || !positionReadyRef.current) return;
    latestPosRef.current = { page: currentPage, zoom };
    const timer = window.setTimeout(() => {
      void savePdfPosition(filePath, { page: currentPage, zoom });
    }, 500);
    return () => window.clearTimeout(timer);
  }, [filePath, currentPage, zoom, loading, numPages]);

  useEffect(() => {
    return () => {
      if (positionReadyRef.current) {
        void savePdfPosition(filePath, latestPosRef.current);
      }
    };
  }, [filePath]);

  // 停止缩放一会儿后，按新尺寸重画
  useEffect(() => {
    if (zoom === renderZoom) return;
    const t = window.setTimeout(() => setRenderZoom(zoom), RERENDER_DELAY);
    return () => window.clearTimeout(t);
  }, [zoom, renderZoom]);

  // 2. 按缩放比把全部页面画到 Canvas，并在上面盖一层透明文字（用来选字、拷贝）
  useEffect(() => {
    if (!pdfDoc || numPages <= 0) return;
    let cancelled = false;
    renderTasksRef.current = [];
    textLayersRef.current = [];
    selectionDisposersRef.current = [];

    const renderAll = async () => {
      const dpr = window.devicePixelRatio || 1;
      for (let pageNo = 1; pageNo <= numPages; pageNo += 1) {
        if (cancelled) return;
        const canvas = canvasRefs.current[pageNo];
        if (!canvas) continue;
        try {
          const page = await pdfDoc.getPage(pageNo);
          if (cancelled) return;
          const viewport = page.getViewport({ scale: renderZoom * BASE_SCALE });
          canvas.width = Math.max(1, Math.floor(viewport.width * dpr));
          canvas.height = Math.max(1, Math.floor(viewport.height * dpr));
          canvas.style.width = `${Math.floor(viewport.width)}px`;
          canvas.style.height = `${Math.floor(viewport.height)}px`;

          const ctx = canvas.getContext("2d");
          if (!ctx) continue;
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

          const task = page.render({
            canvasContext: ctx,
            canvas,
            viewport,
          });
          renderTasksRef.current.push(task);
          await task.promise;
          if (cancelled) return;

          const layerDiv = textLayerRefs.current[pageNo];
          if (layerDiv) {
            layerDiv.replaceChildren();
            const textLayer = new pdfjsLib.TextLayer({
              textContentSource: page.streamTextContent(),
              container: layerDiv,
              viewport,
            });
            textLayersRef.current.push(textLayer);
            await textLayer.render();
            if (cancelled) return;
            // 垫底板、接上选字和拷贝处理（照官方阅读器），拖选才不会乱跳
            selectionDisposersRef.current.push(attachTextSelection(layerDiv));
          }
        } catch {
          // 缩放切换或卸载时可能取消渲染任务
        }
      }
    };

    void renderAll();

    return () => {
      cancelled = true;
      for (const task of renderTasksRef.current) {
        try {
          task.cancel?.();
        } catch {
          // 忽略
        }
      }
      renderTasksRef.current = [];
      for (const layer of textLayersRef.current) {
        try {
          layer.cancel();
        } catch {
          // 忽略
        }
      }
      textLayersRef.current = [];
      for (const dispose of selectionDisposersRef.current) dispose();
      selectionDisposersRef.current = [];
    };
  }, [pdfDoc, numPages, renderZoom]);

  useEffect(() => {
    if (loading || numPages <= 0) return;
    onCurrentPageChangeRef.current?.(paneId, currentPage);
  }, [paneId, currentPage, loading, numPages]);

  const scrollToPage = useCallback(
    (pageNo: number) => {
      if (numPages <= 0) return;
      const clamped = Math.min(numPages, Math.max(1, pageNo));
      setCurrentPage(clamped);
      setPageInput(String(clamped));
      const wrap = pageWrapsRef.current[clamped];
      if (wrap) {
        wrap.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    },
    [numPages],
  );

  // 点击侧边栏「大纲」目录项时跳转到对应页
  useEffect(() => {
    if (pendingPage == null || loading || numPages <= 0) return;
    scrollToPage(pendingPage);
    onPendingPageHandledRef.current?.(paneId);
  }, [pendingPage, loading, numPages, paneId, scrollToPage]);

  // 3. 跨页提取纯文本并搜关键字
  useEffect(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!pdfDoc || !q) {
      setMatchedPages([]);
      setActiveMatchIdx(0);
      return;
    }

    let cancelled = false;
    void (async () => {
      const hits: number[] = [];
      for (let pageNo = 1; pageNo <= pdfDoc.numPages; pageNo += 1) {
        if (cancelled) return;
        let text = pageTextsRef.current[pageNo];
        if (text === undefined) {
          try {
            const page = await pdfDoc.getPage(pageNo);
            const tc = await page.getTextContent();
            text = tc.items
              .map((item) => ("str" in item ? item.str : ""))
              .join(" ")
              .toLowerCase();
            pageTextsRef.current[pageNo] = text;
          } catch {
            text = "";
            pageTextsRef.current[pageNo] = "";
          }
        }
        if (text.includes(q)) {
          hits.push(pageNo);
        }
      }
      if (!cancelled) {
        setMatchedPages(hits);
        setActiveMatchIdx(0);
        if (hits.length > 0) {
          scrollToPage(hits[0]);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [pdfDoc, searchQuery, scrollToPage]);

  const stepSearchMatch = (delta: 1 | -1) => {
    if (matchedPages.length === 0) return;
    const nextIdx =
      (activeMatchIdx + delta + matchedPages.length) % matchedPages.length;
    setActiveMatchIdx(nextIdx);
    scrollToPage(matchedPages[nextIdx]);
  };

  const handleScrollPages = () => {
    const container = containerRef.current;
    if (!container || numPages <= 0 || !positionReadyRef.current) return;
    const topEdge = container.getBoundingClientRect().top;
    let closest = 1;
    let minDist = Infinity;
    for (let pageNo = 1; pageNo <= numPages; pageNo += 1) {
      const wrap = pageWrapsRef.current[pageNo];
      if (!wrap) continue;
      const dist = Math.abs(wrap.getBoundingClientRect().top - topEdge - 24);
      if (dist < minDist) {
        minDist = dist;
        closest = pageNo;
      }
    }
    setCurrentPage(closest);
    setPageInput(String(closest));
  };

  const changeZoom = (next: number) => {
    const clamped = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Number(next.toFixed(2))));
    const container = containerRef.current;
    const prev = zoomRef.current;
    if (container && Math.abs(clamped - prev) >= 0.001) {
      const x = container.clientWidth / 2;
      const y = 24;
      zoomAnchorRef.current = {
        x,
        y,
        cx: (container.scrollLeft + x) / prev,
        cy: (container.scrollTop + y) / prev,
      };
    }
    setZoom(clamped);
  };

  // 缩放后把鼠标所指的那一点留在鼠标下
  useLayoutEffect(() => {
    const anchor = zoomAnchorRef.current;
    const container = containerRef.current;
    if (!anchor || !container) return;
    zoomAnchorRef.current = null;
    container.scrollLeft = anchor.cx * zoom - anchor.x;
    container.scrollTop = anchor.cy * zoom - anchor.y;
  }, [zoom]);

  // 照 Mac「预览」：⌘+滚轮、触摸板两指捏合（浏览器里表现为带 ctrlKey 的滚轮）缩放；
  // 普通滚轮和两指滑动照常翻页
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const zoomAt = (next: number, clientX: number, clientY: number) => {
      const prev = zoomRef.current;
      const clamped = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, next));
      if (Math.abs(clamped - prev) < 0.001) return;
      const rect = container.getBoundingClientRect();
      const x = clientX - rect.left;
      const y = clientY - rect.top;
      zoomAnchorRef.current = {
        x,
        y,
        cx: (container.scrollLeft + x) / prev,
        cy: (container.scrollTop + y) / prev,
      };
      zoomRef.current = clamped;
      setZoom(clamped);
    };

    let gestureActive = false;
    let gestureStartZoom = 1;

    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      if (gestureActive) return; // 同一次捏合已经由手势事件处理
      // 捏合的 deltaY 很小且连续；⌘+鼠标滚轮一格大约 ±100
      const factor = Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.002));
      zoomAt(zoomRef.current * factor, e.clientX, e.clientY);
    };

    // Mac 上的 WebKit 把触摸板捏合发成自己的手势事件（e.scale 是相对开始时的倍数）
    type GestureLike = Event & { scale: number; clientX: number; clientY: number };
    const onGestureStart = (e: Event) => {
      e.preventDefault();
      gestureActive = true;
      gestureStartZoom = zoomRef.current;
    };
    const onGestureChange = (e: Event) => {
      e.preventDefault();
      const g = e as GestureLike;
      zoomAt(gestureStartZoom * g.scale, g.clientX, g.clientY);
    };
    const onGestureEnd = (e: Event) => {
      e.preventDefault();
      gestureActive = false;
    };

    container.addEventListener("wheel", onWheel, { passive: false });
    container.addEventListener("gesturestart", onGestureStart, { passive: false });
    container.addEventListener("gesturechange", onGestureChange, { passive: false });
    container.addEventListener("gestureend", onGestureEnd, { passive: false });
    return () => {
      container.removeEventListener("wheel", onWheel);
      container.removeEventListener("gesturestart", onGestureStart);
      container.removeEventListener("gesturechange", onGestureChange);
      container.removeEventListener("gestureend", onGestureEnd);
    };
  }, [loading]);

  // 照 Mac「预览」：按住空格再拖动 = 移动页面；平时拖动 = 选字
  useEffect(() => {
    const isTyping = (t: EventTarget | null) =>
      t instanceof HTMLElement && !!t.closest("input, textarea, [contenteditable='true']");
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code !== "Space" || !hoveringRef.current || isTyping(e.target)) return;
      e.preventDefault();
      if (!spaceDownRef.current) {
        spaceDownRef.current = true;
        setPanning(true);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code !== "Space") return;
      spaceDownRef.current = false;
      setPanning(false);
    };
    const onBlur = () => {
      spaceDownRef.current = false;
      setPanning(false);
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
    };
  }, []);

  const handlePanMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    const container = containerRef.current;
    if (!spaceDownRef.current || !container || e.button !== 0) return;
    e.preventDefault();
    window.getSelection()?.removeAllRanges();
    const startX = e.clientX;
    const startY = e.clientY;
    const startLeft = container.scrollLeft;
    const startTop = container.scrollTop;
    container.classList.add("grabbing");
    const onMove = (ev: MouseEvent) => {
      container.scrollLeft = startLeft - (ev.clientX - startX);
      container.scrollTop = startTop - (ev.clientY - startY);
    };
    const onUp = () => {
      container.classList.remove("grabbing");
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const pageStyle = {
    zoom: zoom / renderZoom,
    "--total-scale-factor": renderZoom * BASE_SCALE,
    "--scale-round-x": "1px",
    "--scale-round-y": "1px",
  } as CSSProperties;

  const activeMatchedPage =
    matchedPages.length > 0 ? matchedPages[activeMatchIdx] : null;

  return (
    <div
      className={`pdf-viewer${followTheme ? " pdf-follow-theme" : ""}`}
      data-pdf-pages={numPages}
      data-pdf-current-page={currentPage}
      data-pdf-zoom={zoom.toFixed(2)}
      data-pdf-matches={matchedPages.length}
      aria-label={`PDF 只读查看器：${fileName}`}
    >
      <div className="pdf-toolbar">
        <button
          type="button"
          className="tbtn"
          data-pdf-action="prev"
          disabled={currentPage <= 1 || numPages === 0}
          onClick={() => scrollToPage(currentPage - 1)}
          title="上一页"
        >
          ‹
        </button>
        <input
          type="text"
          className="pdf-page-input"
          value={pageInput}
          aria-label="当前页码"
          onChange={(e) => setPageInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              const parsed = Number.parseInt(pageInput, 10);
              if (Number.isFinite(parsed)) scrollToPage(parsed);
            }
          }}
          onBlur={() => {
            const parsed = Number.parseInt(pageInput, 10);
            if (Number.isFinite(parsed)) scrollToPage(parsed);
            else setPageInput(String(currentPage));
          }}
        />
        <span>/ {numPages || "—"}</span>
        <button
          type="button"
          className="tbtn"
          data-pdf-action="next"
          disabled={currentPage >= numPages || numPages === 0}
          onClick={() => scrollToPage(currentPage + 1)}
          title="下一页"
        >
          ›
        </button>

        <button
          type="button"
          className="tbtn"
          data-pdf-action="zoom-out"
          disabled={zoom <= MIN_ZOOM}
          onClick={() => changeZoom(zoom - ZOOM_STEP)}
          title="缩小"
        >
          −
        </button>
        <span>{Math.round(zoom * 100)}%</span>
        <button
          type="button"
          className="tbtn"
          data-pdf-action="zoom-in"
          disabled={zoom >= MAX_ZOOM}
          onClick={() => changeZoom(zoom + ZOOM_STEP)}
          title="放大"
        >
          ＋
        </button>
        <button
          type="button"
          className="tbtn"
          data-pdf-action="zoom-reset"
          onClick={() => changeZoom(1)}
          title="恢复实际大小"
        >
          100%
        </button>

        <span className="spacer" />

        <div className="pdf-search-box">
          <input
            type="text"
            value={searchQuery}
            placeholder="搜 PDF 文字…"
            aria-label="搜索 PDF 文字"
            onChange={(e) => setSearchQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                stepSearchMatch(e.shiftKey ? -1 : 1);
              }
            }}
          />
          {searchQuery.trim() !== "" && (
            <>
              <span className="pdf-search-count">
                {matchedPages.length === 0
                  ? "0 处"
                  : `${activeMatchIdx + 1} / ${matchedPages.length} 页`}
              </span>
              <button
                type="button"
                className="tbtn"
                disabled={matchedPages.length === 0}
                onClick={() => stepSearchMatch(-1)}
                title="上一处"
              >
                ↑
              </button>
              <button
                type="button"
                className="tbtn"
                disabled={matchedPages.length === 0}
                onClick={() => stepSearchMatch(1)}
                title="下一处"
              >
                ↓
              </button>
            </>
          )}
        </div>
      </div>

      <div
        className={`pdf-pages${panning ? " panning" : ""}`}
        ref={containerRef}
        onScroll={handleScrollPages}
        onMouseEnter={() => {
          hoveringRef.current = true;
        }}
        onMouseLeave={() => {
          hoveringRef.current = false;
        }}
        onMouseDown={handlePanMouseDown}
      >
        {loading ? (
          <div className="pdf-status">正在载入 PDF…</div>
        ) : errorMsg ? (
          <div className="pdf-status">{errorMsg}</div>
        ) : (
          Array.from({ length: numPages }, (_, idx) => {
            const pageNo = idx + 1;
            const isMatched = matchedPages.includes(pageNo);
            const isActiveHit = activeMatchedPage === pageNo;
            const sz = pageSizes[pageNo];
            const placeholderStyle = sz
              ? {
                  width: `${Math.floor(sz.width * renderZoom)}px`,
                  height: `${Math.floor(sz.height * renderZoom)}px`,
                }
              : undefined;
            return (
              <div
                key={pageNo}
                ref={(el) => {
                  pageWrapsRef.current[pageNo] = el;
                }}
                className="pdf-canvas-wrap"
                style={pageStyle}
              >
                <canvas
                  style={placeholderStyle}
                  ref={(el) => {
                    canvasRefs.current[pageNo] = el;
                  }}
                />
                <div
                  className="textLayer"
                  ref={(el) => {
                    textLayerRefs.current[pageNo] = el;
                  }}
                />
                {isMatched && (
                  <span className={`pdf-hit-tag${isActiveHit ? " active" : ""}`}>
                    命中「{searchQuery.trim()}」
                  </span>
                )}
                <span className="pdf-page-badge">第 {pageNo} 页</span>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
