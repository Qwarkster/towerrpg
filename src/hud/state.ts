/**
 * HUD-side presentation state: live-region queue (min 500 ms gap, coalesced, max 3) and
 * toast controller (5 s wall-clock undo), plus pure transient helpers. No wall-clock timers
 * leak into gameplay timing: fixture/game clocks stay on bridge.now().
 */

export type AnnouncePriority = "polite" | "assertive";

export interface LiveAnnouncerOptions {
  readonly now?: () => number;
  readonly schedule?: (run: () => void, delayMs: number) => () => void;
  readonly minGapMs?: number;
  readonly maxQueue?: number;
  readonly onDeliver?: (priority: AnnouncePriority, message: string) => void;
}

export interface LiveAnnouncer {
  polite(message: string): void;
  assertive(message: string): void;
  flush(): void;
  dispose(): void;
  readonly pending: () => number;
}

const defaultSchedule = (run: () => void, delayMs: number): (() => void) => {
  const timer = setTimeout(run, delayMs);
  return () => clearTimeout(timer);
};

export function createLiveAnnouncer(options: LiveAnnouncerOptions = {}): LiveAnnouncer {
  const now = options.now ?? (() => Date.now());
  const schedule = options.schedule ?? defaultSchedule;
  const minGapMs = options.minGapMs ?? 500;
  const maxQueue = options.maxQueue ?? 3;
  const queues: Record<AnnouncePriority, string[]> = { polite: [], assertive: [] };
  const lastAt: Record<AnnouncePriority, number> = { polite: -Infinity, assertive: -Infinity };
  const lastMessage: Record<AnnouncePriority, string> = { polite: "", assertive: "" };
  let cancel: (() => void) | null = null;
  let disposed = false;

  const pickPriority = (): AnnouncePriority | null => {
    const politeReady = queues.polite.length > 0 && now() - lastAt.polite >= minGapMs;
    const assertiveReady = queues.assertive.length > 0 && now() - lastAt.assertive >= minGapMs;
    if (assertiveReady) return "assertive";
    if (politeReady) return "polite";
    return null;
  };

  const clearTimer = () => {
    if (cancel) {
      cancel();
      cancel = null;
    }
  };

  const scheduleNext = () => {
    if (disposed || cancel) return;
    const waits: number[] = [];
    if (queues.polite.length > 0) waits.push(Math.max(0, minGapMs - (now() - lastAt.polite)));
    if (queues.assertive.length > 0) waits.push(Math.max(0, minGapMs - (now() - lastAt.assertive)));
    if (waits.length === 0) return;
    const delay = Math.max(1, Math.min(...waits));
    cancel = schedule(() => {
      cancel = null;
      flush();
    }, delay);
  };

  const flush = () => {
    if (disposed) return;
    clearTimer();
    let priority = pickPriority();
    while (priority) {
      const message = queues[priority].shift();
      if (message !== undefined) {
        lastAt[priority] = now();
        lastMessage[priority] = message;
        options.onDeliver?.(priority, message);
      }
      priority = pickPriority();
    }
    scheduleNext();
  };

  const enqueue = (priority: AnnouncePriority, message: string) => {
    if (disposed) return;
    const trimmed = message.trim();
    if (!trimmed) return;
    const queue = queues[priority];
    if (queue.includes(trimmed) || (queue.length === 0 && lastMessage[priority] === trimmed)) return;
    queue.push(trimmed);
    while (queue.length > maxQueue) queue.shift();
    flush();
  };

  return {
    polite: (message) => enqueue("polite", message),
    assertive: (message) => enqueue("assertive", message),
    flush,
    dispose: () => {
      disposed = true;
      clearTimer();
      queues.polite.length = 0;
      queues.assertive.length = 0;
    },
    pending: () => queues.polite.length + queues.assertive.length,
  };
}

export type ToastTone = "info" | "success" | "error";

export interface ToastItem {
  readonly id: string;
  readonly tone: ToastTone;
  readonly message: string;
  readonly actionLabel?: string;
  readonly action?: () => void;
}

export interface ToastControllerOptions {
  readonly now?: () => number;
  readonly schedule?: (run: () => void, delayMs: number) => () => void;
  readonly onChange?: (items: readonly ToastItem[]) => void;
  readonly defaultDurationMs?: number;
  /** Reset-undo window is a wall-clock 5 s window (B5/D-11). */
  readonly undoDurationMs?: number;
}

export interface ToastController {
  show(item: ToastItem, durationMs?: number): void;
  dismiss(id: string): void;
  items(): readonly ToastItem[];
  dispose(): void;
}

export function createToastController(options: ToastControllerOptions = {}): ToastController {
  const schedule = options.schedule ?? defaultSchedule;
  const defaultDurationMs = options.defaultDurationMs ?? 4000;
  const undoDurationMs = options.undoDurationMs ?? 5000;
  const entries: { item: ToastItem; cancel: () => void }[] = [];

  const emit = () => options.onChange?.(entries.map((entry) => entry.item));

  const dismiss = (id: string) => {
    const index = entries.findIndex((entry) => entry.item.id === id);
    if (index === -1) return;
    const [entry] = entries.splice(index, 1);
    entry.cancel();
    emit();
  };

  return {
    show: (item, durationMs) => {
      dismiss(item.id);
      const duration = durationMs ?? (item.action ? undoDurationMs : defaultDurationMs);
      const cancel = schedule(() => dismiss(item.id), duration);
      entries.push({ item, cancel });
      while (entries.length > 2) {
        const [oldest] = entries.splice(0, 1);
        oldest.cancel();
      }
      emit();
    },
    dismiss,
    items: () => entries.map((entry) => entry.item),
    dispose: () => {
      for (const entry of entries) entry.cancel();
      entries.length = 0;
      emit();
    },
  };
}

export function idempotencyKey(prefix: string): string {
  const cryptoObj = typeof globalThis !== "undefined" ? (globalThis.crypto as Crypto | undefined) : undefined;
  if (cryptoObj && typeof cryptoObj.randomUUID === "function") return `${prefix}-${cryptoObj.randomUUID()}`;
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function clampRatio(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

/** Maps design-grid anchors (0..1080 x 0..1920) to viewport percentages for floaters. */
export function designAnchorPercent(x: number, y: number): { left: number; top: number } {
  const left = clampRatio(x / 1080) * 100;
  const top = clampRatio(y / 1920) * 100;
  return { left: Math.round(left * 100) / 100, top: Math.round(top * 100) / 100 };
}
