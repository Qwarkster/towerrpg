export interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  readonly userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform?: string }>;
}

export interface InstallController {
  readonly available: boolean;
  prompt(): Promise<"accepted" | "dismissed" | "unavailable">;
  dispose(): void;
}

/**
 * Wraps the Chromium `beforeinstallprompt` event: the default mini-infobar is
 * suppressed and the shell shows its own accessible Install affordance.
 */
export function createInstallController(
  win: Window,
  onAvailabilityChange: (available: boolean, event: BeforeInstallPromptEvent | null) => void,
): InstallController {
  let deferred: BeforeInstallPromptEvent | null = null;

  const onBeforeInstallPrompt = (event: Event): void => {
    const promptEvent = event as BeforeInstallPromptEvent;
    if (typeof promptEvent.preventDefault === "function") promptEvent.preventDefault();
    deferred = promptEvent;
    onAvailabilityChange(true, promptEvent);
  };
  const onInstalled = (): void => {
    deferred = null;
    onAvailabilityChange(false, null);
  };

  win.addEventListener?.("beforeinstallprompt", onBeforeInstallPrompt);
  win.addEventListener?.("appinstalled", onInstalled);

  return {
    get available() {
      return deferred !== null;
    },
    async prompt() {
      const event = deferred;
      if (!event) return "unavailable";
      deferred = null;
      try {
        await event.prompt();
        const choice = event.userChoice ? await event.userChoice : { outcome: "dismissed" as const };
        onAvailabilityChange(false, null);
        return choice.outcome === "accepted" ? "accepted" : "dismissed";
      } catch {
        onAvailabilityChange(false, null);
        return "dismissed";
      }
    },
    dispose() {
      win.removeEventListener?.("beforeinstallprompt", onBeforeInstallPrompt);
      win.removeEventListener?.("appinstalled", onInstalled);
    },
  };
}
