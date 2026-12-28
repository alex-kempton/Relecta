import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./styles.css";

// A file or link dropped on the window would otherwise open in place of the app.
// Words can still be dropped where one can write.
for (const kind of ["dragover", "drop"] as const) {
  window.addEventListener(kind, (e) => {
    // Where files belong, they go to the file field by themselves.
    if (e.defaultPrevented || (e.target instanceof Element && e.target.matches(".drop-zone input"))) return;
    const writable = e.target instanceof Element && e.target.closest("input, textarea, [contenteditable=true]");
    if (writable && !e.dataTransfer?.types.includes("Files")) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = "none";
  });
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
