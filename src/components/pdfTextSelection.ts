/**
 * PDF 文字层的选字辅助：让拖动选字在空白处不乱跳、高亮干净。
 *
 * 照搬 pdf.js 官方阅读器 TextLayerBuilder（pdfjs-dist 6.5.438 的 web/pdf_viewer.mjs）里
 * 管选字的那部分：每页文字层末尾垫一个 .endOfContent「底板」，拖选时铺满整页，
 * 鼠标拖到空白处就落在底板上；在 Safari / WebKit（Mac 上的网页引擎）里还会把底板
 * 挪到选区端点旁边，选区边界才稳。拷贝时去掉看不见的空字符。
 * 没有直接引入 pdf_viewer.mjs：它有三十多万字节，还要求先把 pdfjsLib 挂到全局。
 *
 * Copyright 2022 Mozilla Foundation
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at http://www.apache.org/licenses/LICENSE-2.0
 * Unless required by applicable law or agreed to in writing, software distributed
 * under the License is distributed on an "AS IS" BASIS, WITHOUT WARRANTIES OR
 * CONDITIONS OF ANY KIND, either express or implied.
 */
import { normalizeUnicode } from "pdfjs-dist";

/** 文字层 → 它的底板 */
const textLayers = new Map<HTMLElement, HTMLElement>();
let selectionChangeAC: AbortController | null = null;

const InvisibleCharsRegExp = /[\x00-\x1F]/g;
function removeNullCharacters(str: string): string {
  if (!InvisibleCharsRegExp.test(str)) return str;
  InvisibleCharsRegExp.lastIndex = 0;
  return str.replace(/\x00/g, "");
}

function reset(end: HTMLElement, textLayer: HTMLElement) {
  textLayer.append(end);
  end.style.width = "";
  end.style.height = "";
  end.style.userSelect = "";
  textLayer.classList.remove("selecting");
}

function enableGlobalSelectionListener() {
  if (selectionChangeAC) return;
  selectionChangeAC = new AbortController();
  const { signal } = selectionChangeAC;

  let isPointerDown = false;
  document.addEventListener(
    "pointerdown",
    () => {
      isPointerDown = true;
    },
    { signal },
  );
  document.addEventListener(
    "pointerup",
    () => {
      isPointerDown = false;
      textLayers.forEach(reset);
    },
    { signal },
  );
  window.addEventListener(
    "blur",
    () => {
      isPointerDown = false;
      textLayers.forEach(reset);
    },
    { signal },
  );
  document.addEventListener(
    "keyup",
    () => {
      if (!isPointerDown) textLayers.forEach(reset);
    },
    { signal },
  );

  let isFirefoxOrModernChromium: boolean | undefined;
  let prevRange: Range | undefined;
  document.addEventListener(
    "selectionchange",
    () => {
      const selection = document.getSelection();
      if (!selection || selection.rangeCount === 0) {
        textLayers.forEach(reset);
        return;
      }

      // 选区碰到的文字层标上 selecting（底板铺满整页），其余的收回
      const activeTextLayers = new Set<HTMLElement>();
      for (let i = 0; i < selection.rangeCount; i++) {
        const range = selection.getRangeAt(i);
        if (range.collapsed && !isPointerDown) continue;
        for (const textLayerDiv of textLayers.keys()) {
          if (!activeTextLayers.has(textLayerDiv) && range.intersectsNode(textLayerDiv)) {
            activeTextLayers.add(textLayerDiv);
          }
        }
      }
      for (const [textLayerDiv, endDiv] of textLayers) {
        if (activeTextLayers.has(textLayerDiv)) {
          textLayerDiv.classList.add("selecting");
        } else {
          reset(endDiv, textLayerDiv);
        }
      }

      // Firefox 和新版 Chromium（Windows 的 WebView2）不需要下面的处理；
      // Safari / WebKit 需要把底板挪到选区正在变化的那一端旁边
      if (isFirefoxOrModernChromium === undefined) {
        const first = textLayers.values().next().value;
        isFirefoxOrModernChromium =
          !!first && getComputedStyle(first).getPropertyValue("-moz-user-select") === "none";
        if (!isFirefoxOrModernChromium) {
          const uaData = (
            navigator as Navigator & {
              userAgentData?: { brands: Array<{ brand: string; version: string }> };
            }
          ).userAgentData;
          const chromiumVersion = uaData
            ? uaData.brands.find(({ brand }) => brand === "Chromium")?.version
            : /\bChrome\/(\d+)\b/.exec(navigator.userAgent)?.[1];
          isFirefoxOrModernChromium = !!chromiumVersion && parseInt(chromiumVersion, 10) >= 148;
        }
      }
      if (isFirefoxOrModernChromium) return;

      const range = selection.getRangeAt(0);
      const modifyStart =
        !!prevRange &&
        (range.compareBoundaryPoints(Range.END_TO_END, prevRange) === 0 ||
          range.compareBoundaryPoints(Range.START_TO_END, prevRange) === 0);
      let anchor: Node | null = modifyStart ? range.startContainer : range.endContainer;
      if (anchor && anchor.nodeType === Node.TEXT_NODE) anchor = anchor.parentNode;
      if (anchor instanceof Element && anchor.classList.contains("highlight")) {
        anchor = anchor.parentNode;
      }
      if (!modifyStart && range.endOffset === 0) {
        do {
          while (anchor && !anchor.previousSibling) anchor = anchor.parentNode;
          anchor = anchor?.previousSibling ?? null;
        } while (anchor && !anchor.childNodes.length);
      }
      const parentTextLayer = anchor?.parentElement?.closest<HTMLElement>(".textLayer") ?? null;
      const endDiv = parentTextLayer ? textLayers.get(parentTextLayer) : undefined;
      if (anchor && parentTextLayer && endDiv) {
        endDiv.style.width = parentTextLayer.style.width;
        endDiv.style.height = parentTextLayer.style.height;
        endDiv.style.userSelect = "text";
        anchor.parentElement!.insertBefore(endDiv, modifyStart ? anchor : anchor.nextSibling);
      }
      prevRange = range.cloneRange();
    },
    { signal },
  );
}

/**
 * 文字层画完后调用：垫底板、接上鼠标和拷贝处理。返回的函数在这一页重画或关掉时调用。
 */
export function attachTextSelection(textLayerDiv: HTMLElement): () => void {
  const end = document.createElement("div");
  end.className = "endOfContent";
  textLayerDiv.append(end);

  const ac = new AbortController();
  textLayerDiv.addEventListener(
    "mousedown",
    () => {
      textLayerDiv.classList.add("selecting");
    },
    { signal: ac.signal },
  );
  textLayerDiv.addEventListener(
    "copy",
    (event) => {
      const selection = document.getSelection();
      if (!selection || !event.clipboardData) return;
      event.clipboardData.setData(
        "text/plain",
        removeNullCharacters(normalizeUnicode(selection.toString())),
      );
      event.preventDefault();
      event.stopPropagation();
    },
    { signal: ac.signal },
  );

  textLayers.set(textLayerDiv, end);
  enableGlobalSelectionListener();

  return () => {
    ac.abort();
    textLayers.delete(textLayerDiv);
    textLayerDiv.classList.remove("selecting");
    if (textLayers.size === 0) {
      selectionChangeAC?.abort();
      selectionChangeAC = null;
    }
  };
}
