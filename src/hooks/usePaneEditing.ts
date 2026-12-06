/**
 * 编辑相关：进入编辑、改草稿、保存、放弃、自动保存、处理外部修改冲突，
 * 以及关栏 / 关窗口前对未保存内容的询问。
 */
import { invoke } from "@tauri-apps/api/core";
import type { Dispatch, MutableRefObject, SetStateAction } from "react";
import { useCallback, useEffect } from "react";
import { isPaneDirty, kb } from "../app/helpers";
import type { UnsavedChoice } from "../components/UnsavedModal";
import { getExtension, renderCodeToSafeHtml } from "../fs/fileTypes";
import {
  prepareMarkdownContext,
  renderMarkdownToSafeHtml,
} from "../markdown/renderMarkdown";
import type {
  AppSettings,
  FolderIndex,
  PaneMode,
  PaneState,
  RealDocument,
} from "../types";

/** 「是否保存修改？」对话框的状态 */
export interface UnsavedPromptState {
  title: string;
  message: string;
  resolve: (choice: UnsavedChoice) => void;
}

export interface PaneEditingDeps {
  panes: PaneState[];
  panesRef: MutableRefObject<PaneState[]>;
  setPanes: Dispatch<SetStateAction<PaneState[]>>;
  settings: AppSettings;
  settingsRef: MutableRefObject<AppSettings>;
  folderIndexRef: MutableRefObject<FolderIndex | null>;
  recentSavedRef: MutableRefObject<Record<string, { content: string; at: number }>>;
  setUnsavedPrompt: Dispatch<SetStateAction<UnsavedPromptState | null>>;
  showToast: (msg: string) => void;
}

