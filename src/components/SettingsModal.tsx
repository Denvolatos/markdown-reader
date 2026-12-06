import { BODY_FONT_LABEL, CODE_FONT_LABEL, FILE_MANAGER, IS_WINDOWS, kb } from "../app/helpers";
import { ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getVersion } from "@tauri-apps/api/app";
import { openUrl } from "@tauri-apps/plugin-opener";
import { clampFontSize, DEFAULT_SETTINGS } from "../store/settingsStore";
import {
  AppSettings,
  BodyFont,
  CodeFont,
  DoubleClickBehavior,
  EyeTint,
  SettingsSectionId,
  ThemeMode,
} from "../types";

const EYE_TINTS: Array<{ id: EyeTint; label: string; color: string }> = [
  { id: "green", label: "豆沙绿", color: "#eef3e4" },
  { id: "sepia", label: "米黄", color: "#f6efdf" },
  { id: "gray", label: "浅灰", color: "#e9e9e7" },
  { id: "blue", label: "淡蓝", color: "#e6eef3" },
];

const REPO_URL = "https://github.com/Denvolatos/markdown-reader";
const LATEST_RELEASE_API =
  "https://api.github.com/repos/Denvolatos/markdown-reader/releases/latest";

interface SettingsModalProps {
  open: boolean;
  initialSection: SettingsSectionId;
  settings: AppSettings;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onClose: () => void;
  onShowToast: (msg: string) => void;
  recentCount: number;
  onClearRecent: () => void;
}

interface Row {
  sec: SettingsSectionId;
  name: string;
  desc: string;
  control: ReactNode;
  /** 额外的搜索关键词（不显示） */
  keywords?: string;
  /** 非搜索状态下是否隐藏该行 */
  hidden?: boolean;
}

interface DefaultAppStatus {
  is_default: boolean;
  current: string | null;
}

interface SystemInfo {
  os_name?: string;
  os_version: string;
  arch: string;
  chip: string;
}

type UpdateState =
  | { kind: "idle" }
  | { kind: "checking" }
  | { kind: "latest" }
  | { kind: "new"; version: string; url: string }
  | { kind: "error"; msg: string };

const SECTIONS: Array<{ id: SettingsSectionId; label: string; icon: ReactNode; sepBefore?: boolean }> = [
  {
    id: "look",
    label: "外观",
    icon: (
      <>
        <path d="M10 2.8a7.2 7.2 0 1 0 0 14.4c1 0 1.4-.6 1.4-1.3 0-1-.9-1.2-.9-2.1 0-.8.7-1.4 1.5-1.4h1.6c2 0 3.6-1.5 3.6-3.4 0-3.4-3.2-6.2-7.2-6.2z" />
        <circle cx="6.5" cy="9" r="1" />
        <circle cx="9" cy="6" r="1" />
        <circle cx="12.6" cy="6.6" r="1" />
      </>
    ),
  },
  {
    id: "read",
    label: "阅读",
    icon: (
      <path d="M2.5 4.5c2.5-1 5-1 7.5.5v11c-2.5-1.5-5-1.5-7.5-.5zM17.5 4.5c-2.5-1-5-1-7.5.5v11c2.5-1.5 5-1.5 7.5-.5z" />
    ),
  },
  {
    id: "edit",
    label: "编辑",
    icon: <path d="M13.5 3.5l3 3L7 16H4v-3zM11.5 5.5l3 3" />,
  },
  {
    id: "file",
    label: "文件",
    sepBefore: true,
    icon: (
      <path d="M2.5 5.5a2 2 0 0 1 2-2h3.2l1.8 2h6a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-11a2 2 0 0 1-2-2z" />
    ),
  },
  {
    id: "type",
    label: "文件类型",
    icon: (
      <>
        <path d="M5 2.5h6.5L15 6v11.5H5z" />
        <path d="M11.5 2.5V6H15" />
      </>
    ),
  },
  {
    id: "key",
    label: "快捷键",
    sepBefore: true,
    icon: (
      <>
        <rect x="2" y="5" width="16" height="10" rx="2.5" />
        <path d="M5.5 8.5h1M9.5 8.5h1M13.5 8.5h1M6.5 11.8h7" />
      </>
    ),
  },
  {
    id: "adv",
    label: "高级",
    icon: (
      <>
        <path d="M4 6h8M15 6h1M4 14h1M8 14h8" />
        <circle cx="13.5" cy="6" r="1.8" />
        <circle cx="6.5" cy="14" r="1.8" />
      </>
    ),
  },
  {
    id: "about",
    label: "关于",
    icon: (
      <>
        <circle cx="10" cy="10" r="7.3" />
        <path d="M10 9v4.5M10 6.5v.2" />
      </>
    ),
  },
];

