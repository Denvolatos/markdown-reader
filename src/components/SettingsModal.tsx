import { useEffect, useState } from "react";
import { clampFontSize } from "../store/settingsStore";
import {
  AppSettings,
  BodyFont,
  CodeFont,
  DoubleClickBehavior,
  SettingsSectionId,
  ThemeMode,
} from "../types";

interface SettingsModalProps {
  open: boolean;
  initialSection: SettingsSectionId;
  settings: AppSettings;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onClose: () => void;
  onShowToast: (msg: string) => void;
}

const THEME_OPTIONS: Array<{ value: ThemeMode; label: string }> = [
  { value: "light", label: "浅色" },
  { value: "dark", label: "深色" },
  { value: "eye", label: "护眼" },
  { value: "auto", label: "跟随系统" },
];

export function SettingsModal({
  open,
  initialSection,
  settings,
  onUpdateSettings,
  onClose,
  onShowToast,
}: SettingsModalProps) {
  const [activeSection, setActiveSection] =
    useState<SettingsSectionId>(initialSection);
  const [query, setQuery] = useState("");

  useEffect(() => {
    if (open) {
      setActiveSection(initialSection);
      setQuery("");
    }
  }, [open, initialSection]);

  const q = query.trim().toLowerCase();
  const isSearching = q.length > 0;

  const matches = (title: string, desc: string) =>
    !q || title.toLowerCase().includes(q) || desc.toLowerCase().includes(q);

  const sectionVisible = (
    sec: SettingsSectionId,
    rows: Array<[string, string]>,
  ) => {
    if (!isSearching) return activeSection === sec;
    return rows.some(([t, d]) => matches(t, d));
  };

  const lookRows: Array<[string, string]> = [
    ["主题", "阅读界面的配色。护眼是低亮度的浅绿底色，适合长时间阅读。"],
    ["液态玻璃", "窗口顶栏、侧边栏和悬浮控件使用 macOS 原生液态玻璃效果，阅读卡片保持不透明护眼。"],
    ["字号", "正文文字大小。也可以用 ⌘+ / ⌘− 临时调整，⌘0 回到这里设的大小。"],
    ["正文字体", "预览模式下正文用的字体。"],
    ["代码字体", "源码模式和代码块用的等宽字体。"],
    ["正文宽度", "栏很宽时，正文是限制在适合阅读的宽度，还是铺满整栏。"],
  ];

  const readRows: Array<[string, string]> = [
    ["新文件默认视图", "打开文件时先显示哪种视图。编辑模式不会自动进入，需要手动点「编辑」。"],
    ["源码显示行号", "源码模式左侧显示行号。"],
    ["点击双链时", "点击 [[双链]] 时，在当前栏打开，还是新开一栏。"],
    ["同步滚动", "同一份文件开两栏时（比如一栏源码一栏预览），滚动一栏另一栏跟着走。"],
  ];

  const fileRows: Array<[string, string]> = [
    ["自动刷新", "文件被其他程序修改后，对应的栏立即更新。"],
    ["启动时恢复", "重新打开软件时，恢复上次的栏、排列方式和打开的文件。"],
    ["在 Finder 中双击文件时", "用什么方式打开新文件。"],
    ["文件列表只显示能打开的文件", "侧边栏隐藏本软件读不了的文件（比如 .docx、.zip）。"],
  ];

  const typeRows: Array<[string, string]> = [
    ["默认打开程序", "把本软件设为 .md 文件的默认打开程序，之后在 Finder 里双击就会用它打开。"],
    ["Markdown（.md）", "带公式、表格、双链、提示框的笔记。"],
    ["纯文本（.txt）", "只有源码视图。"],
    ["代码文件（.py .m .tex .json 等）", "带语法高亮。"],
    ["PDF", "默认关闭，PDF 仍由系统「预览」打开。"],
    ["图片、网页（.png .jpg .html）", ""],
  ];

  const keyRows: Array<[string, string]> = [
    ["打开文件 / 打开文件夹", "⌘O ⇧⌘O"],
    ["进入 / 退出编辑模式", "编辑后按 ⌘S 保存。"],
    ["切换源码 / 预览", "作用于当前选中的栏。"],
    ["新开一栏 / 关闭当前栏", "⌘T ⌘W"],
    ["左右并排 / 上下排列 / 四宫格", "⌃⌘1 ⌃⌘2 ⌃⌘3"],
    ["显示 / 隐藏文件列表", "⌥⌘S"],
    ["放大 / 缩小 / 实际大小", "⌘+ ⌘− ⌘0"],
  ];

  const aboutRows: Array<[string, string]> = [
    ["版本", "Markdown 阅读器 0.5.0"],
  ];

  const anyMatch =
    !isSearching ||
    [
      ...lookRows,
      ...readRows,
      ...fileRows,
      ...typeRows,
      ...keyRows,
      ...aboutRows,
    ].some(([t, d]) => matches(t, d));

  const switchSection = (sec: SettingsSectionId) => {
    setQuery("");
    setActiveSection(sec);
  };

  const upcomingToast = () => onShowToast("该项将在后续步骤开放");

  return (
    <div
      className={`modal-bg${open ? " show" : ""}`}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className={`settings${isSearching ? " searching" : ""}`}>
        <div className="sh">
          <span className="title">设置</span>
          <button
            type="button"
            className="x"
            title="关闭"
            aria-label="关闭设置"
            onClick={onClose}
          >
            ✕
          </button>
        </div>

        <div className="sb">
          <nav>
            <div className="search">
              <svg
                viewBox="0 0 20 20"
                width="16"
                height="16"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
              >
                <circle cx="9" cy="9" r="5.5" />
                <path d="M13 13l4 4" />
              </svg>
              <input
                id="setSearch"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="搜索"
              />
            </div>

            <div
              className={`nv${activeSection === "look" ? " on" : ""}`}
              onClick={() => switchSection("look")}
            >
              <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5">
                <path d="M10 2.8a7.2 7.2 0 1 0 0 14.4c1 0 1.4-.6 1.4-1.3 0-1-.9-1.2-.9-2.1 0-.8.7-1.4 1.5-1.4h1.6c2 0 3.6-1.5 3.6-3.4 0-3.4-3.2-6.2-7.2-6.2z" />
                <circle cx="6.5" cy="9" r="1" />
                <circle cx="9" cy="6" r="1" />
                <circle cx="12.6" cy="6.6" r="1" />
              </svg>
              <span>外观</span>
            </div>

            <div
              className={`nv${activeSection === "read" ? " on" : ""}`}
              onClick={() => switchSection("read")}
            >
              <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5">
                <path d="M2.5 4.5c2.5-1 5-1 7.5.5v11c-2.5-1.5-5-1.5-7.5-.5zM17.5 4.5c-2.5-1-5-1-7.5.5v11c2.5-1.5 5-1.5 7.5-.5z" />
              </svg>
              <span>阅读</span>
            </div>

            <div className="nsep" />

            <div
              className={`nv${activeSection === "file" ? " on" : ""}`}
              onClick={() => switchSection("file")}
            >
              <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5">
                <path d="M2.5 5.5a2 2 0 0 1 2-2h3.2l1.8 2h6a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-11a2 2 0 0 1-2-2z" />
              </svg>
              <span>文件</span>
            </div>

            <div
              className={`nv${activeSection === "type" ? " on" : ""}`}
              onClick={() => switchSection("type")}
            >
              <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5">
                <path d="M5 2.5h6.5L15 6v11.5H5z" />
                <path d="M11.5 2.5V6H15" />
              </svg>
              <span>文件类型</span>
            </div>

            <div className="nsep" />

            <div
              className={`nv${activeSection === "key" ? " on" : ""}`}
              onClick={() => switchSection("key")}
            >
              <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5">
                <rect x="2" y="5" width="16" height="10" rx="2.5" />
                <path d="M5.5 8.5h1M9.5 8.5h1M13.5 8.5h1M6.5 11.8h7" />
              </svg>
              <span>快捷键</span>
            </div>

            <div
              className={`nv${activeSection === "about" ? " on" : ""}`}
              onClick={() => switchSection("about")}
            >
              <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5">
                <circle cx="10" cy="10" r="7.3" />
                <path d="M10 9v4.5M10 6.5v.2" />
              </svg>
              <span>关于</span>
            </div>
          </nav>

          <div className="content">
            {sectionVisible("look", lookRows) && (
              <div className="sec on">
                <h3>外观</h3>

                {matches(lookRows[0][0], lookRows[0][1]) && (
                  <div className="rw">
                    <div className="tx">
                      <div className="nm">主题</div>
                      <div className="ds">{lookRows[0][1]}</div>
                    </div>
                    <div className="sseg">
                      {THEME_OPTIONS.map((opt) => (
                        <button
                          key={opt.value}
                          type="button"
                          className={settings.theme === opt.value ? "on" : ""}
                          onClick={() => onUpdateSettings({ theme: opt.value })}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {matches(lookRows[1][0], lookRows[1][1]) && (
                  <div className="rw">
                    <div className="tx">
                      <div className="nm">{lookRows[1][0]}</div>
                      <div className="ds">{lookRows[1][1]}</div>
                    </div>
                    <button
                      type="button"
                      className={`sw${settings.liquidGlass ? " on" : ""}`}
                      aria-label="液态玻璃"
                      onClick={() =>
                        onUpdateSettings({ liquidGlass: !settings.liquidGlass })
                      }
                    />
                  </div>
                )}

                {matches(lookRows[2][0], lookRows[2][1]) && (
                  <div className="rw">
                    <div className="tx">
                      <div className="nm">字号</div>
                      <div className="ds">{lookRows[2][1]}</div>
                    </div>
                    <div className="step">
                      <button
                        type="button"
                        className="sbtn"
                        aria-label="减小默认字号"
                        onClick={() =>
                          onUpdateSettings({
                            defaultFontSize: clampFontSize(
                              settings.defaultFontSize - 1,
                            ),
                          })
                        }
                      >
                        −
                      </button>
                      <span id="setFsVal">{settings.defaultFontSize}</span>
                      <button
                        type="button"
                        className="sbtn"
                        aria-label="增大默认字号"
                        onClick={() =>
                          onUpdateSettings({
                            defaultFontSize: clampFontSize(
                              settings.defaultFontSize + 1,
                            ),
                          })
                        }
                      >
                        ＋
                      </button>
                    </div>
                  </div>
                )}

                {matches(lookRows[3][0], lookRows[3][1]) && (
                  <div className="rw">
                    <div className="tx">
                      <div className="nm">正文字体</div>
                      <div className="ds">{lookRows[3][1]}</div>
                    </div>
                    <select
                      value={settings.bodyFont}
                      onChange={(e) =>
                        onUpdateSettings({
                          bodyFont: e.target.value as BodyFont,
                        })
                      }
                    >
                      <option value="pingfang">苹方（系统默认）</option>
                      <option value="songti">宋体</option>
                      <option value="lxgw">霞鹜文楷</option>
                    </select>
                  </div>
                )}

                {matches(lookRows[4][0], lookRows[4][1]) && (
                  <div className="rw">
                    <div className="tx">
                      <div className="nm">代码字体</div>
                      <div className="ds">{lookRows[4][1]}</div>
                    </div>
                    <select
                      value={settings.codeFont}
                      onChange={(e) =>
                        onUpdateSettings({
                          codeFont: e.target.value as CodeFont,
                        })
                      }
                    >
                      <option value="sf-mono">SF Mono</option>
                      <option value="menlo">Menlo</option>
                      <option value="jetbrains">JetBrains Mono</option>
                    </select>
                  </div>
                )}

                {matches(lookRows[5][0], lookRows[5][1]) && (
                  <div className="rw">
                    <div className="tx">
                      <div className="nm">正文宽度</div>
                      <div className="ds">{lookRows[5][1]}</div>
                    </div>
                    <div className="sseg">
                      <button
                        type="button"
                        className={settings.contentWidth === "medium" ? "on" : ""}
                        onClick={() =>
                          onUpdateSettings({ contentWidth: "medium" })
                        }
                      >
                        适中
                      </button>
                      <button
                        type="button"
                        className={settings.contentWidth === "full" ? "on" : ""}
                        onClick={() =>
                          onUpdateSettings({ contentWidth: "full" })
                        }
                      >
                        铺满
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {sectionVisible("read", readRows) && (
              <div className="sec on">
                <h3>阅读</h3>

                {matches(readRows[0][0], readRows[0][1]) && (
                  <div className="rw">
                    <div className="tx">
                      <div className="nm">{readRows[0][0]}</div>
                      <div className="ds">{readRows[0][1]}</div>
                    </div>
                    <div className="sseg">
                      <button
                        type="button"
                        className={
                          settings.defaultView === "preview" ? "on" : ""
                        }
                        onClick={() =>
                          onUpdateSettings({ defaultView: "preview" })
                        }
                      >
                        预览
                      </button>
                      <button
                        type="button"
                        className={
                          settings.defaultView === "source" ? "on" : ""
                        }
                        onClick={() =>
                          onUpdateSettings({ defaultView: "source" })
                        }
                      >
                        源码
                      </button>
                    </div>
                  </div>
                )}

                {matches(readRows[1][0], readRows[1][1]) && (
                  <div className="rw">
                    <div className="tx">
                      <div className="nm">{readRows[1][0]}</div>
                      <div className="ds">{readRows[1][1]}</div>
                    </div>
                    <button
                      type="button"
                      className={`sw${settings.showLineNumbers ? " on" : ""}`}
                      aria-label="源码显示行号"
                      onClick={() =>
                        onUpdateSettings({
                          showLineNumbers: !settings.showLineNumbers,
                        })
                      }
                    />
                  </div>
                )}

                {matches(readRows[2][0], readRows[2][1]) && (
                  <div className="rw">
                    <div className="tx">
                      <div className="nm">{readRows[2][0]}</div>
                      <div className="ds">{readRows[2][1]}</div>
                    </div>
                    <div className="sseg">
                      <button
                        type="button"
                        className={
                          settings.wikiClickMode === "current" ? "on" : ""
                        }
                        onClick={() =>
                          onUpdateSettings({ wikiClickMode: "current" })
                        }
                      >
                        当前栏
                      </button>
                      <button
                        type="button"
                        className={
                          settings.wikiClickMode === "new_pane" ? "on" : ""
                        }
                        onClick={() =>
                          onUpdateSettings({ wikiClickMode: "new_pane" })
                        }
                      >
                        新开一栏
                      </button>
                    </div>
                  </div>
                )}

                {matches(readRows[3][0], readRows[3][1]) && (
                  <div className="rw">
                    <div className="tx">
                      <div className="nm">
                        同步滚动<span className="tag">以后版本</span>
                      </div>
                      <div className="ds">{readRows[3][1]}</div>
                    </div>
                    <button
                      type="button"
                      className="sw"
                      aria-label="同步滚动"
                      onClick={upcomingToast}
                    />
                  </div>
                )}
              </div>
            )}

            {sectionVisible("file", fileRows) && (
              <div className="sec on">
                <h3>文件</h3>

                {matches(fileRows[0][0], fileRows[0][1]) && (
                  <div className="rw">
                    <div className="tx">
                      <div className="nm">{fileRows[0][0]}</div>
                      <div className="ds">{fileRows[0][1]}</div>
                    </div>
                    <button
                      type="button"
                      className={`sw${settings.autoRefresh ? " on" : ""}`}
                      aria-label="自动刷新"
                      onClick={() =>
                        onUpdateSettings({ autoRefresh: !settings.autoRefresh })
                      }
                    />
                  </div>
                )}

                {matches(fileRows[1][0], fileRows[1][1]) && (
                  <div className="rw">
                    <div className="tx">
                      <div className="nm">{fileRows[1][0]}</div>
                      <div className="ds">{fileRows[1][1]}</div>
                    </div>
                    <button
                      type="button"
                      className={`sw${settings.restoreOnLaunch ? " on" : ""}`}
                      aria-label="启动时恢复"
                      onClick={() =>
                        onUpdateSettings({
                          restoreOnLaunch: !settings.restoreOnLaunch,
                        })
                      }
                    />
                  </div>
                )}

                {matches(fileRows[2][0], fileRows[2][1]) && (
                  <div className="rw">
                    <div className="tx">
                      <div className="nm">{fileRows[2][0]}</div>
                      <div className="ds">{fileRows[2][1]}</div>
                    </div>
                    <select
                      value={settings.doubleClickBehavior}
                      onChange={(e) =>
                        onUpdateSettings({
                          doubleClickBehavior: e.target
                            .value as DoubleClickBehavior,
                        })
                      }
                    >
                      <option value="new_pane">新开一栏</option>
                      <option value="replace_pane">替换当前栏</option>
                      <option value="new_window">新开一个窗口</option>
                    </select>
                  </div>
                )}

                {matches(fileRows[3][0], fileRows[3][1]) && (
                  <div className="rw">
                    <div className="tx">
                      <div className="nm">{fileRows[3][0]}</div>
                      <div className="ds">{fileRows[3][1]}</div>
                    </div>
                    <button
                      type="button"
                      className={`sw${
                        settings.sidebarFilterSupported ? " on" : ""
                      }`}
                      aria-label="文件列表只显示能打开的文件"
                      onClick={() =>
                        onUpdateSettings({
                          sidebarFilterSupported:
                            !settings.sidebarFilterSupported,
                        })
                      }
                    />
                  </div>
                )}
              </div>
            )}

            {sectionVisible("type", typeRows) && (
              <div className="sec on">
                <h3>文件类型</h3>

                {matches(typeRows[0][0], typeRows[0][1]) && (
                  <div className="rw">
                    <div className="tx">
                      <div className="nm">{typeRows[0][0]}</div>
                      <div className="ds">{typeRows[0][1]}</div>
                    </div>
                    <button
                      type="button"
                      className="sbtn"
                      onClick={() =>
                        onShowToast(
                          "在 Finder 里右键任意 .md → 显示简介 → 打开方式选「Markdown 阅读器」→ 全部更改",
                        )
                      }
                    >
                      设为默认
                    </button>
                  </div>
                )}

                {matches(typeRows[1][0], typeRows[1][1]) && (
                  <div className="rw">
                    <div className="tx">
                      <div className="nm">{typeRows[1][0]}</div>
                      <div className="ds">{typeRows[1][1]}</div>
                    </div>
                    <button
                      type="button"
                      className={`sw${settings.enableMd ? " on" : ""}`}
                      aria-label="Markdown"
                      onClick={() =>
                        onUpdateSettings({ enableMd: !settings.enableMd })
                      }
                    />
                  </div>
                )}

                {matches(typeRows[2][0], typeRows[2][1]) && (
                  <div className="rw">
                    <div className="tx">
                      <div className="nm">{typeRows[2][0]}</div>
                      <div className="ds">{typeRows[2][1]}</div>
                    </div>
                    <button
                      type="button"
                      className={`sw${settings.enableTxt ? " on" : ""}`}
                      aria-label="纯文本"
                      onClick={() =>
                        onUpdateSettings({ enableTxt: !settings.enableTxt })
                      }
                    />
                  </div>
                )}

                {matches(typeRows[3][0], typeRows[3][1]) && (
                  <div className="rw">
                    <div className="tx">
                      <div className="nm">代码文件（.py .m .tex .json 等）</div>
                      <div className="ds">{typeRows[3][1]}</div>
                    </div>
                    <button
                      type="button"
                      className={`sw${settings.enableCode ? " on" : ""}`}
                      aria-label="代码文件"
                      onClick={() =>
                        onUpdateSettings({ enableCode: !settings.enableCode })
                      }
                    />
                  </div>
                )}

                {matches(typeRows[4][0], typeRows[4][1]) && (
                  <div className="rw">
                    <div className="tx">
                      <div className="nm">PDF</div>
                      <div className="ds">{typeRows[4][1]}</div>
                    </div>
                    <button
                      type="button"
                      className={`sw${settings.enablePdf ? " on" : ""}`}
                      aria-label="PDF"
                      onClick={() =>
                        onUpdateSettings({ enablePdf: !settings.enablePdf })
                      }
                    />
                  </div>
                )}

                {matches(typeRows[5][0], typeRows[5][1]) && (
                  <div className="rw">
                    <div className="tx">
                      <div className="nm">图片、网页（.png .jpg .html）</div>
                      <div className="ds">
                        图片居中缩放查看；HTML 放进严格禁用脚本的沙盒里只读浏览。
                      </div>
                    </div>
                    <button
                      type="button"
                      className={`sw${settings.enableMediaHtml ? " on" : ""}`}
                      aria-label="图片、网页"
                      onClick={() =>
                        onUpdateSettings({
                          enableMediaHtml: !settings.enableMediaHtml,
                        })
                      }
                    />
                  </div>
                )}
              </div>
            )}

            {sectionVisible("key", keyRows) && (
              <div className="sec on">
                <h3>快捷键</h3>

                {matches(keyRows[0][0], keyRows[0][1]) && (
                  <div className="rw">
                    <div className="tx">
                      <div className="nm">{keyRows[0][0]}</div>
                    </div>
                    <kbd>⌘O</kbd>
                    <kbd>⇧⌘O</kbd>
                  </div>
                )}

                {matches(keyRows[1][0], keyRows[1][1]) && (
                  <div className="rw">
                    <div className="tx">
                      <div className="nm">{keyRows[1][0]}</div>
                      <div className="ds">{keyRows[1][1]}</div>
                    </div>
                    <kbd>⌘E</kbd>
                  </div>
                )}

                {matches(keyRows[2][0], keyRows[2][1]) && (
                  <div className="rw">
                    <div className="tx">
                      <div className="nm">{keyRows[2][0]}</div>
                      <div className="ds">{keyRows[2][1]}</div>
                    </div>
                    <kbd>⌘1</kbd>
                    <kbd>⌘2</kbd>
                  </div>
                )}

                {matches(keyRows[3][0], keyRows[3][1]) && (
                  <div className="rw">
                    <div className="tx">
                      <div className="nm">{keyRows[3][0]}</div>
                    </div>
                    <kbd>⌘T</kbd>
                    <kbd>⌘W</kbd>
                  </div>
                )}

                {matches(keyRows[4][0], keyRows[4][1]) && (
                  <div className="rw">
                    <div className="tx">
                      <div className="nm">{keyRows[4][0]}</div>
                    </div>
                    <kbd>⌃⌘1</kbd>
                    <kbd>⌃⌘2</kbd>
                    <kbd>⌃⌘3</kbd>
                  </div>
                )}

                {matches(keyRows[5][0], keyRows[5][1]) && (
                  <div className="rw">
                    <div className="tx">
                      <div className="nm">{keyRows[5][0]}</div>
                    </div>
                    <kbd>⌥⌘S</kbd>
                  </div>
                )}

                {matches(keyRows[6][0], keyRows[6][1]) && (
                  <div className="rw">
                    <div className="tx">
                      <div className="nm">{keyRows[6][0]}</div>
                    </div>
                    <kbd>⌘+</kbd>
                    <kbd>⌘−</kbd>
                    <kbd>⌘0</kbd>
                  </div>
                )}
              </div>
            )}

            {sectionVisible("about", aboutRows) && (
              <div className="sec on">
                <h3>关于</h3>
                {matches(aboutRows[0][0], aboutRows[0][1]) && (
                  <div className="rw">
                    <div className="tx">
                      <div className="nm">版本</div>
                      <div className="ds">{aboutRows[0][1]}</div>
                    </div>
                    <button
                      type="button"
                      className="sbtn"
                      onClick={() => onShowToast("当前已是最新版本 0.5.0")}
                    >
                      检查更新
                    </button>
                  </div>
                )}
              </div>
            )}

            {!anyMatch && <div className="empty-s">没有找到相关设置</div>}
          </div>
        </div>
      </div>
    </div>
  );
}
