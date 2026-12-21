import { Store } from "@tauri-apps/plugin-store";
import { AppSettings, PersistedWorkspace } from "../types";

const STORE_FILE = "settings.json";
const MAX_RECENT_FILES = 20;
const MAX_PDF_POSITIONS = 200;

export interface PdfPosition {
  page: number;
  zoom: number;
  updatedAt: number;
}

export const DEFAULT_SETTINGS: AppSettings = {
  theme: "light",
  eyeTint: "green",
  liquidGlass: true,
  pdfFollowTheme: false,
  defaultFontSize: 16,
  bodyFont: "pingfang",
  codeFont: "sf-mono",
  contentWidth: "medium",
  lineHeight: "normal",
  defaultView: "preview",
  showLineNumbers: true,
  wikiClickMode: "current",
  syncScroll: false,
  showProperties: true,
  wrapLines: true,
  tabSize: 2,
  autoSave: false,
  recentLimit: 10,
  autoRefresh: true,
  restoreOnLaunch: true,
  autoCheckUpdate: true,
  doubleClickBehavior: "new_pane",
  sidebarFilterSupported: true,
  enableMd: true,
  enableTxt: true,
  enableCode: true,
  enablePdf: true,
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
    if (![5, 10, 20].includes(merged.recentLimit)) merged.recentLimit = 10;
    if (merged.tabSize !== 2 && merged.tabSize !== 4) merged.tabSize = 2;
    if (!["green", "sepia", "gray", "blue"].includes(merged.eyeTint)) {
      merged.eyeTint = "green";
    }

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

export function prunePdfPositions(
  map: Record<string, PdfPosition>,
  max = MAX_PDF_POSITIONS,
): Record<string, PdfPosition> {
  const entries = Object.entries(map);
  if (entries.length <= max) return { ...map };
  entries.sort((a, b) => (b[1]?.updatedAt ?? 0) - (a[1]?.updatedAt ?? 0));
  return Object.fromEntries(entries.slice(0, max));
}

let pdfPositionsCache: Record<string, PdfPosition> | null = null;

async function getPdfPositionsMap(): Promise<Record<string, PdfPosition>> {
  if (pdfPositionsCache) return pdfPositionsCache;
  try {
    const store = await getStore();
    const raw = await store.get<Record<string, PdfPosition>>("pdfPositions");
    const clean: Record<string, PdfPosition> = {};
    if (raw && typeof raw === "object") {
      for (const [k, v] of Object.entries(raw)) {
        if (
          typeof k === "string" &&
          v &&
          typeof v.page === "number" &&
          Number.isFinite(v.page) &&
          typeof v.zoom === "number" &&
          Number.isFinite(v.zoom)
        ) {
          clean[k] = {
            page: v.page,
            zoom: v.zoom,
            updatedAt: typeof v.updatedAt === "number" ? v.updatedAt : 0,
          };
        }
      }
    }
    pdfPositionsCache = clean;
    return clean;
  } catch {
    pdfPositionsCache = {};
    return {};
  }
}

export async function loadPdfPosition(
  filePath: string,
): Promise<PdfPosition | null> {
  const map = await getPdfPositionsMap();
  return map[filePath] ?? null;
}

export async function savePdfPosition(
  filePath: string,
  pos: { page: number; zoom: number },
): Promise<void> {
  if (!filePath || !Number.isFinite(pos.page) || !Number.isFinite(pos.zoom)) {
    return;
  }
  try {
    const cur = await getPdfPositionsMap();
    const next = prunePdfPositions({
      ...cur,
      [filePath]: {
        page: Math.max(1, Math.round(pos.page)),
        zoom: Number(pos.zoom.toFixed(2)),
        updatedAt: Date.now(),
      },
    });
    pdfPositionsCache = next;
    const store = await getStore();
    await store.set("pdfPositions", next);
    await store.save();
  } catch {
    // 忽略测试环境或存储不可用时的写盘异常
  }
}