const SHORTCUT_GROUPS: Array<{ title: string; items: Array<[string, string[]]> }> = [
  {
    title: "文件",
    items: [
      ["新建窗口", ["⌘N"]],
      ["新开一栏", ["⌘T"]],
      ["打开文件", ["⌘O"]],
      ["打开文件夹", ["⇧⌘O"]],
      ["重新打开关闭的栏", ["⇧⌘T"]],
      ["保存", ["⌘S"]],
      ["打印 / 存储为 PDF", ["⌘P"]],
      ["关闭当前栏", ["⌘W"]],
      ["关闭窗口", ["⇧⌘W"]],
    ],
  },
  {
    title: "编辑",
    items: [
      ["进入 / 退出编辑模式", ["⌘E"]],
      ["查找", ["⌘F"]],
      ["查找下一个 / 上一个", ["⌘G", "⇧⌘G"]],
      ["撤销 / 重做", ["⌘Z", "⇧⌘Z"]],
    ],
  },
  {
    title: "视图",
    items: [
      ["源码 / 预览", ["⌘1", "⌘2"]],
      ["左右并排 / 上下排列 / 四宫格", ["⌃⌘1", "⌃⌘2", "⌃⌘3"]],
      ["显示 / 隐藏文件列表", ["⌥⌘S"]],
      ["放大 / 缩小 / 实际大小", ["⌘+", "⌘−", "⌘0"]],
      ["专注模式（Esc 退出）", ["⇧⌘F"]],
    ],
  },
  {
    title: "转到",
    items: [
      ["双链历史后退 / 前进", ["⌘[", "⌘]"]],
      ["切换到下一栏 / 上一栏", ["⌃⇥", "⌃⇧⇥"]],
      ["快速跳转到文件", ["⇧⌘P"]],
    ],
  },
  {
    title: "其他",
    items: [
      ["打开设置", ["⌘,"]],
      ["键盘快捷键（本页）", ["⌘/"]],
    ],
  },
];

const OPEN_SOURCE: Array<[string, string, string]> = [
  ["Tauri", "桌面程序外壳", "https://tauri.app"],
  ["React", "界面", "https://react.dev"],
  ["markdown-it", "Markdown 解析", "https://github.com/markdown-it/markdown-it"],
  ["KaTeX", "数学公式", "https://katex.org"],
  ["highlight.js", "代码高亮", "https://highlightjs.org"],
  ["PDF.js", "PDF 显示", "https://mozilla.github.io/pdf.js/"],
  ["DOMPurify", "内容安全过滤", "https://github.com/cure53/DOMPurify"],
];

/** 比较 "0.5.1" 与 "v0.6.0"：b 比 a 新时返回 true */
function isNewer(current: string, latest: string): boolean {
  const parse = (v: string) =>
    v.replace(/^v/i, "").split(/[.-]/).map((x) => parseInt(x, 10) || 0);
  const a = parse(current);
  const b = parse(latest);
  for (let i = 0; i < Math.max(a.length, b.length, 3); i += 1) {
    const d = (b[i] ?? 0) - (a[i] ?? 0);
    if (d !== 0) return d > 0;
  }
  return false;
}

function Switch({ on, label, onToggle }: { on: boolean; label: string; onToggle: () => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      className={`sw${on ? " on" : ""}`}
      onClick={onToggle}
    />
  );
}

