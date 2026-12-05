/**
 * 同步滚动：同一个文件开在几栏里时，滚动一栏，其他栏按比例跟着滚（设置里开关）。
 */
import type { MutableRefObject } from "react";
import { useCallback, useRef } from "react";
import type { AppSettings, PaneState } from "../types";

export function useSyncScroll(
  settingsRef: MutableRefObject<AppSettings>,
  panesRef: MutableRefObject<PaneState[]>,
) {
  const syncLockRef = useRef<Set<string>>(new Set());
  const syncScrollFrom = useCallback((pid: string, ratio: number) => {
    if (!settingsRef.current.syncScroll) return;
    if (syncLockRef.current.has(pid)) return;
    const path = panesRef.current.find((p) => p.id === pid)?.doc?.path;
    if (!path) return;
    for (const p of panesRef.current) {
      if (p.id === pid || p.doc?.path !== path) continue;
      const body = document.querySelector<HTMLElement>(
        `[data-pane-id="${p.id}"] .pane-body`,
      );
      if (!body) continue;
      const max = body.scrollHeight - body.clientHeight;
      if (max <= 0) continue;
      syncLockRef.current.add(p.id);
      body.scrollTop = ratio * max;
      window.setTimeout(() => syncLockRef.current.delete(p.id), 80);
    }
  }, []);

  return syncScrollFrom;
}
