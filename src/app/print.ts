/**
 * 打印 / 存储为 PDF：把当前栏渲染好的笔记放进一个只在打印时显示的容器，
 * 再打开系统打印对话框。屏幕上看不到这个容器（只在 @media print 下显示）。
 */
import { invoke } from "@tauri-apps/api/core";

const ROOT_ID = "print-root";

export async function printRenderedNote(html: string, title: string): Promise<void> {
  let root = document.getElementById(ROOT_ID);
  if (!root) {
    root = document.createElement("div");
    root.id = ROOT_ID;
    document.body.appendChild(root);
  }
  const article = document.createElement("article");
  article.className = "md print-doc";
  article.innerHTML = html; // 已经过 DOMPurify 过滤的渲染结果
  root.replaceChildren(article);

  // 存储为 PDF 时，系统用网页标题当默认文件名
  const prevTitle = document.title;
  document.title = title;
  try {
    await invoke("print_window");
  } finally {
    // 打印对话框关掉后再恢复标题（对话框是异步弹出的，稍等一下）
    window.setTimeout(() => {
      document.title = prevTitle;
    }, 1500);
  }
}
