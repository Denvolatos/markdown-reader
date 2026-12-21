/**
 * 开发模式的自动化测试通道：只在 `tauri dev` 下启用，发布版自动剔除。
 * 外部通过 POST http://localhost:1420/__dev_test 发命令（见 vite.config.ts），
 * 这里在页面里执行并把界面状态回传。
 */
import type { AppUpdateController } from "../hooks/useAppUpdate";
import { invoke } from "@tauri-apps/api/core";
import type { Dispatch, MutableRefObject, RefObject, SetStateAction } from "react";
import { useEffect } from "react";
import type { UnsavedChoice } from "../components/UnsavedModal";
import {
  IS_MACOS,
  isPaneDirty,
  type DetachedPaneInit,
  type NativeDragPayload,
} from "../app/helpers";
import { basename } from "../markdown/pathUtils";
import type {
  AppSettings,
  ClosedPaneRecord,
  DropTarget,
  FolderIndex,
  LayoutMode,
  PaneMode,
  PaneState,
  RealDocument,
  ResolvedTheme,
} from "../types";

/** App 每次渲染时交给测试通道的状态快照和操作函数 */
export interface DevBridgeSnapshot {
  panes: PaneState[];
  activeId: string;
  layout: LayoutMode;
  sizes: number[];
  closedPanes: ClosedPaneRecord[];
  settings: AppSettings;
  fontSize: number;
  resolvedTheme: ResolvedTheme;
  workspaceLoaded: boolean;
  folderIndex: FolderIndex | null;
  unsavedPrompt: {
    title: string;
    message: string;
    resolve: (choice: UnsavedChoice) => void;
  } | null;
  addEmptyPane: () => void;
  openRealFileInPane: (
    filePath: string,
    options?: {
      targetPaneId?: string;
      openInNewPane?: boolean;
      insertAfterPaneId?: string;
      insertBeforePaneId?: string;
      heading?: string;
      pushHistory?: boolean;
    },
  ) => Promise<unknown>;
  openRealFolder: (dirPath: string) => Promise<unknown>;
  applyDroppedPaths: (paths: string[], target: DropTarget | null) => Promise<unknown>;
  handleNativeDropEvent: (payload: NativeDragPayload) => Promise<DropTarget | null>;
  setPaneMode: (paneId: string, mode: PaneMode) => Promise<unknown>;
  setLayout: Dispatch<SetStateAction<LayoutMode>>;
  setSizes: Dispatch<SetStateAction<number[]>>;
  closePane: (paneId: string) => Promise<unknown>;
  reopenClosedPane: () => Promise<unknown>;
  updateSettings: (patch: Partial<AppSettings>) => void;
  dispatchAction: (actionId: string) => void;
  setSettingsOpen: Dispatch<SetStateAction<boolean>>;
  handleChangeDraft: (paneId: string, nextDraft: string) => void;
  savePaneEdit: (paneId: string, opts?: { silent?: boolean }) => Promise<boolean>;
  discardPaneEdit: (paneId: string) => void;
  resolveConflict: (paneId: string, choice: "external" | "keep") => Promise<unknown>;
  handleUnsavedChoice: (choice: UnsavedChoice) => void;
  appUpdate: AppUpdateController;
}

export interface DevBridgeDeps {
  devBridgeRef: MutableRefObject<DevBridgeSnapshot | null>;
  isDetachedWindow: boolean;
  loadRealDocument: (filePath: string) => Promise<RealDocument>;
  panesRef: MutableRefObject<PaneState[]>;
  activeIdRef: MutableRefObject<string>;
  sizesRef: MutableRefObject<number[]>;
  splitContainerRef: RefObject<HTMLDivElement | null>;
  sidebarDragRef: MutableRefObject<
    { kind: "mock"; name: string } | { kind: "real"; path: string } | null
  >;
  setPanes: Dispatch<SetStateAction<PaneState[]>>;
  setActiveId: Dispatch<SetStateAction<string>>;
  setSizes: Dispatch<SetStateAction<number[]>>;
  setSidebarHidden: Dispatch<SetStateAction<boolean>>;
}

