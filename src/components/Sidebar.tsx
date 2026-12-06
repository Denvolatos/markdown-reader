import { IS_WINDOWS, kb } from "../app/helpers";
import { ChevronIcon, FileIcon, FolderIcon, GearIcon } from "./Icons";

/** Windows：操作说明不常驻界面，放进文件的鼠标悬停提示 */
const OPEN_HINT = "单击：在当前栏打开；Ctrl + 单击：在新栏打开";
import { ReactNode, useState } from "react";
import { FolderEntryNode, FolderIndex, TreeGroup } from "../types";

interface SidebarProps {
  hidden: boolean;
  tree: TreeGroup[];
  activeFile: string | null;
  folderIndex: FolderIndex | null;
  filteredTree: FolderEntryNode[];
  activeRealPath: string | null;
  onSelectFile: (name: string, openInNewPane: boolean) => void;
  onSelectRealFile: (filePath: string, openInNewPane: boolean) => void;
  onStartMockDrag: (name: string) => void;
  onStartRealDrag: (filePath: string) => void;
  onEndMockDrag: () => void;
  onChangeFolderClick: () => void;
  onOpenSettings: () => void;
  /** 侧边栏显示「文件」还是「大纲」 */
  view: "files" | "outline";
  onChangeView: (view: "files" | "outline") => void;
  outlinePanel: ReactNode;
}

