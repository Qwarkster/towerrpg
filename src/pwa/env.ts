/**
 * Secure-context and platform detection for the TowerRPG PWA shell.
 * Plain LAN HTTP is not a secure context, so service workers, CacheStorage and
 * install promotion are unavailable there; the shell degrades to a notice.
 */

export interface PwaEnvironment {
  readonly secureContext: boolean;
  readonly serviceWorkerSupported: boolean;
  readonly standalone: boolean;
  readonly ios: boolean;
  readonly touchDevice: boolean;
  readonly canRegisterServiceWorker: boolean;
}

type NavigatorWithStandalone = Navigator & {
  readonly standalone?: boolean;
  readonly userAgentData?: { readonly platform?: string };
};

export function detectPwaEnvironment(win: Window = window): PwaEnvironment {
  const nav = win.navigator as NavigatorWithStandalone | undefined;
  const secureContext = win.isSecureContext === true;
  const container = nav?.serviceWorker as ServiceWorkerContainer | undefined;
  const serviceWorkerSupported = Boolean(container && typeof container.register === "function");
  let standalone = nav?.standalone === true;
  if (typeof win.matchMedia === "function") {
    try {
      standalone = standalone || win.matchMedia("(display-mode: standalone)").matches === true;
    } catch {
      // matchMedia can throw in odd embeds; treat as not standalone.
    }
  }
  const userAgent = nav?.userAgent ?? "";
  const platform = nav?.platform ?? nav?.userAgentData?.platform ?? "";
  const touchPoints = typeof nav?.maxTouchPoints === "number" ? nav.maxTouchPoints : 0;
  const ios = /iPad|iPhone|iPod/i.test(userAgent) || (platform === "MacIntel" && touchPoints > 1);
  const touchDevice = touchPoints > 0 || /Android|Mobile/i.test(userAgent);
  return {
    secureContext,
    serviceWorkerSupported,
    standalone,
    ios,
    touchDevice,
    canRegisterServiceWorker: secureContext && serviceWorkerSupported,
  };
}
