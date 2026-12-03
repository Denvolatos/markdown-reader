import { useEffect, useRef } from "react";
import { UnwatchFn, WatchEvent, watchImmediate } from "@tauri-apps/plugin-fs";

interface UseFolderWatcherOptions {
  folderPath: string | null;
  enabled: boolean;
  onChanged: () => void | Promise<void>;
}

const DEBOUNCE_MS = 300;
const IGNORED_SEGMENTS = ["/.git/", "/.obsidian/", "/.trash/", "/node_modules/"];

function isIgnoredWatchEvent(event: WatchEvent): boolean {
  if (!event.paths || event.paths.length === 0) return false;
  return event.paths.every((raw) => {
    const p = raw.replace(/\\/g, "/");
    const last = p.split("/").pop() ?? "";
    if (last === ".DS_Store" || last.startsWith(".")) return true;
    return IGNORED_SEGMENTS.some((seg) => p.includes(seg));
  });
}

export function useFolderWatcher({
  folderPath,
  enabled,
  onChanged,
}: UseFolderWatcherOptions): void {
  const onChangedRef = useRef(onChanged);
  onChangedRef.current = onChanged;

  useEffect(() => {
    if (!folderPath || !enabled) return;

    let disposed = false;
    let unwatch: UnwatchFn | null = null;
    let timer: number | null = null;

    const clearTimer = () => {
      if (timer !== null) {
        window.clearTimeout(timer);
        timer = null;
      }
    };

    const scheduleRefresh = () => {
      clearTimer();
      timer = window.setTimeout(() => {
        timer = null;
        if (!disposed) {
          void onChangedRef.current();
        }
      }, DEBOUNCE_MS);
    };

    void (async () => {
      try {
        const fn = await watchImmediate(
          folderPath,
          (event) => {
            if (disposed || isIgnoredWatchEvent(event)) return;
            scheduleRefresh();
          },
          { recursive: true },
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
        // 无法监听时静默降级
      }
    })();

    return () => {
      disposed = true;
      clearTimer();
      if (unwatch) {
        try {
          unwatch();
        } catch {
          // 忽略
        }
        unwatch = null;
      }
    };
  }, [folderPath, enabled]);
}
