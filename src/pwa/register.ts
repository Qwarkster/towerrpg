import { detectPwaEnvironment, type PwaEnvironment } from "./env";
import { createUpdateFlow, type UpdateFlow } from "./update";

export interface ServiceWorkerLike {
  readonly state?: string;
  postMessage(message: unknown): void;
  addEventListener?(type: string, listener: (event: Event) => void): void;
  removeEventListener?(type: string, listener: (event: Event) => void): void;
}

export interface ServiceWorkerRegistrationLike {
  readonly installing?: ServiceWorkerLike | null;
  readonly waiting?: ServiceWorkerLike | null;
  readonly active?: ServiceWorkerLike | null;
  addEventListener?(type: string, listener: (event: Event) => void): void;
  removeEventListener?(type: string, listener: (event: Event) => void): void;
}

export type RegisterStatus = "registered" | "insecure" | "unsupported" | "skipped" | "error";

export interface RegisterPwaOptions {
  readonly win?: Window;
  readonly swUrl?: string;
  readonly scope?: string;
  readonly enabled?: boolean;
  readonly onRegistered?: (registration: ServiceWorkerRegistration) => void;
  readonly onUpdateAvailable?: (flow: UpdateFlow, worker: ServiceWorkerLike) => void;
  readonly onError?: (error: unknown) => void;
  readonly reload?: () => void;
}

export interface RegisterPwaResult {
  readonly status: RegisterStatus;
  readonly environment: PwaEnvironment;
  readonly registration: ServiceWorkerRegistrationLike | null;
  readonly updateFlow: UpdateFlow | null;
  readonly error?: unknown;
}

const UNSUPPORTED_ENV: PwaEnvironment = {
  secureContext: false,
  serviceWorkerSupported: false,
  standalone: false,
  ios: false,
  touchDevice: false,
  canRegisterServiceWorker: false,
};

/**
 * Registers the app-shell service worker only in a secure context with
 * `navigator.serviceWorker` present. Insecure LAN HTTP returns immediately
 * without touching `navigator.serviceWorker`, so no SecurityError is thrown.
 */
export async function registerPwa(options: RegisterPwaOptions = {}): Promise<RegisterPwaResult> {
  const win = options.win ?? (typeof window !== "undefined" ? window : undefined);
  if (!win) {
    return { status: "unsupported", environment: UNSUPPORTED_ENV, registration: null, updateFlow: null };
  }
  const environment = detectPwaEnvironment(win);
  if (!environment.secureContext) {
    return { status: "insecure", environment, registration: null, updateFlow: null };
  }
  if (!environment.serviceWorkerSupported) {
    return { status: "unsupported", environment, registration: null, updateFlow: null };
  }
  if (options.enabled === false) {
    return { status: "skipped", environment, registration: null, updateFlow: null };
  }

  try {
    const container = win.navigator.serviceWorker;
    const registration = await container.register(options.swUrl ?? "./sw.js", {
      scope: options.scope ?? "./",
      updateViaCache: "none",
    });
    let updateFlow: UpdateFlow | null = null;
    if (options.onUpdateAvailable) {
      let pendingWorker: ServiceWorkerLike | null = null;
      const onUpdateAvailable = options.onUpdateAvailable;
      updateFlow = createUpdateFlow(registration as unknown as ServiceWorkerRegistrationLike, {
        win,
        onUpdateAvailable: (worker) => {
          if (updateFlow) onUpdateAvailable(updateFlow, worker);
          else pendingWorker = worker;
        },
        onError: options.onError,
        reload: options.reload,
      });
      if (pendingWorker) onUpdateAvailable(updateFlow, pendingWorker);
    }
    options.onRegistered?.(registration);
    return {
      status: "registered",
      environment,
      registration: registration as unknown as ServiceWorkerRegistrationLike,
      updateFlow,
    };
  } catch (error) {
    options.onError?.(error);
    return { status: "error", environment, registration: null, updateFlow: null, error };
  }
}
