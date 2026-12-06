import { COPY_WORD } from "../app/platform";
import hljs from "highlight.js";
import { AppSettings, FileType } from "../types";

export const MD_EXTS = new Set(["md", "markdown"]);
export const TXT_EXTS = new Set(["txt"]);
export const CODE_EXTS = new Set([
  "py",
  "m",
  "tex",
  "json",
  "csv",
  "js",
  "mjs",
  "cjs",
  "ts",
  "mts",
  "tsx",
  "jsx",
  "c",
  "h",
  "cpp",
  "cc",
  "hpp",
  "rs",
  "go",
  "java",
  "sh",
  "bash",
  "zsh",
  "yaml",
  "yml",
  "toml",
  "css",
  "scss",
  "xml",
  "sql",
  "r",
  "lua",
  "ini",
  "conf",
  "log",
]);
export const PDF_EXTS = new Set(["pdf"]);
export const IMG_EXTS = new Set([
  "png",
  "jpg",
  "jpeg",
  "gif",
  "webp",
  "svg",
  "bmp",
  "ico",
]);
export const HTML_EXTS = new Set(["html", "htm"]);

const EXT_TO_HLJS: Record<string, string> = {
  py: "python",
  m: "matlab",
  tex: "latex",
  json: "json",
  csv: "plaintext",
  js: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  jsx: "javascript",
  ts: "typescript",
  mts: "typescript",
  tsx: "typescript",
  c: "c",
  h: "c",
  cpp: "cpp",
  cc: "cpp",
  hpp: "cpp",
  rs: "rust",
  go: "go",
  java: "java",
  sh: "bash",
  bash: "bash",
  zsh: "bash",
  yaml: "yaml",
  yml: "yaml",
  toml: "ini",
  css: "css",
  scss: "scss",
  xml: "xml",
  sql: "sql",
  r: "r",
  lua: "lua",
  ini: "ini",
  conf: "ini",
  log: "plaintext",
};

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function getExtension(fileName: string): string {
  const idx = fileName.lastIndexOf(".");
  if (idx <= 0) return "";
  return fileName.slice(idx + 1).toLowerCase();
}

export function detectFileType(fileName: string): FileType | null {
  const ext = getExtension(fileName);
  if (MD_EXTS.has(ext)) return "md";
  if (TXT_EXTS.has(ext)) return "txt";
  if (CODE_EXTS.has(ext)) return "code";
  if (PDF_EXTS.has(ext)) return "pdf";
  if (IMG_EXTS.has(ext)) return "img";
  if (HTML_EXTS.has(ext)) return "html";
  return null;
}

export function isExtEnabledBySettings(
  ext: string,
  settings: AppSettings,
): boolean {
  const lower = ext.toLowerCase();
  if (MD_EXTS.has(lower)) return settings.enableMd;
  if (TXT_EXTS.has(lower)) return settings.enableTxt;
  if (CODE_EXTS.has(lower)) return settings.enableCode;
  if (PDF_EXTS.has(lower)) return settings.enablePdf;
  if (IMG_EXTS.has(lower) || HTML_EXTS.has(lower)) {
    return settings.enableMediaHtml;
  }
  return false;
}

export function getCodeHljsLanguage(ext: string): string | null {
  const mapped = EXT_TO_HLJS[ext.toLowerCase()];
  if (!mapped || mapped === "plaintext") return null;
  return hljs.getLanguage(mapped) ? mapped : null;
}

export function renderCodeToSafeHtml(
  content: string,
  ext: string,
): { html: string; lang: string } {
  const lower = ext.toLowerCase();
  const lang = getCodeHljsLanguage(lower);
  const highlighted = lang
    ? hljs.highlight(content, { language: lang, ignoreIllegals: true }).value
    : escapeHtml(content);

  const label = lang || lower || "code";
  const html = `<div class="code-block"><div class="code-header"><span class="code-lang">${escapeHtml(
    label,
  )}</span><button type="button" class="code-copy" data-copy-code>${COPY_WORD}</button></div><pre><code class="hljs${
    lang ? ` language-${escapeHtml(lang)}` : ""
  }">${highlighted}</code></pre></div>`;

  return { html, lang: label };
}
