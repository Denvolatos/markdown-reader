import { useEffect, useRef } from "react";
import {
  exists,
  readTextFile,
  UnwatchFn,
  WatchEvent,
  watchImmediate,
} from "@tauri-apps/plugin-fs";
import { basename, dirname } from "../markdown/pathUtils";

interface UseFileWatcherOptions {
  filePath: string | null;
  enabled: boolean;
  currentContent: string;
  isDeleted: boolean;
  onUpdated: (newContent: string) => void | Promise<void>;
  onDeleted: () => void;
}

const DEBOUNCE_MS = 150;
const DELETE_RECHECK_MS = 150;

export function useFileWatcher({
  filePath,
  enabled,
  currentContent,
  isDeleted,
  onUpdated,
  onDeleted,
}: UseFileWatcherOptions): void {
  const lastContentRef = useRef(currentContent);
  const isDeletedRef = useRef(isDeleted);
  const onUpdatedRef = useRef(onUpdated);
  const onDeletedRef = useRef(onDeleted);

  lastContentRef.current = currentContent;
  isDeletedRef.current = isDeleted;
  onUpdatedRef.current = onUpdated;
  onDeletedRef.current = onDeleted;

  useEffect(() => {
    if (!filePath || !enabled) return;

    const parentDir = dirname(filePath);
    const targetName = basename(filePath);
    if (!parentDir || !targetName) return;

    let disposed = false;
    let unwatch: UnwatchFn | null = null;
    let debounceTimer: number | null = null;
    let checking = false;
    let pendingRecheck = false;

    const clearDebounce = () => {
      if (debounceTimer !== null) {
        window.clearTimeout(debounceTimer);
        debounceTimer = null;
      }
    };

    const stopWatch = () => {
      if (unwatch) {
        try {
          unwatch();
        } catch {
          // 忽略已失效监听句柄的关闭异常
        }
        unwatch = null;
      }
    };

    const isRelevantEvent = (event: WatchEvent): boolean => {
      if (!event.paths || event.paths.length === 0) return true;
      return event.paths.some((p) => {
        const normalized = p.replace(/\\/g, "/");
        return (
          normalized === filePath ||
          normalized.endsWith(`/${targetName}`) ||
          normalized === parentDir
        );
      });
    };

    const startWatch = async () => {
      if (disposed) return;
      stopWatch();
      try {
        const fn = await watchImmediate(
          parentDir,
          (event) => {
            if (disposed || !isRelevantEvent(event)) return;
            scheduleCheck();
          },
          { recursive: false },
        );
        if (disposed) {
          try {
            fn();
          } catch {
            // 忽略
          }
          return;
        }
        unwatch = fn;
      } catch {
        // 目录不可监听时保持静默，不崩溃
      }
    };

    const runCheck = async () => {
      if (disposed) return;
      if (checking) {
        pendingRecheck = true;
        return;
      }
      checking = true;
      try {
        let stillExists = false;
        try {
          stillExists = await exists(filePath);
        } catch {
          stillExists = false;
        }

        if (!stillExists) {
          await new Promise((r) => window.setTimeout(r, DELETE_RECHECK_MS));
          if (disposed) return;
          try {
            stillExists = await exists(filePath);
          } catch {
            stillExists = false;
          }
          if (!stillExists) {
            if (!isDeletedRef.current) {
              isDeletedRef.current = true;
              onDeletedRef.current();
            }
            return;
          }
        }

        let nextContent: string | null = null;
        try {
          nextContent = await readTextFile(filePath);
        } catch {
          await new Promise((r) => window.setTimeout(r, 80));
          if (disposed) return;
          try {
            nextContent = await readTextFile(filePath);
          } catch {
            nextContent = null;
          }
        }

        if (disposed || nextContent === null) return;

        if (nextContent !== lastContentRef.current || isDeletedRef.current) {
          lastContentRef.current = nextContent;
          isDeletedRef.current = false;
          await onUpdatedRef.current(nextContent);
          // 很多编辑器用「写临时文件再改名替换」，重读后重新挂监听确保稳定
          if (!disposed) {
            await startWatch();
          }
        }
      } finally {
        checking = false;
        if (pendingRecheck && !disposed) {
          pendingRecheck = false;
          scheduleCheck();
        }
      }
    };

    const scheduleCheck = () => {
      clearDebounce();
      debounceTimer = window.setTimeout(() => {
        debounceTimer = null;
        void runCheck();
      }, DEBOUNCE_MS);
    };

    void startWatch();

    return () => {
      disposed = true;
      clearDebounce();
      stopWatch();
    };
  }, [filePath, enabled]);
}
