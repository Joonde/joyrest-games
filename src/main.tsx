import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
// Запуск браузерных служб без загрузки всего слоя данных.
import { preloadData, startGameDiagnostics } from "./data/browser";
import { applyTheme, getTheme } from "./themes/registry";
import { studioThemeId } from "./themes/studioTheme";
import "./fonts.css";
import "./styles.css";

startGameDiagnostics();

// Тема студии этого устройства (тёмная по умолчанию или светлая); экраны игры ставят тему сессии сами.
applyTheme(getTheme(studioThemeId()));

// Экранам с игрой нужен Firebase: начинаем качать его сразу, параллельно с кодом экрана.
// Главной, вводу кода и витрине стиля он не нужен.
if (!/^\/(j|brand)?\/?$/.test(window.location.pathname)) preloadData();

const root = document.getElementById("root");
if (root) {
  createRoot(root).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}
