import { Store } from "@tauri-apps/plugin-store";
import { AppSettings, PersistedWorkspace } from "../types";

const STORE_FILE = "settings.json";
const MAX_RECENT_FILES = 10;

export const DEFAULT_SETTINGS: AppSettings = {
  theme: "light",
  liquidGlass: true,
  defaultFontSize: 16,
  bodyFont: "pingfang",
  codeFont: "sf-mono",
  contentWidth: "medium",
  defaultView: "preview",
  showLineNumbers: true,
  wikiClickMode: "current",
  autoRefresh: true,
  restoreOnLaunch: true,
  doubleClickBehavior: "new_pane",
  sidebarFilterSupported: true,
  enableMd: true,
  enableTxt: true,
  enableCode: true,
  enablePdf: false,
  enableMediaHtml: true,
};

export interface PersistedState {
  settings: AppSettings;
  recentFiles: string[];
  workspace: PersistedWorkspace | null;
}

let storePromise: Promise<Store> | null = null;

function getStore(): Promise<Store> {
  if (!storePromise) {
    storePromise = Store.load(STORE_FILE);
  }
  return storePromise;
}

export function clampFontSize(size: number): number {
  return Math.min(24, Math.max(12, Math.round(size)));
}

export async function loadPersistedState(): Promise<PersistedState> {
  try {
    const store = await getStore();
    const rawSettings = await store.get<Partial<AppSettings>>("settings");
    const rawRecent = await store.get<string[]>("recentFiles");
    const rawWorkspace = await store.get<PersistedWorkspace>("workspace");

    const merged: AppSettings = {
      ...DEFAULT_SETTINGS,
      ...(rawSettings ?? {}),
    };
    merged.defaultFontSize = clampFontSize(merged.defaultFontSize);

    const recentFiles = Array.isArray(rawRecent)
      ? rawRecent
          .filter((x): x is string => typeof x === "string")
          .slice(0, MAX_RECENT_FILES)
      : [];

    const workspace =
      rawWorkspace &&
      Array.isArray(rawWorkspace.panes) &&
      typeof rawWorkspace.activeId === "string"
        ? rawWorkspace
        : null;

    return { settings: merged, recentFiles, workspace };
  } catch {
    return {
      settings: { ...DEFAULT_SETTINGS },
      recentFiles: [],
      workspace: null,
    };
  }
}

export async function saveSettings(settings: AppSettings): Promise<void> {
  try {
    const store = await getStore();
    await store.set("settings", settings);
    await store.save();
  } catch {
    // 忽略测试环境或存储不可用时的写盘异常
  }
}

export async function saveRecentFiles(paths: string[]): Promise<void> {
  try {
    const store = await getStore();
    const clean = [...new Set(paths)].slice(0, MAX_RECENT_FILES);
    await store.set("recentFiles", clean);
    await store.save();
  } catch {
    // 忽略异常
  }
}

export async function saveWorkspace(
  workspace: PersistedWorkspace,
): Promise<void> {
  try {
    const store = await getStore();
    await store.set("workspace", workspace);
    await store.save();
  } catch {
    // 忽略异常
  }
}
