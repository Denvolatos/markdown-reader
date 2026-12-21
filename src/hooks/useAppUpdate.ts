/**
 * 软件内更新：查新版本 → 下载（带进度）→ 确认没有未保存的修改 → 安装并重启。
 * Mac 直接替换软件本体；Windows 运行安装包，软件会被强制退出，所以装之前必须先问未保存的修改。
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { relaunch } from "@tauri-apps/plugin-process";
import { check, type Update } from "@tauri-apps/plugin-updater";

export type AppUpdateState =
  | { kind: "idle" }
  | { kind: "checking" }
  | { kind: "latest" }
  | { kind: "available"; version: string; notes: string }
  | { kind: "downloading"; version: string; percent: number | null }
  /** 已下载好，等用户安装 */
  | { kind: "ready"; version: string }
  | { kind: "installing"; version: string }
  | { kind: "error"; msg: string };

/** 点过「以后再说」的版本，不再主动弹提示（设置 → 关于里仍然能更新） */
const DISMISSED_KEY = "update-dismissed-version";
const CHECK_TIMEOUT_MS = 15_000;
const AUTO_CHECK_DELAY_MS = 4_000;

function readDismissed(): string | null {
  try {
    return window.localStorage.getItem(DISMISSED_KEY);
  } catch {
    return null;
  }
}

export function downloadPercent(received: number, total: number | undefined): number | null {
  if (!total || total <= 0) return null;
  return Math.min(100, Math.floor((received / total) * 100));
}

export interface AppUpdateController {
  state: AppUpdateState;
  /** 要主动提示的新版本；没有就是 null */
  noticeVersion: string | null;
  checkNow: () => Promise<void>;
  install: () => Promise<void>;
  dismissNotice: () => void;
}

export function useAppUpdate(opts: {
  /** 启动后自动查一次（只有主窗口、设置里开着时） */
  autoCheck: boolean;
  /** 本窗口有未保存的修改时询问；返回 false 表示用户取消 */
  guardAllDirty: () => Promise<boolean>;
  showToast: (msg: string) => void;
}): AppUpdateController {
  const { autoCheck, showToast } = opts;
  const [state, setState] = useState<AppUpdateState>({ kind: "idle" });
  const [noticeVersion, setNoticeVersion] = useState<string | null>(null);
  const updateRef = useRef<Update | null>(null);
  const downloadedRef = useRef(false);
  const busyRef = useRef(false);
  const guardRef = useRef(opts.guardAllDirty);
  guardRef.current = opts.guardAllDirty;

  const runCheck = useCallback(async (silent: boolean) => {
    // 正在下载或安装、或已经下载好时，不重新检查
    if (busyRef.current || downloadedRef.current) return;
    busyRef.current = true;
    if (!silent) setState({ kind: "checking" });
    try {
      const found = await check({ timeout: CHECK_TIMEOUT_MS });
      updateRef.current = found;
      if (found) {
        setState({ kind: "available", version: found.version, notes: found.body ?? "" });
        if (silent && readDismissed() !== found.version) setNoticeVersion(found.version);
      } else {
        setState({ kind: "latest" });
      }
    } catch (err) {
      console.warn("检查更新失败", err);
      // 自动检查失败（多半是没网）不打扰用户
      if (!silent) setState({ kind: "error", msg: "暂时查不到更新，可能是网络问题" });
    } finally {
      busyRef.current = false;
    }
  }, []);

  const checkNow = useCallback(() => runCheck(false), [runCheck]);

  const install = useCallback(async () => {
    const update = updateRef.current;
    if (!update || busyRef.current) return;
    busyRef.current = true;
    setNoticeVersion(null);
    const { version } = update;
    try {
      if (!downloadedRef.current) {
        let total: number | undefined;
        let received = 0;
        setState({ kind: "downloading", version, percent: null });
        await update.download((event) => {
          if (event.event === "Started") {
            total = event.data.contentLength;
          } else if (event.event === "Progress") {
            received += event.data.chunkLength;
            setState({ kind: "downloading", version, percent: downloadPercent(received, total) });
          }
        });
        downloadedRef.current = true;
      }
      setState({ kind: "ready", version });

      if (!(await guardRef.current())) return;
      if (await invoke<boolean>("other_windows_dirty")) {
        showToast("别的窗口里还有没保存的修改，先处理好再更新");
        return;
      }

      setState({ kind: "installing", version });
      // Windows 上这一步会直接退出软件，由安装包重新打开
      await update.install();
      await relaunch();
    } catch (err) {
      console.warn("更新失败", err);
      setState({
        kind: "error",
        msg: downloadedRef.current ? "安装没有成功" : "下载没有成功",
      });
      downloadedRef.current = false;
      updateRef.current = null;
    } finally {
      busyRef.current = false;
    }
  }, [showToast]);

  const dismissNotice = useCallback(() => {
    setNoticeVersion((v) => {
      if (v) {
        try {
          window.localStorage.setItem(DISMISSED_KEY, v);
        } catch {
          // 存不了就算了，下次启动再提示
        }
      }
      return null;
    });
  }, []);

  useEffect(() => {
    if (!autoCheck) return;
    const t = window.setTimeout(() => void runCheck(true), AUTO_CHECK_DELAY_MS);
    return () => window.clearTimeout(t);
  }, [autoCheck, runCheck]);

  return { state, noticeVersion, checkNow, install, dismissNotice };
}
