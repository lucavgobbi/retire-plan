import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { initTheme } from "./theme";
import "./styles.css";

initTheme();
const root = document.getElementById("root");
if (!root) throw new Error("RetirePlan root element is missing.");
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
