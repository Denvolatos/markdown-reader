export function dirname(filePath: string): string {
  const normalized = filePath.replace(/\\/g, "/");
  const idx = normalized.lastIndexOf("/");
  if (idx < 0) return "";
  if (idx === 0) return "/";
  return normalized.slice(0, idx);
}

export function basename(filePath: string): string {
  const normalized = filePath.replace(/\\/g, "/");
  const idx = normalized.lastIndexOf("/");
  return idx >= 0 ? normalized.slice(idx + 1) : normalized;
}

export function parentDirName(filePath: string): string {
  const dir = dirname(filePath);
  if (!dir || dir === "/") return "本地文件";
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
  if (cleanRel.startsWith("/")) return cleanRel;

  const isAbs = baseDir.startsWith("/");
  const baseParts = baseDir.split("/").filter(Boolean);
  const relParts = cleanRel.split("/").filter(Boolean);

  for (const seg of relParts) {
    if (seg === ".") continue;
    if (seg === "..") {
      if (baseParts.length > 0) baseParts.pop();
    } else {
      baseParts.push(seg);
    }
  }

  return (isAbs ? "/" : "") + baseParts.join("/");
}

export function slugifyHeading(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "-")
    .replace(/[^\p{L}\p{N}_-]+/gu, "")
    .replace(/^-+|-+$/g, "");
}
