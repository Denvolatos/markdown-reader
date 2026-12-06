import { readDir } from "@tauri-apps/plugin-fs";
import { basename } from "../markdown/pathUtils";
import { AppSettings, FolderEntryNode, FolderIndex, IndexedFile } from "../types";
import { isExtEnabledBySettings } from "./fileTypes";

const IGNORED_NAMES = new Set([
  ".git",
  ".obsidian",
  ".trash",
  ".DS_Store",
  "node_modules",
  ".venv",
  "__pycache__",
]);

const MAX_SCAN_DEPTH = 12;
const MAX_SCAN_ENTRIES = 10000;

function joinPath(base: string, name: string): string {
  const clean = base.replace(/\/+$/, "");
  return `${clean}/${name}`;
}

function compareNames(a: string, b: string): number {
  return a.localeCompare(b, "zh-Hans-CN", {
    numeric: true,
    sensitivity: "base",
  });
}

function splitFileName(name: string): { stem: string; ext: string } {
  const dotIdx = name.lastIndexOf(".");
  if (dotIdx <= 0) return { stem: name, ext: "" };
  return {
    stem: name.slice(0, dotIdx),
    ext: name.slice(dotIdx + 1).toLowerCase(),
  };
}

export function isSupportedSidebarExt(
  ext: string,
  settings: AppSettings,
): boolean {
  return isExtEnabledBySettings(ext, settings);
}

export function filterFolderTree(
  nodes: FolderEntryNode[],
  settings: AppSettings,
): FolderEntryNode[] {
  if (!settings.sidebarFilterSupported) return nodes;
  const out: FolderEntryNode[] = [];
  for (const node of nodes) {
    if (node.kind === "dir") {
      const children = filterFolderTree(node.children ?? [], settings);
      if (children.length > 0) {
        out.push({ ...node, children });
      }
    } else if (isSupportedSidebarExt(node.ext, settings)) {
      out.push(node);
    }
  }
  return out;
}

export async function scanFolder(rootPath: string): Promise<FolderIndex> {
  let cleanRoot = rootPath.replace(/\/+$/, "") || "/";
  // 盘符根目录（D:）要写成 D:/，否则 Windows 会当成「D 盘的当前文件夹」
  if (/^[A-Za-z]:$/.test(cleanRoot)) cleanRoot += "/";
  const rootName = basename(cleanRoot) || cleanRoot;
  const allFiles: IndexedFile[] = [];
  const mdByStem: Record<string, string[]> = {};
  const mdByRelNoExt: Record<string, string> = {};
  const fileByName: Record<string, string[]> = {};
  const fileByRelPath: Record<string, string> = {};
  let visited = 0;

  async function walk(
    dirPath: string,
    relPrefix: string,
    depth: number,
  ): Promise<FolderEntryNode[]> {
    if (depth > MAX_SCAN_DEPTH || visited >= MAX_SCAN_ENTRIES) {
      return [];
    }

    let entries;
    try {
      entries = await readDir(dirPath);
    } catch {
      return [];
    }

    const dirs: FolderEntryNode[] = [];
    const files: FolderEntryNode[] = [];

    for (const entry of entries) {
      if (visited >= MAX_SCAN_ENTRIES) break;
      const name = entry.name;
      if (!name || IGNORED_NAMES.has(name) || name.startsWith(".")) continue;
      if (entry.isSymlink) continue;

      visited += 1;
      const absPath = joinPath(dirPath, name);
      const relPath = relPrefix ? `${relPrefix}/${name}` : name;

      if (entry.isDirectory) {
        const children = await walk(absPath, relPath, depth + 1);
        dirs.push({
          kind: "dir",
          name,
          path: absPath,
          relPath,
          ext: "",
          children,
        });
      } else {
        const { stem, ext } = splitFileName(name);
        files.push({
          kind: "file",
          name,
          path: absPath,
          relPath,
          ext,
        });

        const indexed: IndexedFile = {
          name,
          stem,
          ext,
          path: absPath,
          relPath,
        };
        allFiles.push(indexed);

        const nameKey = name.toLowerCase();
        if (!fileByName[nameKey]) fileByName[nameKey] = [];
        fileByName[nameKey].push(absPath);

        const relKey = relPath.toLowerCase();
        if (!fileByRelPath[relKey]) {
          fileByRelPath[relKey] = absPath;
        }

        if (ext === "md" || ext === "markdown") {
          const stemKey = stem.toLowerCase();
          if (!mdByStem[stemKey]) mdByStem[stemKey] = [];
          mdByStem[stemKey].push(absPath);

          const relNoExtKey = relPath.replace(/\.(md|markdown)$/i, "").toLowerCase();
          if (!mdByRelNoExt[relNoExtKey]) {
            mdByRelNoExt[relNoExtKey] = absPath;
          }
        }
      }
    }

    dirs.sort((a, b) => compareNames(a.name, b.name));
    files.sort((a, b) => compareNames(a.name, b.name));
    return [...dirs, ...files];
  }

  const tree = await walk(cleanRoot, "", 0);

  // 浅路径优先排前面，同名冲突时更容易优先命中顶层文件
  const byDepthThenPath = (a: string, b: string) => {
    const da = a.split("/").length;
    const db = b.split("/").length;
    return da !== db ? da - db : a.localeCompare(b);
  };
  for (const list of Object.values(mdByStem)) {
    list.sort(byDepthThenPath);
  }
  for (const list of Object.values(fileByName)) {
    list.sort(byDepthThenPath);
  }
  allFiles.sort((a, b) => compareNames(a.relPath, b.relPath));

  return {
    rootPath: cleanRoot,
    rootName,
    tree,
    allFiles,
    mdByStem,
    mdByRelNoExt,
    fileByName,
    fileByRelPath,
  };
}
