/** Лёгкая точка входа для старта браузера, без загрузки репозиториев и Firebase SDK. */
import { dataBackend } from "./backend";
import { edition } from "./edition";
import { installGameDiagnostics } from "./server/gameDiagnostics";

export { preloadData } from "./firebase";

export function startGameDiagnostics(): void {
  if (edition() === "agency" && dataBackend() === "server") installGameDiagnostics();
}
