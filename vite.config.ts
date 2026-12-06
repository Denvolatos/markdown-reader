import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
// @ts-expect-error type error without @types/node package
import process from "node:process";
const host = process.env.TAURI_DEV_HOST;

const ALLOWED_TEST_ACTIONS = new Set([
  "open_test_note",
  "scroll_pane",
  "inspect_state",
  "get_ui_state",
  "update_settings",
  "zoom_action",
  "test_settings_search",
  "reload_app",
  "multipane_cmd",
]);

function devTestBridge(): Plugin {
  return {
    name: "md-reader-dev-test-bridge",
    apply: "serve",
    configureServer(server) {
      const pending = new Map<
        string,
        {
          resolve: (value: unknown) => void;
          timer: ReturnType<typeof setTimeout>;
        }
      >();

      server.ws.on("md-reader:test-res", (payload: unknown) => {
        if (!payload || typeof payload !== "object") return;
        const msg = payload as { id?: string };
        if (!msg.id) return;
        const entry = pending.get(msg.id);
        if (!entry) return;
        clearTimeout(entry.timer);
        pending.delete(msg.id);
        entry.resolve(payload);
      });

      server.middlewares.use("/__dev_test", (req, res, next) => {
        if (req.method !== "POST") {
          next();
          return;
        }

        const chunks: Uint8Array[] = [];
        let total = 0;
        req.on("data", (chunk: Uint8Array) => {
          total += chunk.length;
          if (total <= 32768) chunks.push(chunk);
        });

        req.on("end", () => {
          res.setHeader("Content-Type", "application/json");
          try {
            const raw = Buffer.concat(chunks).toString("utf8");
            const body = JSON.parse(raw || "{}") as {
              action?: string;
              filename?: string;
              ratio?: number;
              probe?: string;
              settingsPatch?: Record<string, unknown>;
              zoom?: string;
              query?: string;
              cmd?: Record<string, unknown>;
            };

            if (!body.action || !ALLOWED_TEST_ACTIONS.has(body.action)) {
              res.statusCode = 400;
              res.end(JSON.stringify({ ok: false, error: "unsupported action" }));
              return;
            }

            if (
              body.filename !== undefined &&
              (typeof body.filename !== "string" ||
                body.filename.includes("/") ||
                body.filename.includes("\\") ||
                body.filename.includes(".."))
            ) {
              res.statusCode = 400;
              res.end(JSON.stringify({ ok: false, error: "invalid filename" }));
              return;
            }

            const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
            const waitPromise = new Promise<unknown>((resolve) => {
              const timer = setTimeout(() => {
                pending.delete(id);
                resolve({ ok: false, error: "webview timeout" });
              }, 5000);
              pending.set(id, { resolve, timer });
            });

            server.ws.send("md-reader:test-cmd", {
              id,
              action: body.action,
              filename: body.filename,
              ratio: body.ratio,
              probe: body.probe,
              settingsPatch: body.settingsPatch,
              zoom: body.zoom,
              query: body.query,
              cmd: body.cmd,
              // 仓库所在文件夹：测试命令要从仓库里的「测试笔记」打开文件
              repoRoot: process.cwd(),
            });

            void waitPromise.then((result) => {
              res.end(JSON.stringify(result));
            });
          } catch (err) {
            res.statusCode = 400;
            res.end(
              JSON.stringify({
                ok: false,
                error: err instanceof Error ? err.message : String(err),
              }),
            );
          }
        });
      });
    },
  };
}

// https://vite.dev/config/
export default defineConfig(() => ({
  plugins: [react(), devTestBridge()],

  // Vite options tailored for Tauri development and only applied in `tauri dev` or `tauri build`
  //
  // 1. prevent Vite from obscuring rust errors
  clearScreen: false,
  // 2. tauri expects a fixed port, fail if that port is not available
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      // 3. tell Vite to ignore watching `src-tauri`
      ignored: ["**/src-tauri/**"],
    },
  },
}));
