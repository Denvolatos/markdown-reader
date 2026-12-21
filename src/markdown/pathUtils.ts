/** 把 Windows 的反斜杠路径统一成正斜杠（Windows 的文件接口也认正斜杠）；Mac 路径不受影响 */
export function normPath(p: string): string {
  return p.replace(/\\/g, "/");
}

/** Windows 路径不分大小写，正反斜杠也算同一个 */
export function isSameWindowsPath(a: string, b: string): boolean {
  return normPath(a).toLowerCase() === normPath(b).toLowerCase();
}

/** 盘符开头（D:/…）算绝对路径 */
const DRIVE_RE = /^[A-Za-z]:(?=\/|$)/;

export function isAbsPath(p: string): boolean {
  return p.startsWith("/") || DRIVE_RE.test(p);
}

export function dirname(filePath: string): string {
  const normalized = filePath.replace(/\\/g, "/");
  const idx = normalized.lastIndexOf("/");
  if (idx < 0) return "";
  if (idx === 0) return "/";
  // 盘符根目录：D:/a.md 的上级是 D:/，不是 D:
  if (idx === 2 && DRIVE_RE.test(normalized)) return normalized.slice(0, 3);
  return normalized.slice(0, idx);
}

export function basename(filePath: string): string {
  const normalized = filePath.replace(/\\/g, "/");
  const idx = normalized.lastIndexOf("/");
  return idx >= 0 ? normalized.slice(idx + 1) : normalized;
}

export function parentDirName(filePath: string): string {
  const dir = dirname(filePath);
  if (!dir || dir === "/" || /^[A-Za-z]:\/?$/.test(dir)) return "本地文件";
  return basename(dir) || "本地文件";
}

export function isExternalUrl(url: string): boolean {
  return /^(https?:|data:|blob:|asset:|mailto:|tel:|#)/i.test(url.trim());
}

export function safeDecodePath(rawPath: string): string {
  try {
    return decodeURIComponent(rawPath);
  } catch {
    return rawPath;
  }
}

export function resolveRelativePath(baseDir: string, relPath: string): string {
  const cleanRel = safeDecodePath(relPath.trim());
  if (!baseDir) return cleanRel;
  if (isAbsPath(cleanRel)) return cleanRel;

  const drive = DRIVE_RE.exec(baseDir)?.[0] ?? "";
  const rest = baseDir.slice(drive.length);
  const isAbs = drive !== "" || rest.startsWith("/");
  const baseParts = rest.split("/").filter(Boolean);
  const relParts = cleanRel.split("/").filter(Boolean);

  for (const seg of relParts) {
    if (seg === ".") continue;
    if (seg === "..") {
      if (baseParts.length > 0) baseParts.pop();
    } else {
      baseParts.push(seg);
    }
  }

  return drive + (isAbs ? "/" : "") + baseParts.join("/");
}

export function slugifyHeading(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "-")
    .replace(/[^\p{L}\p{N}_-]+/gu, "")
    .replace(/^-+|-+$/g, "");
}
