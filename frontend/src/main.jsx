import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import DemoView from "./views/DemoView.jsx";

createRoot(document.getElementById("root")).render(
  <StrictMode>
    <DemoView />
  </StrictMode>,
);
