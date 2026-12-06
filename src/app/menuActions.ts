/**
 * 菜单栏动作：Rust 菜单（menu.rs）发来的动作 id 在这里分派到具体操作。
 * App 把当前状态和操作函数打包成 ctx 传进来。
 */
import { invoke } from "@tauri-apps/api/core";
import type { Dispatch, MutableRefObject, SetStateAction } from "react";
import { kb } from "./helpers";
import { clampFontSize } from "../store/settingsStore";
import type {
  AppSettings,
  FolderIndex,
  LayoutMode,
  PaneMode,
  PaneState,
  RealDocument,
  SettingsSectionId,
} from "../types";

export interface MenuActionContext {
  activePane: PaneState | null;
  activeRealDoc: RealDocument | null;
  hasOpenPaneContent: boolean;
  canPreview: boolean;
  settings: AppSettings;
  folderIndexRef: MutableRefObject<FolderIndex | null>;
  lastMenuZoomAtRef: MutableRefObject<number>;
  showToast: (msg: string) => void;
  updateSettings: (patch: Partial<AppSettings>) => void;
  setSettingsSection: Dispatch<SetStateAction<SettingsSectionId>>;
  setSettingsOpen: Dispatch<SetStateAction<boolean>>;
  setPaneMode: (paneId: string, mode: PaneMode) => Promise<unknown>;
  setLayout: Dispatch<SetStateAction<LayoutMode>>;
  setFontSize: Dispatch<SetStateAction<number>>;
  setSidebarHidden: Dispatch<SetStateAction<boolean>>;
  setQuickOpenOpen: Dispatch<SetStateAction<boolean>>;
  navigateHistory: (delta: -1 | 1) => Promise<unknown>;
  cyclePane: (delta: 1 | -1) => void;
  savePaneEdit: (paneId: string) => Promise<boolean>;
  reopenClosedPane: () => Promise<unknown>;
  openRealFileInPane: (filePath: string) => Promise<unknown>;
  openFolderDialog: () => Promise<unknown>;
  openFileDialog: () => Promise<unknown>;
  enterEditMode: (paneId: string) => void;
  closePane: (paneId: string) => Promise<unknown>;
  clearRecentFiles: () => void;
  addEmptyPane: () => void;
  printActivePane: () => void;
  toggleFocusMode: () => void;
}

export function runMenuAction(actionId: string, ctx: MenuActionContext): void {
  const {
    activePane,
    activeRealDoc,
    hasOpenPaneContent,
    canPreview,
    settings,
    folderIndexRef,
    lastMenuZoomAtRef,
    showToast,
    updateSettings,
    setSettingsSection,
    setSettingsOpen,
    setPaneMode,
    setLayout,
    setFontSize,
    setSidebarHidden,
    setQuickOpenOpen,
    navigateHistory,
    cyclePane,
    savePaneEdit,
    reopenClosedPane,
    openRealFileInPane,
    openFolderDialog,
    openFileDialog,
    enterEditMode,
    closePane,
    clearRecentFiles,
    addEmptyPane,
    printActivePane,
    toggleFocusMode,
  } = ctx;
    if (actionId.startsWith("recent:open:")) {
      const filePath = actionId.slice("recent:open:".length);
      void openRealFileInPane(filePath);
      return;
    }

    switch (actionId) {
      case "app:about":
      case "app:update":
        setSettingsSection("about");
        setSettingsOpen(true);
        break;
      case "app:settings":
        setSettingsSection("look");
        setSettingsOpen((prev) => !prev);
        break;
      case "file:newwin":
        void invoke("detach_pane_to_window", {
          init: {
            filePath: null,
            mockFileName: null,
            mode: settings.defaultView,
            scrollRatio: 0,
          },
          title: "Markdown 阅读器",
        }).catch((err) => {
          showToast(
            `无法新建窗口：${err instanceof Error ? err.message : String(err)}`,
          );
        });
        break;
      case "file:addpane":
        addEmptyPane();
        break;
      case "file:open":
        void openFileDialog();
        break;
      case "file:openfolder":
        void openFolderDialog();
        break;
      case "file:reopen":
        void reopenClosedPane();
        break;
      case "view:focus":
        toggleFocusMode();
        break;
      case "file:print":
        printActivePane();
        break;
      case "file:save":
        if (activePane && activePane.mode === "edit") {
          void savePaneEdit(activePane.id);
        }
        break;
      case "file:closepane":
        if (activePane) void closePane(activePane.id);
        break;
      case "recent:clear":
        clearRecentFiles();
        showToast("已清除最近打开记录");
        break;
      case "edit:toggle":
        if (activePane) {
          if (activePane.mode === "edit") {
            const targetMode: PaneMode =
              activePane.preEditMode ??
              (activeRealDoc?.fileType === "txt"
                ? "source"
                : settings.defaultView);
            void setPaneMode(activePane.id, targetMode);
          } else {
            enterEditMode(activePane.id);
          }
        }
        break;
      case "view:source":
        if (activePane && hasOpenPaneContent) {
          void setPaneMode(activePane.id, "source");
        }
        break;
      case "view:preview":
        if (activePane && hasOpenPaneContent && canPreview) {
          void setPaneMode(activePane.id, "preview");
        }
        break;
      case "layout:row":
        setLayout("row");
        break;
      case "layout:col":
        setLayout("col");
        break;
      case "layout:grid":
        setLayout("grid");
        break;
      case "view:sidebar":
        setSidebarHidden((prev) => !prev);
        break;
      case "theme:light":
        updateSettings({ theme: "light" });
        break;
      case "theme:dark":
        updateSettings({ theme: "dark" });
        break;
      case "theme:eye":
        updateSettings({ theme: "eye" });
        break;
      case "theme:auto":
        updateSettings({ theme: "auto" });
        break;
      case "view:zoom_in":
        lastMenuZoomAtRef.current = Date.now();
        setFontSize((prev) => clampFontSize(prev + 1));
        break;
      case "view:zoom_out":
        lastMenuZoomAtRef.current = Date.now();
        setFontSize((prev) => clampFontSize(prev - 1));
        break;
      case "view:zoom_reset":
        setFontSize(settings.defaultFontSize);
        break;
      case "go:back":
        void navigateHistory(-1);
        break;
      case "go:forward":
        void navigateHistory(1);
        break;
      case "go:nextpane":
        cyclePane(1);
        break;
      case "go:prevpane":
        cyclePane(-1);
        break;
      case "go:gotofile":
        if (!folderIndexRef.current) {
          showToast(kb("请先按 ⇧⌘O 打开一个文件夹"));
        } else {
          setQuickOpenOpen(true);
        }
        break;
      case "help:keys":
        setSettingsSection("key");
        setSettingsOpen(true);
        break;
      case "help:docs":
      case "help:changelog":
      case "help:feedback":
        setSettingsSection("about");
        setSettingsOpen(true);
        break;
      default:
        showToast("该功能将在后续版本开放");
        break;
    }
}
