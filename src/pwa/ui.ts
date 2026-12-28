/**
 * PWA shell seam DOM: degraded LAN-HTTP notice, update reload prompt and
 * install / iOS Add-to-Home-Screen affordance. Built with createElement and
 * textContent only (no innerHTML, no external assets), mounted outside
 * #hud-root so the HUD bridge contract and fixtures are untouched.
 */

export type InstallBannerKind = "prompt" | "ios" | null;

export interface PwaShellViewOptions {
  readonly doc: Document;
  readonly onInstallPrompt?: () => void;
}

function makeEl<K extends keyof HTMLElementTagNameMap>(
  doc: Document,
  tag: K,
  className: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export class PwaShellView {
  readonly root: HTMLElement;
  readonly httpBanner: HTMLElement;
  readonly updateBanner: HTMLElement;
  readonly installBanner: HTMLElement;

  private readonly httpText: HTMLElement;
  private readonly httpDismiss: HTMLButtonElement;
  private readonly updateReload: HTMLButtonElement;
  private readonly updateLater: HTMLButtonElement;
  private readonly installText: HTMLElement;
  private readonly installAction: HTMLButtonElement;
  private readonly installDismiss: HTMLButtonElement;

  private httpVisible = false;
  private httpDismissed = false;
  private updateVisible = false;
  private installKind: InstallBannerKind = null;
  private installDismissed = false;
  private reloadHandler: (() => void) | null = null;

  constructor(options: PwaShellViewOptions) {
    const doc = options.doc;
    this.root = makeEl(doc, "div", "pwa-layer");
    this.root.id = "pwa-root";
    this.root.setAttribute("data-testid", "pwa-root");
    this.root.setAttribute("data-insecure", "false");
    this.root.setAttribute("data-standalone", "false");

    const rail = makeEl(doc, "div", "pwa-rail");

    // 1. Degraded-mode notice for plain LAN HTTP (!isSecureContext).
    this.httpText = makeEl(doc, "p", "pwa-banner-text");
    this.httpDismiss = makeEl(doc, "button", "pwa-icon-btn", "×");
    this.httpDismiss.type = "button";
    this.httpDismiss.setAttribute("aria-label", "Dismiss LAN HTTP notice");
    this.httpDismiss.setAttribute("data-testid", "pwa-http-dismiss");
    this.httpDismiss.addEventListener("click", () => {
      this.httpDismissed = true;
      this.applyVisibility();
    });
    this.httpBanner = makeEl(doc, "div", "pwa-banner pwa-banner-http");
    this.httpBanner.setAttribute("role", "note");
    this.httpBanner.setAttribute("aria-label", "Connection mode");
    this.httpBanner.setAttribute("data-testid", "pwa-http-banner");
    this.httpBanner.hidden = true;
    this.httpBanner.append(this.httpText, this.httpDismiss);

    // 2. Waiting-worker update prompt (user-confirmed reload).
    const updateText = makeEl(doc, "p", "pwa-banner-text", "A new version of TowerRPG is ready.");
    this.updateReload = makeEl(doc, "button", "pwa-btn pwa-btn-primary", "Reload");
    this.updateReload.type = "button";
    this.updateReload.setAttribute("data-testid", "pwa-update-reload");
    this.updateReload.addEventListener("click", () => {
      const handler = this.reloadHandler;
      if (handler) handler();
      else this.setUpdateAvailable(false);
    });
    this.updateLater = makeEl(doc, "button", "pwa-btn", "Later");
    this.updateLater.type = "button";
    this.updateLater.setAttribute("data-testid", "pwa-update-later");
    this.updateLater.addEventListener("click", () => this.setUpdateAvailable(false));
    const updateActions = makeEl(doc, "div", "pwa-banner-actions");
    updateActions.append(this.updateReload, this.updateLater);
    this.updateBanner = makeEl(doc, "div", "pwa-banner pwa-banner-update");
    this.updateBanner.setAttribute("role", "status");
    this.updateBanner.setAttribute("data-testid", "pwa-update-banner");
    this.updateBanner.hidden = true;
    this.updateBanner.append(updateText, updateActions);

    // 3. Install affordance (beforeinstallprompt) / iOS Add-to-Home-Screen note.
    this.installText = makeEl(doc, "p", "pwa-banner-text");
    this.installAction = makeEl(doc, "button", "pwa-btn pwa-btn-primary", "Install");
    this.installAction.type = "button";
    this.installAction.setAttribute("data-testid", "pwa-install");
    this.installAction.addEventListener("click", () => {
      if (this.installKind === "prompt") options.onInstallPrompt?.();
      else this.setInstallKind(null);
    });
    this.installDismiss = makeEl(doc, "button", "pwa-icon-btn", "×");
    this.installDismiss.type = "button";
    this.installDismiss.setAttribute("aria-label", "Dismiss install notice");
    this.installDismiss.setAttribute("data-testid", "pwa-install-dismiss");
    this.installDismiss.addEventListener("click", () => {
      this.installDismissed = true;
      this.applyVisibility();
    });
    const installActions = makeEl(doc, "div", "pwa-banner-actions");
    installActions.append(this.installAction, this.installDismiss);
    this.installBanner = makeEl(doc, "div", "pwa-banner pwa-banner-install");
    this.installBanner.setAttribute("role", "status");
    this.installBanner.setAttribute("data-testid", "pwa-install-banner");
    this.installBanner.hidden = true;
    this.installBanner.append(this.installText, installActions);

    rail.append(this.httpBanner, this.updateBanner, this.installBanner);
    this.root.append(rail);
  }

  setInsecure(insecure: boolean): void {
    if (insecure && !this.httpVisible) this.httpDismissed = false;
    this.httpVisible = insecure;
    this.root.setAttribute("data-insecure", insecure ? "true" : "false");
    this.applyVisibility();
  }

  setUpdateAvailable(visible: boolean, onReload?: () => void): void {
    this.updateVisible = visible;
    if (visible && onReload) this.reloadHandler = onReload;
    if (!visible) this.reloadHandler = null;
    this.root.setAttribute("data-update", visible ? "true" : "false");
    this.applyVisibility();
  }

  setInstallKind(kind: InstallBannerKind): void {
    if (kind && this.installKind !== kind) this.installDismissed = false;
    this.installKind = kind;
    this.root.setAttribute("data-install", kind ?? "none");
    this.applyVisibility();
  }

  setStandalone(standalone: boolean): void {
    this.root.setAttribute("data-standalone", standalone ? "true" : "false");
  }

  private applyVisibility(): void {
    this.httpBanner.hidden = !(this.httpVisible && !this.httpDismissed);
    this.httpText.textContent =
      "LAN HTTP: offline play and install promotion are unavailable. Use the Tailscale HTTPS address to install TowerRPG.";

    this.updateBanner.hidden = !this.updateVisible;

    const showInstall = this.installKind !== null && !this.installDismissed;
    this.installBanner.hidden = !showInstall;
    if (this.installKind === "ios") {
      this.installText.textContent = "Add TowerRPG to your Home Screen: tap Share, then “Add to Home Screen”.";
      this.installAction.textContent = "Got it";
      this.installAction.setAttribute("aria-label", "Dismiss Add to Home Screen instructions");
    } else {
      this.installText.textContent = "Install TowerRPG for offline play and a Home Screen icon.";
      this.installAction.textContent = "Install";
      this.installAction.setAttribute("aria-label", "Install TowerRPG");
    }
  }

  destroy(): void {
    this.root.remove();
  }
}
