import { defineConfig } from "vitest/config";

// 自动测试只测纯逻辑（渲染、路径、文件类型、任务清单），不启动界面
export default defineConfig({
  test: {
    include: ["src/**/*.test.ts"],
    environment: "node",
  },
});
