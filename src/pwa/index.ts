import { detectPwaEnvironment, type PwaEnvironment } from "./env";
import { createInstallController, type InstallController } from "./install";
import { registerPwa, type RegisterPwaResult, type RegisterStatus } from "./register";
import { PwaShellView } from "./ui";
import type { UpdateFlow } from "./update";

let stylesRequested = false;
function ensureStyles(): void {
  if (stylesRequested || typeof document === "undefined") return;
  stylesRequested = true;
  // Same pattern as the HUD: Vite bundles the CSS; under node:test (tsx) the
  // .css extension is unknown, so ignore the rejection and test DOM unstyled.
  const importer = import("./pwa.css") as Promise<unknown>;
  importer.catch(() => undefined);
}

export interface PwaDiagnostics {
  readonly secureContext: boolean;
  readonly serviceWorkerSupported: boolean;
  readonly standalone: boolean;
  readonly ios: boolean;
  registration: RegisterStatus | "pending";
  updateWaiting: boolean;
  reloadRequested: boolean;
  error: string | null;
}

export interface InitPwaOptions {
  readonly win?: Window;
  readonly doc?: Document;
  readonly enableServiceWorker?: boolean;
  readonly swUrl?: string;
  readonly scope?: string;
  readonly reload?: () => void;
}

export interface PwaHandle {
  readonly root: HTMLElement | null;
  readonly view: PwaShellView | null;
  readonly environment: PwaEnvironment;
  readonly diagnostics: PwaDiagnostics;
  readonly ready: Promise<RegisterPwaResult>;
  destroy(): void;
}

let activeHandle: PwaHandle | null = null;

function isProductionBuild(): boolean {
  try {
    // Vite replaces `import.meta.env.PROD` at build time; under tsx/node:test
    // `import.meta.env` is undefined and the access throws, so treat it as dev.
    return import.meta.env.PROD === true;
  } catch {
    return false;
  }
}

function serviceWorkerEnabled(win: Window, override: boolean | undefined): boolean {
  if (override !== undefined) return override;
  try {
    const flag = new URLSearchParams(win.location.search).get("sw");
    if (flag === "1") return true;
    if (flag === "0") return false;
  } catch {
    // ignore malformed locations
  }
  return isProductionBuild();
}

/**
 * Mounts the PWA shell seam: degraded LAN-HTTP notice, install / iOS note and
 * waiting-worker update prompt, plus secure-context-gated service worker
 * registration. Idempotent per document; returns a handle for teardown/tests.
 */
export function initPwaShell(options: InitPwaOptions = {}): PwaHandle {
  const win = options.win ?? (typeof window !== "undefined" ? window : undefined);
  if (!win || !win.document) {
    const environment = detectPwaEnvironment(win as unknown as Window);
    const diagnostics: PwaDiagnostics = {
      secureContext: environment.secureContext,
      serviceWorkerSupported: environment.serviceWorkerSupported,
      standalone: environment.standalone,
      ios: environment.ios,
      registration: "unsupported",
      updateWaiting: false,
      reloadRequested: false,
      error: null,
    };
    return { root: null, view: null, environment, diagnostics, ready: Promise.resolve({ status: "unsupported", environment, registration: null, updateFlow: null }), destroy() {} };
  }
  const doc = options.doc ?? win.document;
  if (activeHandle && activeHandle.root && activeHandle.root.ownerDocument === doc && activeHandle.root.isConnected) {
    return activeHandle;
  }
  ensureStyles();

  const environment = detectPwaEnvironment(win);
  const diagnostics: PwaDiagnostics = {
    secureContext: environment.secureContext,
    serviceWorkerSupported: environment.serviceWorkerSupported,
    standalone: environment.standalone,
    ios: environment.ios,
    registration: "pending",
    updateWaiting: false,
    reloadRequested: false,
    error: null,
  };
  (win as unknown as { __towerrpgPwa?: PwaDiagnostics }).__towerrpgPwa = diagnostics;

  let install: InstallController | null = null;
  let updateFlow: UpdateFlow | null = null;
  let destroyed = false;

  const view = new PwaShellView({
    doc,
    onInstallPrompt: () => {
      void install?.prompt();
    },
  });
  view.setStandalone(environment.standalone);
  view.setInsecure(!environment.secureContext);

  install = createInstallController(win, (available) => {
    if (destroyed || environment.standalone) return;
    if (available) view.setInstallKind("prompt");
    else if (environment.ios) view.setInstallKind("ios");
    else view.setInstallKind(null);
  });
  if (environment.ios && !environment.standalone) view.setInstallKind("ios");

  const target = doc.getElementById("app") ?? doc.body;
  target.append(view.root);

  const registration = registerPwa({
    win,
    swUrl: options.swUrl,
    scope: options.scope,
    enabled: serviceWorkerEnabled(win, options.enableServiceWorker),
    reload: options.reload,
    onRegistered: (reg) => {
      diagnostics.registration = "registered";
      diagnostics.updateWaiting = Boolean(reg.waiting);
    },
    onUpdateAvailable: (flow) => {
      updateFlow = flow;
      if (destroyed) return;
      diagnostics.updateWaiting = true;
      view.setUpdateAvailable(true, () => {
        diagnostics.reloadRequested = true;
        flow.applyUpdate();
      });
    },
    onError: (error) => {
      diagnostics.registration = "error";
      diagnostics.error = error instanceof Error ? error.message : String(error);
    },
  })
    .then((result) => {
      diagnostics.registration = result.status;
      if (result.updateFlow) updateFlow = result.updateFlow;
      return result;
    })
    .catch((error: unknown) => {
      diagnostics.registration = "error";
      diagnostics.error = error instanceof Error ? error.message : String(error);
      const result: RegisterPwaResult = { status: "error", environment, registration: null, updateFlow: null, error };
      return result;
    });

  const handle: PwaHandle = {
    root: view.root,
    view,
    environment,
    diagnostics,
    ready: registration,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      install?.dispose();
      updateFlow?.dispose();
      view.destroy();
      if (activeHandle === handle) activeHandle = null;
    },
  };
  activeHandle = handle;
  return handle;
}
