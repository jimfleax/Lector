import "@fontsource/eb-garamond/latin-400.css";
import "@fontsource/eb-garamond/latin-400-italic.css";
import "@fontsource/eb-garamond/latin-500.css";
import "@fontsource/eb-garamond/latin-600.css";
import "@fontsource/geist-sans/400.css";
import "@fontsource/geist-sans/500.css";
import "./index.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { SpeedInsights } from "@vercel/speed-insights/react";
import { App } from "./App.js";
import { migrateLegacyHashIfNeeded } from "./router.js";
import { DesktopTitleBar } from "./shell/DesktopTitleBar.js";

migrateLegacyHashIfNeeded();

const rootElement = document.getElementById("root");
if (!rootElement) {
  throw new Error("Root element not found");
}

createRoot(rootElement).render(
  <StrictMode>
    <DesktopTitleBar />
    <div className="lector-app-scroll">
      <App />
    </div>
    <SpeedInsights />
  </StrictMode>,
);