export function Sidebar({
  hidden,
  tree,
  activeFile,
  folderIndex,
  filteredTree,
  activeRealPath,
  onSelectFile,
  onSelectRealFile,
  onStartMockDrag,
  onStartRealDrag,
  onEndMockDrag,
  onChangeFolderClick,
  onOpenSettings,
  view,
  onChangeView,
  outlinePanel,
}: SidebarProps) {
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});

  const toggleFolder = (key: string) => {
    setCollapsed((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const renderRealNodes = (nodes: FolderEntryNode[], depth: number) =>
    nodes.map((node) => {
      if (node.kind === "dir") {
        const isCollapsed = !!collapsed[node.path];
        return (
          <div key={node.path}>
            <div
              className="folder"
              style={{ paddingLeft: 10 + depth * 14 }}
              title={node.name}
              onClick={() => toggleFolder(node.path)}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  toggleFolder(node.path);
                }
              }}
            >
              {IS_WINDOWS ? (
                <>
                  <ChevronIcon open={!isCollapsed} />
                  <FolderIcon />
                </>
              ) : isCollapsed ? (
                "▸ "
              ) : (
                "▾ "
              )}
              {IS_WINDOWS ? <span className="fname">{node.name}</span> : node.name}
            </div>
            {!isCollapsed &&
              node.children &&
              renderRealNodes(node.children, depth + 1)}
          </div>
        );
      }

      const lastDot = node.name.lastIndexOf(".");
      const stem = lastDot > 0 ? node.name.slice(0, lastDot) : node.name;
      const ext = lastDot > 0 ? node.name.slice(lastDot + 1) : "";
      return (
        <div
          key={node.path}
          className={`file${activeRealPath === node.path ? " open" : ""}`}
          style={{ paddingLeft: 12 + depth * 14 }}
          data-file-path={node.path}
          title={IS_WINDOWS ? `${node.relPath}\n${OPEN_HINT}` : node.relPath}
          draggable
          onDragStart={(e) => {
            onStartRealDrag(node.path);
            e.dataTransfer.setData("text/plain", node.path);
            e.dataTransfer.effectAllowed = "copy";
          }}
          onDragEnd={onEndMockDrag}
          onClick={(e) => onSelectRealFile(node.path, e.metaKey || e.ctrlKey)}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              onSelectRealFile(node.path, e.metaKey || e.ctrlKey);
            }
          }}
        >
          {IS_WINDOWS && <FileIcon ext={ext} />}
          <span className="fname">{stem}</span>
          {ext && !IS_WINDOWS && <span className="ext">{ext}</span>}
        </div>
      );
    });

  return (
    <aside className={`sidebar${hidden ? " hidden" : ""}`} aria-hidden={hidden}>
      <div className="sidebar-inner">
        <div className="side-tabs" role="tablist">
          {(["files", "outline"] as const).map((v) => (
            <button
              key={v}
              type="button"
              role="tab"
              aria-selected={view === v}
              className={view === v ? "on" : ""}
              onClick={() => onChangeView(v)}
            >
              {v === "files" ? "文件" : "大纲"}
            </button>
          ))}
        </div>

        {view === "outline" ? (
          <div className="tree">{outlinePanel}</div>
        ) : (
        <>
        <div className="side-head">
          <span
            className="side-title"
            title={folderIndex ? folderIndex.rootPath : "还没有打开文件夹"}
          >
            {IS_WINDOWS ? <FolderIcon /> : "📁 "}
            {folderIndex ? folderIndex.rootName : "文件列表"}
          </span>
          <span
            className="chg"
            title={kb("打开其他文件夹（⇧⌘O）")}
            onClick={onChangeFolderClick}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") onChangeFolderClick();
            }}
          >
            {folderIndex ? "更换" : "打开"}
          </span>
        </div>

        <div className="tree">
          {folderIndex ? (
            filteredTree.length > 0 ? (
              renderRealNodes(filteredTree, 0)
            ) : (
              <div className="tree-empty">
                文件夹内没有可显示的文件
                <br />
                可点上方「更换」选择其他文件夹
              </div>
            )
          ) : tree.length === 0 ? (
            <div className="tree-empty">
              还没有打开文件夹
              <br />
              {kb("点上方「打开」或按 ⇧⌘O 选择一个笔记文件夹")}
            </div>
          ) : (
            tree.map((group) => {
              const isCollapsed = !!collapsed[group.folder];
              return (
                <div key={group.folder}>
                  <div
                    className="folder"
                    onClick={() => toggleFolder(group.folder)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        toggleFolder(group.folder);
                      }
                    }}
                  >
                    {IS_WINDOWS ? (
                      <>
                        <ChevronIcon open={!isCollapsed} />
                        <FolderIcon />
                      </>
                    ) : isCollapsed ? (
                      "▸ "
                    ) : (
                      "▾ "
                    )}
                    {IS_WINDOWS ? <span className="fname">{group.folder}</span> : group.folder}
                  </div>
                  {!isCollapsed && (
                    <div className="kids">
                      {group.kids.map((name) => {
                        const lastDot = name.lastIndexOf(".");
                        const stem =
                          lastDot > 0 ? name.slice(0, lastDot) : name;
                        const ext = lastDot > 0 ? name.slice(lastDot + 1) : "";
                        return (
                          <div
                            key={name}
                            className={`file${activeFile === name ? " open" : ""}`}
                            title={IS_WINDOWS ? `${name}\n${OPEN_HINT}` : undefined}
                            draggable
                            onDragStart={(e) => {
                              onStartMockDrag(name);
                              e.dataTransfer.setData("text/plain", name);
                              e.dataTransfer.effectAllowed = "copy";
                            }}
                            onDragEnd={onEndMockDrag}
                            onClick={(e) =>
                              onSelectFile(name, e.metaKey || e.ctrlKey)
                            }
                            role="button"
                            tabIndex={0}
                            onKeyDown={(e) => {
                              if (e.key === "Enter" || e.key === " ") {
                                onSelectFile(name, e.metaKey || e.ctrlKey);
                              }
                            }}
                          >
                            {IS_WINDOWS && <FileIcon ext={ext} />}
                            <span className="fname">{stem}</span>
                            {!IS_WINDOWS && <span className="ext">{ext}</span>}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>

        </>
        )}

        <div className="side-foot">
          {!IS_WINDOWS && <div className="tip">{kb("单击：在当前栏打开　⌘ + 单击：在新栏打开")}</div>}
          <div
            className="row"
            onClick={onOpenSettings}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") onOpenSettings();
            }}
          >
            {IS_WINDOWS ? (
              <>
                <GearIcon />
                设置
              </>
            ) : (
              "⚙︎　设置"
            )}
          </div>
        </div>
      </div>
    </aside>
  );
}
