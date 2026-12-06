import { ACTIVITY_ASSET, ACTIVITY_ERROR_NAMES, type ACTIVITY_FAULTS, type ActivitySurface } from "../../core/activity";

type Context = { surface: ActivitySurface; code: string };
type Diagnostic = Context & { kind: (typeof ACTIVITY_FAULTS)[number]; asset?: string; error?: string; line?: number; column?: number };

function gameContext(): Context | null {
  const match = /^\/(host|screen|play|vote)\/(\d{6})\/?$/.exec(window.location.pathname);
  const code = match?.[2];
  return code ? { surface: match?.[1] as ActivitySurface, code } : null;
}

function assetPath(url: string): string | undefined {
  if (!url) return undefined;
  try {
    const asset = new URL(url, window.location.origin);
    if (asset.origin === window.location.origin && ACTIVITY_ASSET.test(asset.pathname)) return asset.pathname;
  } catch {
    return undefined;
  }
  return undefined;
}

function errorName(value: unknown): string | undefined {
  return value instanceof Error ? ACTIVITY_ERROR_NAMES.find((name) => name === value.name) : undefined;
}

export function installGameDiagnostics(): void {
  const recent = new Map<string, number>();
  let pendingOffline: Diagnostic | null = null;

  function report(event: Diagnostic) {
    const now = Date.now();
    const key = [event.surface, event.code, event.kind, event.asset, event.line, event.error].join(":");
    if (now - (recent.get(key) ?? 0) < 60_000) return;
    if (recent.size >= 24) recent.delete(recent.keys().next().value ?? "");
    recent.set(key, now);
    void fetch("/api/activity/fault", {
      method: "POST",
      headers: { "content-type": "application/json", "x-joyrest": "1" },
      credentials: "same-origin",
      keepalive: true,
      body: JSON.stringify(event),
    }).catch(() => undefined);
  }

  window.addEventListener("error", (event: Event) => {
    const context = gameContext();
    if (!context) return;
    if (event instanceof ErrorEvent) {
      const error = errorName(event.error);
      const asset = assetPath(event.filename);
      if (error || asset) report({ ...context, kind: "script", asset, error, line: event.lineno, column: event.colno });
    } else if (event.target instanceof HTMLScriptElement || event.target instanceof HTMLLinkElement) {
      const asset = assetPath(event.target instanceof HTMLScriptElement ? event.target.src : event.target.href);
      if (asset) report({ ...context, kind: "resource", asset });
    }
  }, true);

  window.addEventListener("unhandledrejection", (event) => {
    const context = gameContext();
    const error = errorName(event.reason);
    if (context && error) report({ ...context, kind: "promise", error });
  });

  window.addEventListener("vite:preloadError", () => {
    const context = gameContext();
    if (context) report({ ...context, kind: "resource" });
  });

  window.addEventListener("offline", () => {
    const context = gameContext();
    if (context) pendingOffline = { ...context, kind: "offline" };
  });
  window.addEventListener("online", () => {
    if (pendingOffline) report(pendingOffline);
    pendingOffline = null;
  });
}
