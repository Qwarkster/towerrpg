import type { ServiceWorkerRegistrationLike, ServiceWorkerLike } from "./register";

export interface UpdateFlowOptions {
  readonly win?: Window;
  readonly onUpdateAvailable: (worker: ServiceWorkerLike) => void;
  readonly onError?: (error: unknown) => void;
  readonly reload?: () => void;
}

export interface UpdateFlow {
  readonly waiting: ServiceWorkerLike | null;
  applyUpdate(): void;
  dispose(): void;
}

type WorkerListener = (event: Event) => void;

/**
 * Waiting-worker update flow: a new worker is installed in the background and
 * does not take over until the user accepts the reload prompt. Accepting posts
 * SKIP_WAITING to the waiting worker and reloads once the controller changes.
 */
export function createUpdateFlow(registration: ServiceWorkerRegistrationLike, options: UpdateFlowOptions): UpdateFlow {
  const win = options.win ?? (typeof window !== "undefined" ? window : undefined);
  const container = win?.navigator?.serviceWorker as unknown as
    | {
        readonly controller?: ServiceWorkerLike | null;
        addEventListener?: (type: string, listener: WorkerListener) => void;
        removeEventListener?: (type: string, listener: WorkerListener) => void;
      }
    | undefined;
  const reload = options.reload ?? (() => win?.location?.reload());
  let waiting: ServiceWorkerLike | null = null;
  let applying = false;
  let disposed = false;

  const controller = (): ServiceWorkerLike | null => container?.controller ?? null;

  const notify = (worker: ServiceWorkerLike): void => {
    if (disposed) return;
    waiting = worker;
    options.onUpdateAvailable(worker);
  };

  const checkInstalled = (worker: ServiceWorkerLike | null | undefined): void => {
    if (!worker || worker.state !== "installed") return;
    // First installs activate on their own (clients.claim); only an existing
    // controller needs a user-confirmed reload to swap workers.
    if (controller()) notify(worker);
  };

  const onUpdateFound = (): void => {
    const installing = registration.installing;
    if (!installing) return;
    installing.addEventListener?.("statechange", () => checkInstalled(installing));
  };

  const onControllerChange = (): void => {
    if (!applying) return;
    applying = false;
    reload();
  };

  registration.addEventListener?.("updatefound", onUpdateFound);
  container?.addEventListener?.("controllerchange", onControllerChange);
  checkInstalled(registration.waiting ?? undefined);

  return {
    get waiting() {
      return waiting;
    },
    applyUpdate() {
      if (!waiting || applying || disposed) return;
      const worker = waiting;
      waiting = null;
      applying = true;
      try {
        worker.postMessage({ type: "SKIP_WAITING" });
      } catch (error) {
        waiting = worker;
        applying = false;
        options.onError?.(error);
      }
    },
    dispose() {
      disposed = true;
      registration.removeEventListener?.("updatefound", onUpdateFound);
      container?.removeEventListener?.("controllerchange", onControllerChange);
    },
  };
}