function Seg<T extends string | number>({
  value,
  options,
  onPick,
}: {
  value: T;
  options: Array<[T, string]>;
  onPick: (v: T) => void;
}) {
  // Windows 11 的多选一一般用下拉框，不用 Mac 那种分段按钮
  if (IS_WINDOWS) {
    const idx = options.findIndex(([v]) => v === value);
    return (
      <select value={idx} onChange={(e) => onPick(options[Number(e.target.value)][0])}>
        {options.map(([v, label], i) => (
          <option key={String(v)} value={i}>
            {label}
          </option>
        ))}
      </select>
    );
  }
  return (
    <div className="sseg">
      {options.map(([v, label]) => (
        <button
          key={String(v)}
          type="button"
          className={value === v ? "on" : ""}
          onClick={() => onPick(v)}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

export function SettingsModal({
  open,
  initialSection,
  settings,
  onUpdateSettings,
  onClose,
  onShowToast,
  recentCount,
  onClearRecent,
}: SettingsModalProps) {
  const [activeSection, setActiveSection] = useState<SettingsSectionId>(initialSection);
  const [query, setQuery] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);
  const [version, setVersion] = useState("");
  const [defaultStatus, setDefaultStatus] = useState<DefaultAppStatus | null>(null);
  const [sysInfo, setSysInfo] = useState<SystemInfo | null>(null);
  const [update, setUpdate] = useState<UpdateState>({ kind: "idle" });
  const [confirmReset, setConfirmReset] = useState(false);

  const refreshDefaultStatus = useCallback(() => {
    invoke<DefaultAppStatus>("default_app_status")
      .then(setDefaultStatus)
      .catch(() => setDefaultStatus(null));
  }, []);

  useEffect(() => {
    if (!open) return;
    setActiveSection(initialSection);
    setQuery("");
    setConfirmReset(false);
    refreshDefaultStatus();
    getVersion().then(setVersion).catch(() => setVersion(""));
    invoke<SystemInfo>("system_info").then(setSysInfo).catch(() => setSysInfo(null));
    // 打开就能直接打字搜索（等对话框显示出来再聚焦）
    const t = window.setTimeout(() => searchRef.current?.focus(), 60);
    return () => window.clearTimeout(t);
  }, [open, initialSection, refreshDefaultStatus]);

  const set = onUpdateSettings;
  const q = query.trim().toLowerCase();
  const isSearching = q.length > 0;

  const setAsDefault = async () => {
    try {
      await invoke("set_as_default_app");
      refreshDefaultStatus();
      onShowToast(IS_WINDOWS ? "已打开系统设置，请在里面选择 .md 的默认应用" : "已设为 .md 文件的默认打开程序");
    } catch (err) {
      onShowToast(`设置失败：${String(err)}`);
    }
  };

  const checkUpdate = async () => {
    setUpdate({ kind: "checking" });
    try {
      const res = await fetch(LATEST_RELEASE_API, {
        headers: { Accept: "application/vnd.github+json" },
      });
      if (!res.ok) throw new Error(`GitHub 返回 ${res.status}`);
      const data = (await res.json()) as { tag_name?: string; html_url?: string };
      const tag = data.tag_name ?? "";
      if (tag && version && isNewer(version, tag)) {
        setUpdate({
          kind: "new",
          version: tag.replace(/^v/i, ""),
          url: data.html_url ?? `${REPO_URL}/releases/latest`,
        });
      } else {
        setUpdate({ kind: "latest" });
      }
    } catch (err) {
      setUpdate({
        kind: "error",
        msg: err instanceof Error ? err.message : String(err),
      });
    }
  };

  const copySystemInfo = async () => {
    const lines = [
      `Markdown 阅读器 ${version || "未知版本"}`,
      `${sysInfo?.os_name || "macOS"} ${sysInfo?.os_version || "未知"}（${sysInfo?.arch || "未知架构"}）`,
      sysInfo?.chip ? `芯片：${sysInfo.chip}` : "",
    ].filter(Boolean);
    try {
      await navigator.clipboard.writeText(lines.join("\n"));
      onShowToast("已复制系统信息");
    } catch {
      onShowToast("复制失败");
    }
  };

  const open_ = (url: string) => {
    void openUrl(url).catch(() => onShowToast("无法打开链接"));
  };

  const fontStep = (delta: number) => (
    <button
      type="button"
      className="sbtn"
      aria-label={delta > 0 ? "增大默认字号" : "减小默认字号"}
      onClick={() => set({ defaultFontSize: clampFontSize(settings.defaultFontSize + delta) })}
    >
      {delta > 0 ? "＋" : "−"}
    </button>
  );

  const defaultDesc = IS_WINDOWS
    ? "Windows 要在系统设置里自己选：点右边按钮打开「默认应用」，找到 .md，选「Markdown 阅读器」。"
    : defaultStatus
    ? defaultStatus.is_default
      ? "已是 .md 文件的默认打开程序，在 Finder 里双击就会用它打开。"
      : `现在 .md 文件由「${defaultStatus.current ?? "其他程序"}」打开。点右边按钮改成本软件。`
    : "把本软件设为 .md 文件的默认打开程序，之后在 Finder 里双击就会用它打开。";

  const rows: Row[] = [
    // ===== 外观 =====
    {
      sec: "look",
      name: "主题",
      desc: "阅读界面的配色。护眼模式提供低亮度柔和底色，适合长时间阅读。",
      keywords: "深色 浅色 护眼 暗色 dark",
      control: (
        <Seg<ThemeMode>
          value={settings.theme}
          options={[
            ["light", "浅色"],
            ["dark", "深色"],
            ["eye", "护眼"],
            ["auto", "跟随系统"],
          ]}
          onPick={(v) => set({ theme: v })}
        />
      ),
    },
    {
      sec: "look",
      name: "护眼底色",
      desc: "选择护眼模式下的阅读卡片和背景色调。",
      keywords: "豆沙绿 米黄 浅灰 淡蓝 护眼 色块 纸张",
      hidden: settings.theme !== "eye",
      control: (
        <div className="eye-swatches" role="radiogroup" aria-label="护眼底色">
          {EYE_TINTS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="radio"
              aria-checked={settings.eyeTint === t.id}
              aria-label={t.label}
              title={t.label}
              data-eye-swatch={t.id}
              className={`eye-swatch${settings.eyeTint === t.id ? " on" : ""}`}
              style={{ background: t.color }}
              onClick={() =>
                set(
                  settings.theme === "eye"
                    ? { eyeTint: t.id }
                    : { theme: "eye", eyeTint: t.id },
                )
              }
            >
              <span>{t.label}</span>
            </button>
          ))}
        </div>
      ),
    },
    {
      sec: "look",
      name: "液态玻璃",
      desc: "顶栏、侧边栏和悬浮控件使用 macOS 原生半透明效果，阅读卡片保持不透明。",
      keywords: "透明 玻璃",
      control: (
        <Switch on={settings.liquidGlass} label="液态玻璃" onToggle={() => set({ liquidGlass: !settings.liquidGlass })} />
      ),
    },
    {
      sec: "look",
      name: "PDF 跟随主题",
      desc: "深色主题下把 PDF 页面反色变暗，护眼主题下染成护眼底色；图片颜色也会跟着变",
      keywords: "pdf 深色 护眼 反色 变暗",
      control: (
        <Switch
          on={settings.pdfFollowTheme}
          label="PDF 跟随主题"
          onToggle={() => set({ pdfFollowTheme: !settings.pdfFollowTheme })}
        />
      ),
    },
    {
      sec: "look",
      name: "字号",
      desc: kb("正文文字大小。也可以用 ⌘+ / ⌘− 临时调整，⌘0 回到这里设的大小。"),
      keywords: "字体大小 放大 缩小",
      control: (
        <div className="step">
          {fontStep(-1)}
          <span id="setFsVal">{settings.defaultFontSize}</span>
          {fontStep(1)}
        </div>
      ),
    },
    {
      sec: "look",
      name: "行距",
      desc: "预览模式下正文行与行之间的距离。",
      keywords: "行高 间距",
      control: (
        <Seg
          value={settings.lineHeight}
          options={[
            ["compact", "紧凑"],
            ["normal", "标准"],
            ["loose", "宽松"],
          ]}
          onPick={(v) => set({ lineHeight: v })}
        />
      ),
    },
    {
      sec: "look",
      name: "正文字体",
      desc: "预览模式下正文用的字体。",
      control: (
        <select value={settings.bodyFont} onChange={(e) => set({ bodyFont: e.target.value as BodyFont })}>
          {(Object.keys(BODY_FONT_LABEL) as BodyFont[]).map((k) => (
            <option key={k} value={k}>
              {BODY_FONT_LABEL[k]}
            </option>
          ))}
        </select>
      ),
    },
    {
      sec: "look",
      name: "代码字体",
      desc: "源码模式、编辑模式和代码块用的等宽字体。",
      control: (
        <select value={settings.codeFont} onChange={(e) => set({ codeFont: e.target.value as CodeFont })}>
          {(Object.keys(CODE_FONT_LABEL) as CodeFont[]).map((k) => (
            <option key={k} value={k}>
              {CODE_FONT_LABEL[k]}
            </option>
          ))}
        </select>
      ),
    },
    {
      sec: "look",
      name: "正文宽度",
      desc: "栏很宽时，正文是限制在适合阅读的宽度，还是铺满整栏。",
      control: (
        <Seg
          value={settings.contentWidth}
          options={[
            ["medium", "适中"],
            ["full", "铺满"],
          ]}
          onPick={(v) => set({ contentWidth: v })}
        />
      ),
    },

    // ===== 阅读 =====
    {
      sec: "read",
      name: "新文件默认视图",
      desc: "打开文件时先显示哪种视图。编辑模式不会自动进入，需要手动点「编辑」。",
      control: (
        <Seg
          value={settings.defaultView}
          options={[
            ["preview", "预览"],
            ["source", "源码"],
          ]}
          onPick={(v) => set({ defaultView: v })}
        />
      ),
    },
    {
      sec: "read",
      name: "源码显示行号",
      desc: "源码模式左侧显示行号。",
      control: (
        <Switch on={settings.showLineNumbers} label="源码显示行号" onToggle={() => set({ showLineNumbers: !settings.showLineNumbers })} />
      ),
    },
    {
      sec: "read",
      name: "显示文件属性",
      desc: "笔记开头 --- 之间的属性（标题、日期、标签等）在预览顶部显示成一条灰色信息栏。",
      keywords: "yaml front matter 属性 元数据",
      control: (
        <Switch on={settings.showProperties} label="显示文件属性" onToggle={() => set({ showProperties: !settings.showProperties })} />
      ),
    },
    {
      sec: "read",
      name: "点击双链时",
      desc: "点击 [[双链]] 时，在当前栏打开，还是新开一栏。",
      keywords: "wikilink 链接",
      control: (
        <Seg
          value={settings.wikiClickMode}
          options={[
            ["current", "当前栏"],
            ["new_pane", "新开一栏"],
          ]}
          onPick={(v) => set({ wikiClickMode: v })}
        />
      ),
    },
    {
      sec: "read",
      name: "同步滚动",
      desc: "同一份文件开在两栏时（比如一栏源码一栏预览），滚动一栏，另一栏按比例跟着走。",
      control: (
        <Switch on={settings.syncScroll} label="同步滚动" onToggle={() => set({ syncScroll: !settings.syncScroll })} />
      ),
    },

    // ===== 编辑 =====
    {
      sec: "edit",
      name: "自动换行",
      desc: "源码和编辑模式里，很长的一行在栏边自动折到下一行；关掉后可左右滚动查看。",
      keywords: "折行 换行",
      control: (
        <Switch on={settings.wrapLines} label="自动换行" onToggle={() => set({ wrapLines: !settings.wrapLines })} />
      ),
    },
    {
      sec: "edit",
      name: "Tab 缩进",
      desc: "编辑时按 Tab 键插入几个空格。",
      keywords: "缩进 空格 tab",
      control: (
        <Seg
          value={settings.tabSize}
          options={[
            [2, "2 个空格"],
            [4, "4 个空格"],
          ]}
          onPick={(v) => set({ tabSize: v })}
        />
      ),
    },
    {
      sec: "edit",
      name: "自动保存",
      desc: "编辑时停下来 1.5 秒自动保存。文件同时被别的程序改过时不会自动保存，会先问你。",
      keywords: "保存",
      control: (
        <Switch on={settings.autoSave} label="自动保存" onToggle={() => set({ autoSave: !settings.autoSave })} />
      ),
    },

    // ===== 文件 =====
    {
      sec: "file",
      name: "自动刷新",
      desc: "文件被其他程序修改后，对应的栏立即更新，并保持阅读位置。",
      control: (
        <Switch on={settings.autoRefresh} label="自动刷新" onToggle={() => set({ autoRefresh: !settings.autoRefresh })} />
      ),
    },
    {
      sec: "file",
      name: "启动时恢复",
      desc: "重新打开软件时，恢复上次的栏、排列方式和打开的文件。",
      control: (
        <Switch on={settings.restoreOnLaunch} label="启动时恢复" onToggle={() => set({ restoreOnLaunch: !settings.restoreOnLaunch })} />
      ),
    },
    {
      sec: "file",
      name: `在${FILE_MANAGER}中双击文件时`,
      desc: "软件已经开着时，双击的新文件用什么方式打开。",
      control: (
        <select
          value={settings.doubleClickBehavior}
          onChange={(e) => set({ doubleClickBehavior: e.target.value as DoubleClickBehavior })}
        >
          <option value="new_pane">新开一栏</option>
          <option value="replace_pane">替换当前栏</option>
          <option value="new_window">新开一个窗口</option>
        </select>
      ),
    },
    {
      sec: "file",
      name: "文件列表只显示能打开的文件",
      desc: "侧边栏隐藏本软件读不了的文件（比如 .docx、.zip）。",
      control: (
        <Switch
          on={settings.sidebarFilterSupported}
          label="文件列表只显示能打开的文件"
          onToggle={() => set({ sidebarFilterSupported: !settings.sidebarFilterSupported })}
        />
      ),
    },
    {
      sec: "file",
      name: "最近打开",
      desc: `「文件 → 最近打开」里保留几个文件。现在有 ${recentCount} 个。`,
      keywords: "历史 记录",
      control: (
        <div className="step">
          <Seg
            value={settings.recentLimit}
            options={[
              [5, "5"],
              [10, "10"],
              [20, "20"],
            ]}
            onPick={(v) => set({ recentLimit: v })}
          />
          <button type="button" className="sbtn" onClick={onClearRecent} disabled={recentCount === 0}>
            清空
          </button>
        </div>
      ),
    },

    // ===== 文件类型 =====
    {
      sec: "type",
      name: "默认打开程序",
      desc: defaultDesc,
      keywords: "默认程序 双击 关联",
      control: defaultStatus?.is_default ? (
        <span className="ok-badge">✓ 已是默认</span>
      ) : (
        <button type="button" className="sbtn" onClick={() => void setAsDefault()}>
          {IS_WINDOWS ? "打开系统设置" : "设为默认"}
        </button>
      ),
    },
    {
      sec: "type",
      name: "Markdown（.md）",
      desc: "带公式、表格、双链、提示框的笔记。",
      control: <Switch on={settings.enableMd} label="Markdown" onToggle={() => set({ enableMd: !settings.enableMd })} />,
    },
    {
      sec: "type",
      name: "纯文本（.txt）",
      desc: "只有源码视图。",
      control: <Switch on={settings.enableTxt} label="纯文本" onToggle={() => set({ enableTxt: !settings.enableTxt })} />,
    },
    {
      sec: "type",
      name: "代码文件（.py .m .tex .json 等）",
      desc: "带语法高亮。",
      control: <Switch on={settings.enableCode} label="代码文件" onToggle={() => set({ enableCode: !settings.enableCode })} />,
    },
    {
      sec: "type",
      name: "PDF",
      desc: "只读查看。关掉后，PDF 交给系统「预览」打开。",
      control: <Switch on={settings.enablePdf} label="PDF" onToggle={() => set({ enablePdf: !settings.enablePdf })} />,
    },
    {
      sec: "type",
      name: "图片、网页（.png .jpg .html）",
      desc: "只读查看。网页放在隔离环境里显示，里面的脚本不会运行。",
      control: (
        <Switch on={settings.enableMediaHtml} label="图片、网页" onToggle={() => set({ enableMediaHtml: !settings.enableMediaHtml })} />
      ),
    },

    // ===== 高级 =====
    {
      sec: "adv",
      name: "设置文件",
      desc: "所有设置、最近打开和上次的栏位都存在一个 settings.json 文件里。",
      keywords: "配置 json",
      control: (
        <button
          type="button"
          className="sbtn"
          onClick={() =>
            void invoke("reveal_settings_file").catch((e) => onShowToast(String(e)))
          }
        >
          在{FILE_MANAGER}中显示
        </button>
      ),
    },
    {
      sec: "adv",
      name: "恢复默认设置",
      desc: "把以上所有设置改回出厂状态。最近打开和打开的文件不受影响。",
      keywords: "重置 还原",
      control: confirmReset ? (
        <div className="step">
          <button type="button" className="sbtn" onClick={() => setConfirmReset(false)}>
            取消
          </button>
          <button
            type="button"
            className="sbtn danger"
            onClick={() => {
              set({ ...DEFAULT_SETTINGS });
              setConfirmReset(false);
              onShowToast("已恢复默认设置");
            }}
          >
            确定恢复
          </button>
        </div>
      ) : (
        <button type="button" className="sbtn" onClick={() => setConfirmReset(true)}>
          恢复默认…
        </button>
      ),
    },
  ];

  // 快捷键也参与搜索
  const keyRows: Row[] = SHORTCUT_GROUPS.flatMap((g) =>
    g.items.map(([name, keys]) => ({
      sec: "key" as SettingsSectionId,
      name,
      desc: keys.map(kb).join(" "),
      keywords: g.title,
      control: (
        <span className="kbds">
          {keys.map((k) => (
            <kbd key={k}>{kb(k)}</kbd>
          ))}
        </span>
      ),
    })),
  );

  const matches = (r: Row) =>
    !q || `${r.name} ${r.desc} ${r.keywords ?? ""}`.toLowerCase().includes(q);

  const renderRow = (r: Row) => (
    <div className="rw" key={`${r.sec}-${r.name}`}>
      <div className="tx">
        <div className="nm">{r.name}</div>
        {r.desc && r.sec !== "key" && <div className="ds">{r.desc}</div>}
      </div>
      {r.control}
    </div>
  );

  const sectionLabel = (id: SettingsSectionId) => SECTIONS.find((s) => s.id === id)?.label ?? "";

  const renderSection = (id: SettingsSectionId) => {
    if (id === "about") return isSearching ? null : renderAbout();
    if (id === "key" && !isSearching) {
      return (
        <div className="sec on" key="key">
          <h3>快捷键</h3>
          {SHORTCUT_GROUPS.map((g) => (
            <div key={g.title} className="kgroup">
              <div className="kgroup-title">{g.title}</div>
              {g.items.map(([name, keys]) =>
                renderRow({
                  sec: "key",
                  name,
                  desc: "",
                  control: (
                    <span className="kbds">
                      {keys.map((k) => (
                        <kbd key={k}>{kb(k)}</kbd>
                      ))}
                    </span>
                  ),
                }),
              )}
            </div>
          ))}
        </div>
      );
    }
    const list = (id === "key" ? keyRows : rows).filter(
      (r) => !(IS_WINDOWS && r.name === "液态玻璃") && r.sec === id && (isSearching || !r.hidden) && matches(r),
    );
    if (list.length === 0) return null;
    return (
      <div className="sec on" key={id}>
        <h3>{sectionLabel(id)}</h3>
        {list.map(renderRow)}
      </div>
    );
  };

  const updateLine = () => {
    switch (update.kind) {
      case "checking":
        return <span className="dim">正在检查…</span>;
      case "latest":
        return <span className="ok-badge">✓ 已是最新版本</span>;
      case "new":
        return (
          <button type="button" className="sbtn accent" onClick={() => open_(update.url)}>
            下载 {update.version}
          </button>
        );
      case "error":
        return <span className="dim">检查失败：{update.msg}</span>;
      default:
        return null;
    }
  };

  const renderAbout = () => (
    <div className="sec on about" key="about">
      <div className="about-hero">
        <img src="/app-icon.png" alt="" width={88} height={88} />
        <div>
          <div className="about-name">Markdown 阅读器</div>
          <div className="about-ver">版本 {version || "—"}</div>
          <div className="about-desc">
            轻量的 {IS_WINDOWS ? "Windows" : "Mac"} 笔记阅读器：公式、表格、双链、多栏并排，文件一改就自动刷新。
          </div>
        </div>
      </div>

      <div className="rw">
        <div className="tx">
          <div className="nm">检查更新</div>
          <div className="ds">去 GitHub 看看有没有新版本。有的话点按钮下载安装包，覆盖安装即可。</div>
        </div>
        <div className="step">
          {updateLine()}
          {update.kind !== "new" && (
            <button
              type="button"
              className="sbtn"
              disabled={update.kind === "checking"}
              onClick={() => void checkUpdate()}
            >
              检查
            </button>
          )}
        </div>
      </div>

      <div className="rw">
        <div className="tx">
          <div className="nm">项目主页</div>
          <div className="ds">源代码、更新记录和安装说明。</div>
        </div>
        <button type="button" className="sbtn" onClick={() => open_(REPO_URL)}>
          打开 GitHub
        </button>
      </div>

      <div className="rw">
        <div className="tx">
          <div className="nm">反馈问题</div>
          <div className="ds">遇到问题或有想法，可以在 GitHub 上提一个 Issue。先点下面「复制系统信息」，一起贴上更好排查。</div>
        </div>
        <button type="button" className="sbtn" onClick={() => open_(`${REPO_URL}/issues/new`)}>
          提交反馈
        </button>
      </div>

      <div className="rw">
        <div className="tx">
          <div className="nm">系统信息</div>
          <div className="ds">
            {sysInfo
              ? `${sysInfo.os_name || "macOS"} ${sysInfo.os_version}（${sysInfo.arch}）${sysInfo.chip ? ` · ${sysInfo.chip}` : ""}`
              : "读取中…"}
          </div>
        </div>
        <button type="button" className="sbtn" onClick={() => void copySystemInfo()}>
          复制系统信息
        </button>
      </div>

      <div className="rw">
        <div className="tx">
          <div className="nm">许可证</div>
          <div className="ds">MIT 许可证：可以免费使用、修改和分发，保留版权声明即可。</div>
        </div>
        <button type="button" className="sbtn" onClick={() => open_(`${REPO_URL}/blob/main/LICENSE`)}>
          查看
        </button>
      </div>

      <h3 className="about-sub">致谢</h3>
      <div className="ds about-thanks-lead">本软件建立在这些开源项目之上：</div>
      <div className="oss">
        {OPEN_SOURCE.map(([name, what, url]) => (
          <button type="button" key={name} className="oss-item" onClick={() => open_(url)}>
            <span className="oss-name">{name}</span>
            <span className="oss-what">{what}</span>
          </button>
        ))}
      </div>

      <div className="about-foot">© 2026 Denvolatos</div>
    </div>
  );

  const visibleSections = isSearching
    ? SECTIONS.map((s) => s.id).filter((id) => id !== "about")
    : [activeSection];
  const rendered = visibleSections.map(renderSection).filter(Boolean);

  return (
    <div
      className={`modal-bg${open ? " show" : ""}`}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className={`settings${isSearching ? " searching" : ""}`}>
        {IS_WINDOWS ? (
          // Windows：设置是占满窗口的一页，左上角「← 设置」返回（Esc 也行）
          <div className="sh">
            <button type="button" className="back" title="返回（Esc）" aria-label="返回" onClick={onClose}>
              <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round">
                <path d="M13 8H3M7 4L3 8l4 4" />
              </svg>
            </button>
            <span className="title">设置</span>
          </div>
        ) : (
          <div className="sh">
            <span className="title">设置</span>
            <button type="button" className="x" title="关闭" aria-label="关闭设置" onClick={onClose}>
              ✕
            </button>
          </div>
        )}

        <div className="sb">
          <nav>
            <div className="search">
              <svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.6">
                <circle cx="9" cy="9" r="5.5" />
                <path d="M13 13l4 4" />
              </svg>
              <input id="setSearch" ref={searchRef} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="搜索" />
            </div>

            {SECTIONS.map((s) => (
              <div key={s.id}>
                {s.sepBefore && <div className="nsep" />}
                <div
                  className={`nv${!isSearching && activeSection === s.id ? " on" : ""}`}
                  onClick={() => {
                    setQuery("");
                    setActiveSection(s.id);
                  }}
                >
                  <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5">
                    {s.icon}
                  </svg>
                  <span>{s.label}</span>
                </div>
              </div>
            ))}
          </nav>

          <div className="content">
            {rendered.length > 0 ? rendered : <div className="empty-s">没有找到「{query}」相关的设置</div>}
          </div>
        </div>
      </div>
    </div>
  );
}
