import { FrontmatterProperty } from "./markdown/frontmatter";

export type ThemeMode = "light" | "dark" | "eye" | "auto";
export type ResolvedTheme = "light" | "dark" | "eye";
export type EyeTint = "green" | "sepia" | "gray" | "blue";
export type PaneMode = "source" | "preview" | "edit";
export type LayoutMode = "row" | "col" | "grid";
export type FileType = "md" | "txt" | "code" | "pdf" | "img" | "html";

export type BodyFont = "pingfang" | "songti" | "lxgw";
export type CodeFont = "sf-mono" | "menlo" | "jetbrains";
export type ContentWidth = "medium" | "full";
export type DefaultViewMode = "preview" | "source";
export type WikiClickMode = "current" | "new_pane";
export type DoubleClickBehavior = "new_pane" | "replace_pane" | "new_window";
export type LineHeightMode = "compact" | "normal" | "loose";
export type TabSize = 2 | 4;
export type SettingsSectionId =
  | "look"
  | "read"
  | "file"
  | "edit"
  | "type"
  | "key"
  | "adv"
  | "about";

export interface AppSettings {
  theme: ThemeMode;
  eyeTint: EyeTint;
  liquidGlass: boolean;
  pdfFollowTheme: boolean;
  defaultFontSize: number;
  bodyFont: BodyFont;
  codeFont: CodeFont;
  contentWidth: ContentWidth;
  lineHeight: LineHeightMode;
  defaultView: DefaultViewMode;
  showLineNumbers: boolean;
  wikiClickMode: WikiClickMode;
  syncScroll: boolean;
  showProperties: boolean;
  wrapLines: boolean;
  tabSize: TabSize;
  autoSave: boolean;
  recentLimit: number;
  autoRefresh: boolean;
  restoreOnLaunch: boolean;
  autoCheckUpdate: boolean;
  doubleClickBehavior: DoubleClickBehavior;
  sidebarFilterSupported: boolean;
  enableMd: boolean;
  enableTxt: boolean;
  enableCode: boolean;
  enablePdf: boolean;
  enableMediaHtml: boolean;
}

export interface MockFile {
  type: FileType;
  src?: string;
  previewKind?: "msms03" | "msms04" | "plot_bode" | "pdf" | "img";
}

export interface TreeGroup {
  folder: string;
  kids: string[];
}

export interface RealDocument {
  kind: "real";
  path: string;
  name: string;
  folderName: string;
  fileType: FileType;
  content: string;
  renderedHtml: string;
  properties: FrontmatterProperty[];
  deleted?: boolean;
  refreshTick?: number;
  mediaSrc?: string;
  codeLang?: string;
}

export interface PaneState {
  id: string;
  doc: RealDocument | null;
  mockFileName: string | null;
  mode: PaneMode;
  scrollRatio: number;
  pendingHeading: string | null;
  pendingPdfPage?: number | null;
  refreshFlash: boolean;
  history: string[];
  historyIdx: number;
  draftContent?: string | null;
  preEditMode?: "preview" | "source";
  externalConflictContent?: string | null;
}

export interface ClosedPaneRecord {
  path: string | null;
  mockFileName: string | null;
  mode: PaneMode;
  scrollRatio: number;
  insertIndex: number;
}

export interface PersistedPane {
  id: string;
  path: string;
  mockFileName?: string | null;
  mode: PaneMode;
  scrollRatio: number;
}

export interface PersistedWorkspace {
  panes: PersistedPane[];
  activeId: string;
  layout: LayoutMode;
  sizes: number[];
  folder?: string;
  sidebarHidden: boolean;
}

export interface DropTarget {
  targetPaneId: string | null;
  /** here：在这一栏打开；before / new：在这一栏的左边（上面）/ 右边（下面）新开一栏；empty：落在空白处 */
  zone: "here" | "before" | "new" | "empty";
  dir: "row" | "col";
}

export interface FolderEntryNode {
  kind: "dir" | "file";
  name: string;
  path: string;
  relPath: string;
  ext: string;
  children?: FolderEntryNode[];
}

export interface IndexedFile {
  name: string;
  stem: string;
  ext: string;
  path: string;
  relPath: string;
}

export interface FolderIndex {
  rootPath: string;
  rootName: string;
  tree: FolderEntryNode[];
  allFiles: IndexedFile[];
  mdByStem: Record<string, string[]>;
  mdByRelNoExt: Record<string, string>;
  fileByName: Record<string, string[]>;
  fileByRelPath: Record<string, string>;
}
