export interface FrontmatterProperty {
  key: string;
  value: string;
}

export interface ParsedFrontmatter {
  body: string;
  properties: FrontmatterProperty[];
}

export function extractFrontmatter(markdown: string): ParsedFrontmatter {
  const match = markdown.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  if (!match) {
    return { body: markdown, properties: [] };
  }

  const rawYaml = match[1];
  const body = markdown.slice(match[0].length);
  const properties: FrontmatterProperty[] = [];
  let currentKey: string | null = null;
  let currentList: string[] = [];

  const flushList = () => {
    if (currentKey && currentList.length > 0) {
      properties.push({ key: currentKey, value: currentList.join(", ") });
    }
    currentKey = null;
    currentList = [];
  };

  for (const line of rawYaml.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;

    const listMatch = line.match(/^\s+-\s+(.*)$/);
    if (listMatch && currentKey) {
      currentList.push(listMatch[1].trim().replace(/^["']|["']$/g, ""));
      continue;
    }

    const kvMatch = line.match(/^([A-Za-z0-9_\-\u4e00-\u9fa5]+)\s*:\s*(.*)$/);
    if (kvMatch) {
      flushList();
      const key = kvMatch[1].trim();
      const val = kvMatch[2].trim();
      if (!val) {
        currentKey = key;
        currentList = [];
      } else {
        properties.push({
          key,
          value: val.replace(/^\[(.*)\]$/, "$1").replace(/["']/g, ""),
        });
      }
    }
  }
  flushList();

  return { body, properties };
}
