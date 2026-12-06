import React from "react";
import ReactDOM from "react-dom/client";
import "katex/dist/katex.min.css";
import App from "./App";
import "./styles/pdf-text-layer.css";
import "./styles/theme.css";
// Windows 外观：只在 html[data-platform="windows"] 下生效，Mac 不受影响
import "./styles/windows.css";
import { IS_WINDOWS } from "./app/platform";

if (IS_WINDOWS) {
  document.documentElement.dataset.platform = "windows";
}

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