export function useDevBridge({
  devBridgeRef,
  isDetachedWindow,
  loadRealDocument,
  panesRef,
  activeIdRef,
  sizesRef,
  splitContainerRef,
  sidebarDragRef,
  setPanes,
  setActiveId,
  setSizes,
  setSidebarHidden,
}: DevBridgeDeps): void {
  // 拆出来的独立窗口只认一个指令：让自己变成「有未保存的修改」，其余指令都由主窗口处理
  useEffect(() => {
    if (!import.meta.env.DEV || !import.meta.hot || !isDetachedWindow) return;
    const hot = import.meta.hot;
    const handler = async (payload: { id: string; cmd?: Record<string, unknown> }) => {
      if (payload.cmd?.op !== "detached_set_draft") return;
      const snap = devBridgeRef.current;
      const pane = snap?.panes[0];
      if (snap && pane) {
        await snap.setPaneMode(pane.id, "edit");
        await new Promise((r) => window.setTimeout(r, 150));
        snap.handleChangeDraft(pane.id, String(payload.cmd.content ?? ""));
        await new Promise((r) => window.setTimeout(r, 150));
      }
      const after = devBridgeRef.current?.panes[0];
      hot.send("md-reader:test-res", {
        id: payload.id,
        ok: true,
        data: { name: after?.doc?.name ?? null, dirty: !!after && isPaneDirty(after) },
      });
    };
    hot.on("md-reader:test-cmd", handler);
    return () => hot.off("md-reader:test-cmd", handler);
  }, [devBridgeRef, isDetachedWindow]);

  useEffect(() => {
    if (!import.meta.env.DEV || !import.meta.hot || isDetachedWindow) return;
    const hot = import.meta.hot;

    const handler = async (payload: {
      id: string;
      action: string;
      filename?: string;
      ratio?: number;
      probe?: string;
      settingsPatch?: Partial<AppSettings>;
      zoom?: string;
      query?: string;
      cmd?: Record<string, unknown>;
      repoRoot?: string;
    }) => {
      const snap = devBridgeRef.current;
      try {
        if (payload.action === "multipane_cmd") {
          const cmd = payload.cmd ?? {};
          const op = String(cmd.op ?? "");
          if (op === "detached_set_draft") return;
          let resolvedTarget: DropTarget | null = null;
          let dragMidState: {
            hasDraggingPane: boolean;
            hasReorderOverlay: boolean;
            hasCardGhost: boolean;
            detachReady: boolean;
            ghostTitle: string | null;
            selectionText: string;
          } | null = null;
          let narrowCheck: {
            paneWidth: number;
            buttons: Array<{ text: string; right: number; clipped: boolean }>;
            allInside: boolean;
          } | null = null;
          let windowLabels: string[] | null = null;
          /** click_in_pane 的结果：点了什么、点之前和之后这一栏滚到哪 */
          let clickResult: {
            found: boolean;
            beforeTop: number;
            afterTop: number;
            text: string;
          } | null = null;

          if (op === "open_files_in_panes") {
            const items = Array.isArray(cmd.items)
              ? (cmd.items as Array<{ filename: string; mode: PaneMode }>)
              : [];
            const docs = await Promise.all(
              items.map(async (item) => {
                // 测试笔记在仓库里，仓库位置由开发服务器告诉网页（Mac 和 Windows 各不相同）
                const path = `${payload.repoRoot ?? ""}/测试笔记/${item.filename}`;
                const doc = await loadRealDocument(path);
                return { doc, mode: item.mode, path };
              }),
            );
            const built: PaneState[] = docs.map((d, idx) => ({
              id: `pane-test-${idx + 1}`,
              doc: d.doc,
              mockFileName: null,
              mode:
                d.doc.fileType === "txt"
                  ? "source"
                  : d.doc.fileType === "pdf" || d.doc.fileType === "img"
                    ? "preview"
                    : d.mode,
              scrollRatio: 0,
              pendingHeading: null,
              refreshFlash: false,
              history: [d.path],
              historyIdx: 0,
            }));
            const builtSizes = built.map(() => 1);
            const builtActive = built[0]?.id ?? "";
            panesRef.current = built;
            sizesRef.current = builtSizes;
            activeIdRef.current = builtActive;
            setPanes(built);
            setSizes(builtSizes);
            if (built[0]) setActiveId(built[0].id);
            await new Promise((r) => window.setTimeout(r, 80));
          } else if (op === "add_empty_pane") {
            snap?.addEmptyPane();
            await new Promise((r) => window.setTimeout(r, 60));
          } else if (op === "set_layout") {
            snap?.setLayout((cmd.layout as LayoutMode) ?? "row");
            await new Promise((r) => window.setTimeout(r, 60));
          } else if (op === "set_sizes") {
            const nextSizes = Array.isArray(cmd.sizes)
              ? (cmd.sizes as number[])
              : [];
            snap?.setSizes(nextSizes);
            await new Promise((r) => window.setTimeout(r, 60));
          } else if (op === "simulate_drop") {
            const paths = Array.isArray(cmd.paths)
              ? (cmd.paths as string[])
              : [];
            const targetIdx =
              typeof cmd.targetIndex === "number" ? cmd.targetIndex : 0;
            const zone = (cmd.zone as "here" | "before" | "new" | "empty") ?? "here";
            const targetPane = snap?.panes[targetIdx] ?? null;
            await snap?.applyDroppedPaths(paths, {
              targetPaneId: targetPane?.id ?? null,
              zone,
              dir: snap?.layout === "col" ? "col" : "row",
            });
            await new Promise((r) => window.setTimeout(r, 80));
          } else if (op === "simulate_native_drop") {
            const pos =
              (cmd.position as { x: number; y: number } | undefined) ?? {
                x: 0,
                y: 0,
              };
            const paths = Array.isArray(cmd.paths)
              ? (cmd.paths as string[])
              : [];
            if (typeof cmd.mockDragName === "string" && cmd.mockDragName) {
              sidebarDragRef.current = {
                kind: "mock",
                name: cmd.mockDragName,
              };
            }
            if (typeof cmd.realDragPath === "string" && cmd.realDragPath) {
              sidebarDragRef.current = {
                kind: "real",
                path: cmd.realDragPath,
              };
            }
            resolvedTarget =
              (await snap?.handleNativeDropEvent({
                type: "drop",
                paths,
                position: pos,
              })) ?? null;
            await new Promise((r) => window.setTimeout(r, 80));
          } else if (op === "close_pane_at") {
            const idx = typeof cmd.index === "number" ? cmd.index : 0;
            const target = snap?.panes[idx];
            if (target) void snap?.closePane(target.id);
            await new Promise((r) => window.setTimeout(r, 60));
          } else if (op === "set_editor_draft") {
            const idx = typeof cmd.index === "number" ? cmd.index : 0;
            const text = String(cmd.content ?? "");
            const target = snap?.panes[idx];
            if (target) snap?.handleChangeDraft(target.id, text);
            await new Promise((r) => window.setTimeout(r, 60));
          } else if (op === "click_edit_action") {
            const idx = typeof cmd.index === "number" ? cmd.index : 0;
            const kind = String(cmd.kind ?? "");
            const target = snap?.panes[idx];
            if (kind === "save" && target) {
              await snap?.savePaneEdit(target.id);
            } else if (kind === "discard" && target) {
              snap?.discardPaneEdit(target.id);
            } else if (kind === "use_external" && target) {
              await snap?.resolveConflict(target.id, "external");
            } else if (kind === "keep_mine" && target) {
              await snap?.resolveConflict(target.id, "keep");
            } else if (kind === "modal_save") {
              snap?.handleUnsavedChoice("save");
            } else if (kind === "modal_discard") {
              snap?.handleUnsavedChoice("discard");
            } else if (kind === "modal_cancel") {
              snap?.handleUnsavedChoice("cancel");
            }
            await new Promise((r) => window.setTimeout(r, 80));
          } else if (op === "reopen_closed") {
            await snap?.reopenClosedPane();
            await new Promise((r) => window.setTimeout(r, 80));
          } else if (op === "simulate_pane_drag") {
            const fromIndex =
              typeof cmd.fromIndex === "number" ? cmd.fromIndex : 0;
            const toIndex = typeof cmd.toIndex === "number" ? cmd.toIndex : 1;
            const paneEls = document.querySelectorAll<HTMLElement>(
              ".pane[data-pane-id]",
            );
            const fromEl = paneEls[fromIndex];
            const toEl = paneEls[toIndex];
            const headEl = fromEl?.querySelector<HTMLElement>(".pane-head");
            if (fromEl && toEl && headEl) {
              const hr = headEl.getBoundingClientRect();
              const tr = toEl.getBoundingClientRect();
              const sx = Math.round(hr.left + hr.width * 0.35);
              const sy = Math.round(hr.top + hr.height * 0.5);
              const tx = Math.round(tr.left + tr.width * 0.5);
              const ty = Math.round(tr.top + tr.height * 0.5);
              headEl.dispatchEvent(
                new MouseEvent("mousedown", {
                  bubbles: true,
                  cancelable: true,
                  button: 0,
                  clientX: sx,
                  clientY: sy,
                }),
              );
              await new Promise((r) => window.setTimeout(r, 30));
              window.dispatchEvent(
                new MouseEvent("mousemove", {
                  bubbles: true,
                  cancelable: true,
                  clientX: sx + 12,
                  clientY: sy,
                }),
              );
              window.dispatchEvent(
                new MouseEvent("mousemove", {
                  bubbles: true,
                  cancelable: true,
                  clientX: tx,
                  clientY: ty,
                }),
              );
              await new Promise((r) => window.setTimeout(r, 40));
              dragMidState = {
                hasDraggingPane: !!document.querySelector(".pane.dragging"),
                hasReorderOverlay: !!document.querySelector(".drop-ov.reorder"),
                hasCardGhost: !!document.querySelector(".drag-card-ghost"),
                detachReady: !!document.querySelector(".drag-card-ghost.detach-ready"),
                ghostTitle:
                  document.querySelector(".drag-card-title")?.textContent ??
                  null,
                selectionText: window.getSelection()?.toString() ?? "",
              };
              window.dispatchEvent(
                new MouseEvent("mouseup", {
                  bubbles: true,
                  cancelable: true,
                  clientX: tx,
                  clientY: ty,
                }),
              );
              await new Promise((r) => window.setTimeout(r, 60));
            }
          } else if (op === "simulate_pane_detach") {
            const idx = typeof cmd.index === "number" ? cmd.index : 0;
            const paneEls = document.querySelectorAll<HTMLElement>(
              ".pane[data-pane-id]",
            );
            const fromEl = paneEls[idx];
            const headEl = fromEl?.querySelector<HTMLElement>(".pane-head");
            if (fromEl && headEl) {
              const hr = headEl.getBoundingClientRect();
              const sx = Math.round(hr.left + hr.width * 0.35);
              const sy = Math.round(hr.top + hr.height * 0.5);
              headEl.dispatchEvent(
                new MouseEvent("mousedown", {
                  bubbles: true,
                  cancelable: true,
                  button: 0,
                  clientX: sx,
                  clientY: sy,
                }),
              );
              await new Promise((r) => window.setTimeout(r, 30));
              window.dispatchEvent(
                new MouseEvent("mousemove", {
                  bubbles: true,
                  cancelable: true,
                  clientX: sx + 12,
                  clientY: sy,
                }),
              );
              window.dispatchEvent(
                new MouseEvent("mousemove", {
                  bubbles: true,
                  cancelable: true,
                  clientX: -60,
                  clientY: sy,
                }),
              );
              await new Promise((r) => window.setTimeout(r, 40));
              dragMidState = {
                hasDraggingPane: !!document.querySelector(".pane.dragging"),
                hasReorderOverlay: !!document.querySelector(".drop-ov.reorder"),
                hasCardGhost: !!document.querySelector(".drag-card-ghost"),
                detachReady: !!document.querySelector(
                  ".drag-card-ghost.detach-ready",
                ),
                ghostTitle:
                  document.querySelector(".drag-card-title")?.textContent ??
                  null,
                selectionText: window.getSelection()?.toString() ?? "",
              };
              window.dispatchEvent(
                new MouseEvent("mouseup", {
                  bubbles: true,
                  cancelable: true,
                  clientX: -60,
                  clientY: sy,
                }),
              );
              await new Promise((r) => window.setTimeout(r, 400));
              windowLabels = await invoke<string[]>("list_window_labels").catch(
                () => [],
              );
            }
          } else if (op === "check_narrow_head") {
            const targetIdx = typeof cmd.index === "number" ? cmd.index : 0;
            const targetEl = document.querySelectorAll<HTMLElement>(
              ".pane[data-pane-id]",
            )[targetIdx];
            if (targetEl) {
              const pr = targetEl.getBoundingClientRect();
              const btns = [
                ...targetEl.querySelectorAll<HTMLButtonElement>(".pane-head button"),
              ]
                .filter((b) => {
                  const s = window.getComputedStyle(b);
                  return s.display !== "none" && s.visibility !== "hidden";
                })
                .map((b) => {
                  const br = b.getBoundingClientRect();
                  return {
                    text: (b.textContent || "").trim(),
                    right: Math.round(br.right),
                    clipped: br.right > pr.right + 0.5,
                  };
                });
              narrowCheck = {
                paneWidth: Math.round(pr.width),
                buttons: btns,
                allInside: btns.every((b) => !b.clipped),
              };
            }
          } else if (op === "close_detached_windows") {
            const labels = await invoke<string[]>("list_window_labels").catch(
              () => [],
            );
            for (const lbl of labels) {
              if (lbl !== "main") {
                await invoke("close_window_by_label", { label: lbl }).catch(
                  () => {},
                );
              }
            }
            await new Promise((r) => window.setTimeout(r, 150));
            windowLabels = await invoke<string[]>("list_window_labels").catch(
              () => [],
            );
          } else if (op === "test_merge_flow") {
            const step = String(cmd.step ?? "");
            const srcLabel = String(cmd.sourceLabel ?? "pane-win-1");
            if (step === "hover_main") {
              const rect = await invoke<[number, number, number, number] | null>(
                "get_window_screen_rect",
                { label: "main" },
              );
              if (rect) {
                const hit = await invoke<string | null>("update_merge_hover", {
                  sourceLabel: srcLabel,
                  title: String(cmd.title ?? "关联笔记.md"),
                  screenX: rect[0] + rect[2] / 2,
                  screenY: rect[1] + rect[3] / 2,
                });
                await new Promise((r) => window.setTimeout(r, 60));
                resolvedTarget = hit
                  ? { targetPaneId: hit, zone: "here", dir: "row" }
                  : null;
              }
            } else if (step === "merge_now") {
              const items = Array.isArray(cmd.panes)
                ? (cmd.panes as DetachedPaneInit[])
                : [];
              await invoke<string>("merge_panes_to_window", {
                sourceLabel: srcLabel,
                targetLabel: "main",
                panes: items,
                closeSource: true,
              });
              await new Promise((r) => window.setTimeout(r, 250));
              windowLabels = await invoke<string[]>("list_window_labels").catch(
                () => [],
              );
            }
          } else if (op === "open_folder") {
            const folderPath = String(cmd.path ?? "");
            if (folderPath && snap) {
              await snap.openRealFolder(folderPath);
              setSidebarHidden(false);
              await new Promise((r) => window.setTimeout(r, 80));
            }
          } else if (op === "dispatch_action") {
            const act = String(cmd.menuAction ?? "");
            if (act) snap?.dispatchAction(act);
            await new Promise((r) => window.setTimeout(r, 80));
          } else if (op === "app_update") {
            // 软件内更新：check 查新版本，install 下载并安装（不等它做完，用 get_ui_state 看进度）
            if (cmd.kind === "check") await snap?.appUpdate.checkNow();
            else if (cmd.kind === "install") void snap?.appUpdate.install();
            await new Promise((r) => window.setTimeout(r, 80));
          } else if (op === "click_sidebar_file") {
            const targetName = String(cmd.filename ?? "");
            const metaKey = Boolean(cmd.metaKey);
            const fileEls = [
              ...document.querySelectorAll<HTMLElement>(".tree .file[data-file-path]"),
            ];
            const found = fileEls.find(
              (el) => basename(el.dataset.filePath ?? "") === targetName,
            );
            if (found) {
              found.dispatchEvent(
                new MouseEvent("click", {
                  bubbles: true,
                  cancelable: true,
                  metaKey,
                }),
              );
              await new Promise((r) => window.setTimeout(r, 100));
            }
          } else if (op === "click_wiki_link") {
            const pIdx = typeof cmd.paneIndex === "number" ? cmd.paneIndex : 0;
            const targetSub = String(cmd.target ?? "");
            const metaKey = Boolean(cmd.metaKey);
            const paneEl = document.querySelectorAll<HTMLElement>(
              ".pane[data-pane-id]",
            )[pIdx];
            const links = [
              ...(paneEl?.querySelectorAll<HTMLAnchorElement>("a.wiki") ?? []),
            ];
            const linkEl = links.find((a) => {
              const wt = a.dataset.wikiTarget ?? "";
              const txt = a.textContent ?? "";
              return !targetSub || wt.includes(targetSub) || txt.includes(targetSub);
            });
            if (linkEl) {
              linkEl.dispatchEvent(
                new MouseEvent("click", {
                  bubbles: true,
                  cancelable: true,
                  metaKey,
                }),
              );
              await new Promise((r) => window.setTimeout(r, 120));
            }
          } else if (op === "click_in_pane") {
            // 在第 index 栏里，按 CSS 选择器找到元素并模拟点击，等滚动动画结束后报告滚动位置
            const pIdx = typeof cmd.index === "number" ? cmd.index : 0;
            const selector = String(cmd.selector ?? "");
            const paneEl = document.querySelectorAll<HTMLElement>(
              ".pane[data-pane-id]",
            )[pIdx];
            const body = paneEl?.querySelector<HTMLElement>(".pane-body");
            const el = selector ? paneEl?.querySelector<HTMLElement>(selector) : null;
            const beforeTop = body?.scrollTop ?? 0;
            if (el) {
              el.dispatchEvent(
                new MouseEvent("click", { bubbles: true, cancelable: true }),
              );
            }
            await new Promise((r) => window.setTimeout(r, 900));
            clickResult = {
              found: !!el,
              beforeTop,
              afterTop: body?.scrollTop ?? 0,
              text: el?.textContent ?? "",
            };
          } else if (op === "pdf_text_layer_probe") {
            // 看 PDF 文字层的实际结构：每个字块的位置大小、底板有没有
            const pIdx = typeof cmd.index === "number" ? cmd.index : 0;
            const pageNo = typeof cmd.page === "number" ? cmd.page : 1;
            const paneEl = document.querySelectorAll<HTMLElement>(".pane[data-pane-id]")[pIdx];
            const layer = paneEl?.querySelectorAll<HTMLElement>(".textLayer")[pageNo - 1];
            const lr = layer?.getBoundingClientRect();
            const spans = [...(layer?.querySelectorAll<HTMLElement>("span") ?? [])].slice(0, Number(cmd.limit ?? 40));
            clickResult = {
              found: !!layer,
              beforeTop: 0,
              afterTop: 0,
              text: JSON.stringify({
                layer: lr && { w: Math.round(lr.width), h: Math.round(lr.height), style: layer?.getAttribute("style") },
                endOfContent: layer?.querySelectorAll(".endOfContent").length ?? 0,
                layerUserSelect: layer ? getComputedStyle(layer).userSelect : null,
                spans: spans.map((sp) => {
                  const r = sp.getBoundingClientRect();
                  const cs = getComputedStyle(sp);
                  return {
                    t: (sp.textContent ?? "").slice(0, 24),
                    x: Math.round(r.left - (lr?.left ?? 0)),
                    y: Math.round(r.top - (lr?.top ?? 0)),
                    w: Math.round(r.width),
                    h: Math.round(r.height),
                    fs: cs.fontSize,
                    tf: cs.transform,
                    st: sp.getAttribute("style"),
                  };
                }),
              }),
            };
          } else if (op === "scroll_pane_to") {
            const pIdx = typeof cmd.index === "number" ? cmd.index : 0;
            const body = document
              .querySelectorAll<HTMLElement>(".pane[data-pane-id]")
              [pIdx]?.querySelector<HTMLElement>(".pane-body");
            if (body) body.scrollTop = typeof cmd.top === "number" ? cmd.top : 0;
            await new Promise((r) => window.setTimeout(r, 100));
          } else if (op === "set_sidebar_view") {
            const view = cmd.view === "outline" ? "outline" : "files";
            const tabIdx = view === "outline" ? 1 : 0;
            const tabBtn = document.querySelectorAll<HTMLButtonElement>(".side-tabs button")[tabIdx];
            tabBtn?.click();
            await new Promise((r) => window.setTimeout(r, 80));
          } else if (op === "click_outline_item") {
            const oIdx = typeof cmd.outlineIndex === "number" ? cmd.outlineIndex : 0;
            const itemEl = document.querySelectorAll<HTMLElement>(".outline-item")[oIdx];
            itemEl?.click();
            await new Promise((r) => window.setTimeout(r, 350));
          } else if (op === "dblclick_mermaid") {
            const pIdx = typeof cmd.index === "number" ? cmd.index : 0;
            const paneEl = document.querySelectorAll<HTMLElement>(".pane[data-pane-id]")[pIdx];
            const svgEl = paneEl?.querySelector<Element>(".mermaid-svg svg") ?? paneEl?.querySelector<Element>(".mermaid-block");
            svgEl?.dispatchEvent(
              new MouseEvent("dblclick", { bubbles: true, cancelable: true }),
            );
            await new Promise((r) => window.setTimeout(r, 150));
          } else if (op === "pdf_action") {
            const pIdx = typeof cmd.index === "number" ? cmd.index : 0;
            const kind = String(cmd.kind ?? "");
            const paneEl = document.querySelectorAll<HTMLElement>(
              ".pane[data-pane-id]",
            )[pIdx];
            if (paneEl) {
              if (kind === "zoom_in") {
                paneEl
                  .querySelector<HTMLButtonElement>('[data-pdf-action="zoom-in"]')
                  ?.click();
                await new Promise((r) => window.setTimeout(r, 200));
              } else if (kind === "next_page") {
                paneEl
                  .querySelector<HTMLButtonElement>('[data-pdf-action="next"]')
                  ?.click();
                await new Promise((r) => window.setTimeout(r, 180));
              } else if (kind === "search") {
                const inputEl = paneEl.querySelector<HTMLInputElement>(
                  ".pdf-search-box input",
                );
                if (inputEl) {
                  const setter = Object.getOwnPropertyDescriptor(
                    HTMLInputElement.prototype,
                    "value",
                  )?.set;
                  setter?.call(inputEl, String(cmd.query ?? ""));
                  inputEl.dispatchEvent(new Event("input", { bubbles: true }));
                  await new Promise((r) => window.setTimeout(r, 250));
                }
              }
            }
          }

          await new Promise((r) => window.setTimeout(r, 40));
          const latest = devBridgeRef.current!;
          const rects = [
            ...document.querySelectorAll<HTMLElement>(".pane[data-pane-id]"),
          ].map((el) => {
            const r = el.getBoundingClientRect();
            return {
              id: el.dataset.paneId,
              empty: el.dataset.paneEmpty === "true",
              left: Math.round(r.left),
              top: Math.round(r.top),
              width: Math.round(r.width),
              height: Math.round(r.height),
            };
          });
          const splitChildren = splitContainerRef.current
            ? [...splitContainerRef.current.children].map((el) => ({
                tag: el.tagName,
                cls: el.className,
                paneId: (el as HTMLElement).dataset?.paneId ?? null,
                title:
                  el.querySelector(".pane-head .name")?.textContent ?? null,
              }))
            : [];
          const toastEl = document.querySelector<HTMLElement>(".toast.show");
          const mergeOverlayEl =
            document.querySelector<HTMLElement>(".merge-drop-ov");

          const sidebarState = {
            rootTitle:
              document.querySelector<HTMLElement>(".side-head .side-title")
                ?.textContent ?? null,
            folderRootPath: latest.folderIndex?.rootPath ?? null,
            folders: [
              ...document.querySelectorAll<HTMLElement>(".tree .folder"),
            ].map((el) => (el.textContent || "").replace(/^[▸▾]\s*/, "").trim()),
            files: [
              ...document.querySelectorAll<HTMLElement>(".tree .file"),
            ].map((el) => ({
              name: el.dataset.filePath
                ? basename(el.dataset.filePath)
                : (el.querySelector(".fname")?.textContent ?? ""),
              path: el.dataset.filePath ?? null,
            })),
          };
          const wikiLinksByPane = [
            ...document.querySelectorAll<HTMLElement>(".pane[data-pane-id]"),
          ].map((paneEl) =>
            [...paneEl.querySelectorAll<HTMLAnchorElement>("a.wiki")].map(
              (a) => ({
                text: a.textContent ?? "",
                target: a.dataset.wikiTarget ?? "",
                heading: a.dataset.wikiHeading ?? "",
                exists: a.dataset.wikiExists === "true",
              }),
            ),
          );

          hot.send("md-reader:test-res", {
            id: payload.id,
            ok: true,
            data: {
              workspaceLoaded: latest.workspaceLoaded,
              layout: latest.layout,
              activeId: latest.activeId,
              sizes: latest.sizes,
              dpr: window.devicePixelRatio || 1,
              isMacOs: IS_MACOS,
              resolvedTarget,
              dragMidState,
              narrowCheck,
              clickResult,
              windowLabels,
              mergeOverlayText: mergeOverlayEl?.textContent ?? null,
              quickOpenVisible: !!document.querySelector(".quick-open"),
              unsavedModal: {
                visible: !!document.querySelector(".unsaved-dialog"),
                title:
                  document.querySelector<HTMLElement>(".unsaved-dialog .ud-title")
                    ?.textContent ?? null,
              },
              editStates: latest.panes.map((p) => {
                const el = document.querySelector<HTMLElement>(
                  `.pane[data-pane-id="${p.id}"]`,
                );
                const ta = el?.querySelector<HTMLTextAreaElement>(
                  "textarea.editor",
                );
                return {
                  id: p.id,
                  mode: p.mode,
                  isDirty: isPaneDirty(p),
                  hasEditBar: !!el?.querySelector(".edit-bar"),
                  hasConflictBar: !!el?.querySelector(".conflict-bar"),
                  hasTextarea: !!ta,
                  textareaValue: ta?.value ?? null,
                  draftContent: p.draftContent ?? null,
                  docContent: p.doc?.content ?? null,
                };
              }),
              formatStates: latest.panes.map((p) => {
                const el = document.querySelector<HTMLElement>(
                  `.pane[data-pane-id="${p.id}"]`,
                );
                const iframe = el?.querySelector<HTMLIFrameElement>(
                  "iframe.html-sandbox-frame",
                );
                const img = el?.querySelector<HTMLImageElement>(".img-stage img");
                const pdfEl = el?.querySelector<HTMLElement>(".pdf-viewer");
                return {
                  id: p.id,
                  fileType: p.doc?.fileType ?? null,
                  hljsCount:
                    el?.querySelectorAll(".hljs span[class^='hljs-']").length ?? 0,
                  imgNaturalWidth: img?.naturalWidth ?? 0,
                  htmlSandboxAttr: iframe?.getAttribute("sandbox"),
                  pdfPages: pdfEl ? Number(pdfEl.dataset.pdfPages || 0) : null,
                  pdfCurrentPage: pdfEl
                    ? Number(pdfEl.dataset.pdfCurrentPage || 0)
                    : null,
                  pdfZoom: pdfEl ? Number(pdfEl.dataset.pdfZoom || 0) : null,
                  pdfMatches: pdfEl
                    ? Number(pdfEl.dataset.pdfMatches || 0)
                    : null,
                  pdfHasCanvas: !!pdfEl?.querySelector("canvas"),
                  mermaidBlockCount: el?.querySelectorAll(".mermaid-block").length ?? 0,
                  mermaidSvgCount: el?.querySelectorAll(".mermaid-svg svg").length ?? 0,
                  mermaidErrorTexts: [...(el?.querySelectorAll(".mermaid-error") ?? [])].map(
                    (n) => n.textContent ?? "",
                  ),
                  mermaidShownSrcCount:
                    el?.querySelectorAll(".mermaid-src:not([hidden])").length ?? 0,
                  graphCalloutCount: el?.querySelectorAll(".graph-callout").length ?? 0,
                  graphOpenBtnCount:
                    el?.querySelectorAll("button[data-open-obsidian]").length ?? 0,
                  pdfFollowThemeActive: !!pdfEl?.classList.contains("pdf-follow-theme"),
                  // 这一栏滚到哪了（测「重排后会不会跳回开头」）
                  scrollTop: el?.querySelector<HTMLElement>(".pane-body")?.scrollTop ?? null,
                  scrollMax: (() => {
                    const b = el?.querySelector<HTMLElement>(".pane-body");
                    return b ? b.scrollHeight - b.clientHeight : null;
                  })(),
                };
              }),
              outlineState: {
                items: [...document.querySelectorAll<HTMLElement>(".outline-item")].map(
                  (el) => ({
                    text: el.querySelector(".outline-label")?.textContent ?? "",
                    page: el.querySelector(".outline-page")?.textContent ?? null,
                    active: el.classList.contains("on"),
                  }),
                ),
                emptyText:
                  document.querySelector<HTMLElement>(".sidebar .tree-empty")
                    ?.textContent ?? null,
              },
              sidebarState,
              wikiLinksByPane,
              closedCount: latest.closedPanes.length,
              toast: toastEl?.textContent ?? null,
              rects,
              splitChildren,
              panes: latest.panes.map((p) => ({
                id: p.id,
                name: p.doc?.name ?? p.mockFileName ?? null,
                path: p.doc?.path ?? null,
                mode: p.mode,
              })),
            },
          });
          return;
        }

        if (payload.action === "update_settings" && payload.settingsPatch) {
          snap?.updateSettings(payload.settingsPatch);
          await new Promise((r) => window.setTimeout(r, 80));
          const after = devBridgeRef.current;
          hot.send("md-reader:test-res", {
            id: payload.id,
            ok: true,
            data: { settings: after?.settings },
          });
          return;
        }

        if (payload.action === "get_ui_state") {
          const win = document.querySelector<HTMLElement>(".window");
          const firstPane = document.querySelector<HTMLElement>(".pane");
          // 窗口被挡住时 CSS 渐变会暂停，先走完再读颜色，否则读到的是切换前的旧值
          firstPane?.getAnimations().forEach((a) => a.finish());
          hot.send("md-reader:test-res", {
            id: payload.id,
            ok: true,
            data: {
              toast: document.querySelector(".toast.show")?.textContent ?? null,
              workspaceLoaded: snap?.workspaceLoaded ?? false,
              settings: snap?.settings,
              fontSize: snap?.fontSize,
              resolvedTheme: snap?.resolvedTheme,
              dataThemeAttr: win?.dataset.theme ?? null,
              dataEyeTintAttr: win?.dataset.eyeTint ?? null,
              dataGlassAttr: win?.dataset.glass ?? null,
              bodyBg: window.getComputedStyle(document.body).backgroundColor,
              docHidden: document.hidden,
              updateState: devBridgeRef.current?.appUpdate.state ?? null,
              paneBg: firstPane
                ? window.getComputedStyle(firstPane).backgroundColor
                : null,
              cssFs: win?.style.getPropertyValue("--fs") ?? "",
              cssMaxWidth: win?.style.getPropertyValue("--md-max-width") ?? "",
            },
          });
          return;
        }

        if (payload.action === "reload_app") {
          hot.send("md-reader:test-res", {
            id: payload.id,
            ok: true,
            data: { reloading: true },
          });
          window.setTimeout(() => window.location.reload(), 40);
          return;
        }

        hot.send("md-reader:test-res", {
          id: payload.id,
          ok: false,
          error: "unsupported action",
        });
      } catch (err) {
        hot.send("md-reader:test-res", {
          id: payload.id,
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    };

    hot.on("md-reader:test-cmd", handler);
    return () => {
      hot.off("md-reader:test-cmd", handler);
    };
  }, [isDetachedWindow, loadRealDocument]); // eslint-disable-line react-hooks/exhaustive-deps
}
