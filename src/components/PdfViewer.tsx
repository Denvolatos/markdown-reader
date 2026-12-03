import { useCallback, useEffect, useRef, useState } from "react";
import { readFile } from "@tauri-apps/plugin-fs";
import * as pdfjsLib from "pdfjs-dist";
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

interface PdfViewerProps {
  filePath: string;
  fileName: string;
}

const MIN_ZOOM = 0.5;
const MAX_ZOOM = 2.5;
const ZOOM_STEP = 0.2;

export function PdfViewer({ filePath, fileName }: PdfViewerProps) {
  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [currentPage, setCurrentPage] = useState(1);
  const [pageInput, setPageInput] = useState("1");
  const [zoom, setZoom] = useState(1);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState("");
  const [matchedPages, setMatchedPages] = useState<number[]>([]);
  const [activeMatchIdx, setActiveMatchIdx] = useState(0);

  const containerRef = useRef<HTMLDivElement>(null);
  const pageWrapsRef = useRef<Record<number, HTMLDivElement | null>>({});
  const canvasRefs = useRef<Record<number, HTMLCanvasElement | null>>({});
  const pageTextsRef = useRef<Record<number, string>>({});
  const renderTasksRef = useRef<Array<{ cancel?: () => void }>>([]);

  // 1. 加载本地 PDF 二进制（只读）
  useEffect(() => {
    let disposed = false;
    let activeTask: pdfjsLib.PDFDocumentLoadingTask | null = null;

    setLoading(true);
    setErrorMsg(null);
    setPdfDoc(null);
    setNumPages(0);
    setCurrentPage(1);
    setPageInput("1");
    setMatchedPages([]);
    setActiveMatchIdx(0);
    pageTextsRef.current = {};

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
        setPdfDoc(doc);
        setNumPages(doc.numPages);
        setLoading(false);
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

  // 2. 按当前缩放比渲染全部页面到 Canvas
  useEffect(() => {
    if (!pdfDoc || numPages <= 0) return;
    let cancelled = false;
    renderTasksRef.current = [];

    const renderAll = async () => {
      const dpr = window.devicePixelRatio || 1;
      for (let pageNo = 1; pageNo <= numPages; pageNo += 1) {
        if (cancelled) return;
        const canvas = canvasRefs.current[pageNo];
        if (!canvas) continue;
        try {
          const page = await pdfDoc.getPage(pageNo);
          if (cancelled) return;
          const viewport = page.getViewport({ scale: zoom * 1.2 });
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
    };
  }, [pdfDoc, numPages, zoom]);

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
    if (!container || numPages <= 0) return;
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
    setZoom(clamped);
  };

  const activeMatchedPage =
    matchedPages.length > 0 ? matchedPages[activeMatchIdx] : null;

  return (
    <div
      className="pdf-viewer"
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
        className="pdf-pages"
        ref={containerRef}
        onScroll={handleScrollPages}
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
            return (
              <div
                key={pageNo}
                ref={(el) => {
                  pageWrapsRef.current[pageNo] = el;
                }}
                className="pdf-canvas-wrap"
              >
                <canvas
                  ref={(el) => {
                    canvasRefs.current[pageNo] = el;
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