export function usePaneEditing({
  panes,
  panesRef,
  setPanes,
  settings,
  settingsRef,
  folderIndexRef,
  recentSavedRef,
  setUnsavedPrompt,
  showToast,
}: PaneEditingDeps) {
  const confirmUnsaved = useCallback(
    (title: string, message: string): Promise<UnsavedChoice> =>
      new Promise((resolve) => {
        setUnsavedPrompt((prev) => {
          if (prev) prev.resolve("cancel");
          return { title, message, resolve };
        });
      }),
    [],
  );

  const handleUnsavedChoice = useCallback((choice: UnsavedChoice) => {
    setUnsavedPrompt((prev) => {
      if (prev) {
        prev.resolve(choice);
      }
      return null;
    });
  }, []);

  const savePaneEdit = useCallback(
    async (
      paneId: string,
      opts?: { silent?: boolean },
    ): Promise<boolean> => {
      const target = panesRef.current.find((p) => p.id === paneId);
      if (!target || !target.doc || target.mode !== "edit") {
        return false;
      }
      const doc = target.doc;
      const nextContent = target.draftContent ?? doc.content;
      recentSavedRef.current[doc.path] = {
        content: nextContent,
        at: Date.now(),
      };

      try {
        await invoke("save_file_atomic", {
          path: doc.path,
          content: nextContent,
        });
        recentSavedRef.current[doc.path] = {
          content: nextContent,
          at: Date.now(),
        };

        let renderedHtml = "";
        let properties: RealDocument["properties"] = [];
        let codeLang = doc.codeLang;
        if (doc.fileType === "md") {
          const ctx = await prepareMarkdownContext(
            nextContent,
            doc.path,
            folderIndexRef.current,
          );
          const rendered = renderMarkdownToSafeHtml(nextContent, ctx);
          renderedHtml = rendered.html;
          properties = rendered.properties;
        } else if (doc.fileType === "code") {
          const rendered = renderCodeToSafeHtml(
            nextContent,
            getExtension(doc.name),
          );
          renderedHtml = rendered.html;
          codeLang = rendered.lang;
        }

        const nextPanes = panesRef.current.map((p) => {
          if (p.id === paneId && p.doc && p.doc.path === doc.path) {
            return {
              ...p,
              draftContent: nextContent,
              externalConflictContent: null,
              doc: {
                ...p.doc,
                content: nextContent,
                renderedHtml,
                properties,
                codeLang,
                deleted: false,
                refreshTick: (p.doc.refreshTick ?? 0) + 1,
              },
            };
          }
          if (p.doc && p.doc.path === doc.path) {
            if (p.mode === "edit") {
              return nextContent !== p.doc.content
                ? { ...p, externalConflictContent: nextContent }
                : p;
            }
            return {
              ...p,
              doc: {
                ...p.doc,
                content: nextContent,
                renderedHtml,
                properties,
                codeLang,
                deleted: false,
                refreshTick: (p.doc.refreshTick ?? 0) + 1,
              },
            };
          }
          return p;
        });

        panesRef.current = nextPanes;
        setPanes(nextPanes);
        if (!opts?.silent) showToast("已保存");
        return true;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        showToast(`保存失败：${msg}`);
        return false;
      }
    },
    [showToast],
  );

  const enterEditMode = useCallback(
    (paneId: string) => {
      const target = panesRef.current.find((p) => p.id === paneId);
      if (!target) return;
      if (!target.doc) {
        showToast(kb("示例文件仅供预览，请先按 ⌘O 打开真实笔记后再编辑"));
        return;
      }
      if (!["md", "txt", "code", "html"].includes(target.doc.fileType)) {
        showToast("该文件类型为只读查看，暂不支持编辑");
        return;
      }
      if (target.mode === "edit") return;

      const preEditMode: "preview" | "source" =
        target.mode === "source" || target.doc.fileType === "txt"
          ? "source"
          : "preview";

      const nextPanes = panesRef.current.map((p) =>
        p.id === paneId && p.doc
          ? {
              ...p,
              mode: "edit" as const,
              preEditMode,
              draftContent: p.doc.content,
              externalConflictContent: null,
            }
          : p,
      );
      panesRef.current = nextPanes;
      setPanes(nextPanes);
    },
    [showToast],
  );

  const discardPaneEdit = useCallback((paneId: string) => {
    const nextPanes = panesRef.current.map((p) => {
      if (p.id !== paneId) return p;
      const fallbackMode: PaneMode =
        p.preEditMode ??
        (p.doc?.fileType === "txt" ? "source" : settingsRef.current.defaultView);
      return {
        ...p,
        mode: fallbackMode,
        draftContent: null,
        externalConflictContent: null,
      };
    });
    panesRef.current = nextPanes;
    setPanes(nextPanes);
  }, []);

  const handleChangeDraft = useCallback(
    (paneId: string, nextDraft: string) => {
      const nextPanes = panesRef.current.map((p) =>
        p.id === paneId ? { ...p, draftContent: nextDraft } : p,
      );
      panesRef.current = nextPanes;
      setPanes(nextPanes);
    },
    [],
  );

  // 自动保存：编辑中停止输入 1.5 秒后静默保存（有外部冲突时不自动保存）
  useEffect(() => {
    if (!settings.autoSave) return;
    const dirty = panes.filter(
      (p) =>
        p.mode === "edit" &&
        p.doc &&
        p.draftContent != null &&
        p.draftContent !== p.doc.content &&
        p.externalConflictContent == null,
    );
    if (dirty.length === 0) return;
    const timer = window.setTimeout(() => {
      dirty.forEach((p) => void savePaneEdit(p.id, { silent: true }));
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [panes, settings.autoSave, savePaneEdit]);

  // 同步滚动：同一文件开在多栏时，按滚动比例带动其他栏

  const resolveConflict = useCallback(
    async (paneId: string, choice: "external" | "keep") => {
      const target = panesRef.current.find((p) => p.id === paneId);
      if (!target || !target.doc || target.externalConflictContent == null) {
        return;
      }
      const doc = target.doc;
      const extContent = target.externalConflictContent;

      if (choice === "external") {
        let renderedHtml = "";
        let properties: RealDocument["properties"] = [];
        if (doc.fileType === "md") {
          const ctx = await prepareMarkdownContext(
            extContent,
            doc.path,
            folderIndexRef.current,
          );
          const rendered = renderMarkdownToSafeHtml(extContent, ctx);
          renderedHtml = rendered.html;
          properties = rendered.properties;
        }
        const nextPanes = panesRef.current.map((p) =>
          p.id === paneId && p.doc && p.doc.path === doc.path
            ? {
                ...p,
                draftContent: extContent,
                externalConflictContent: null,
                doc: {
                  ...p.doc,
                  content: extContent,
                  renderedHtml,
                  properties,
                  deleted: false,
                  refreshTick: (p.doc.refreshTick ?? 0) + 1,
                },
              }
            : p,
        );
        panesRef.current = nextPanes;
        setPanes(nextPanes);
        showToast("已载入外部最新版本");
        return;
      }

      const nextPanes = panesRef.current.map((p) =>
        p.id === paneId && p.doc && p.doc.path === doc.path
          ? {
              ...p,
              externalConflictContent: null,
              doc: {
                ...p.doc,
                content: extContent,
                deleted: false,
              },
            }
          : p,
      );
      panesRef.current = nextPanes;
      setPanes(nextPanes);
      showToast(kb("已保留你的修改，按 ⌘S 将覆盖磁盘文件"));
    },
    [showToast],
  );

  const guardPaneDirty = useCallback(
    async (paneId: string): Promise<boolean> => {
      const pane = panesRef.current.find((p) => p.id === paneId);
      if (!pane || !isPaneDirty(pane)) return true;
      const name = pane.doc?.name ?? "当前文件";
      const choice = await confirmUnsaved(
        `是否保存对「${name}」的修改？`,
        "如果选择不保存，刚才在编辑模式里的修改将会丢失。",
      );
      if (choice === "cancel") return false;
      if (choice === "save") return savePaneEdit(paneId);
      discardPaneEdit(paneId);
      return true;
    },
    [confirmUnsaved, discardPaneEdit, savePaneEdit],
  );

  const guardAllDirty = useCallback(async (): Promise<boolean> => {
    const dirtyPanes = panesRef.current.filter(isPaneDirty);
    if (dirtyPanes.length === 0) return true;
    const title =
      dirtyPanes.length === 1
        ? `是否保存对「${dirtyPanes[0].doc!.name}」的修改？`
        : `有 ${dirtyPanes.length} 份笔记尚未保存，是否先保存？`;
    const choice = await confirmUnsaved(
      title,
      "关闭窗口前可以选择保存修改，或放弃本次修改直接关闭。",
    );
    if (choice === "cancel") return false;
    if (choice === "discard") {
      for (const dp of dirtyPanes) {
        discardPaneEdit(dp.id);
      }
      return true;
    }
    for (const dp of dirtyPanes) {
      const ok = await savePaneEdit(dp.id);
      if (!ok) return false;
    }
    return true;
  }, [confirmUnsaved, discardPaneEdit, savePaneEdit]);

  return {
    handleUnsavedChoice,
    savePaneEdit,
    enterEditMode,
    discardPaneEdit,
    handleChangeDraft,
    resolveConflict,
    guardPaneDirty,
    guardAllDirty,
  };
}
