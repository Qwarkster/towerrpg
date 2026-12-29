/**
 * Minimal DOM helpers for the HUD. All dynamic strings are written via textContent /
 * createTextNode (never innerHTML) so hostile snapshot/fixture values render literally.
 */

export type Child = Node | string | number | null | undefined | false;

export interface AttrMap {
  [name: string]: string | number | boolean | null | undefined;
}

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs?: AttrMap | null,
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [key, value] of Object.entries(attrs)) {
      if (value === null || value === undefined || value === false) continue;
      if (value === true) {
        el.setAttribute(key, "");
      } else {
        el.setAttribute(key, String(value));
      }
    }
  }
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    if (typeof child === "string" || typeof child === "number") {
      el.append(document.createTextNode(String(child)));
    } else {
      el.append(child);
    }
  }
  return el;
}

export function text(value: string | number): Text {
  return document.createTextNode(String(value));
}

export function clear(el: Element): void {
  while (el.firstChild) el.removeChild(el.firstChild);
}

export function setText(el: Element, value: string): void {
  if (el.textContent !== value) el.textContent = value;
}

export function setAttr(el: Element, name: string, value: string | number | null | undefined): void {
  if (value === null || value === undefined) {
    if (el.hasAttribute(name)) el.removeAttribute(name);
    return;
  }
  const next = String(value);
  if (el.getAttribute(name) !== next) el.setAttribute(name, next);
}

export function setHidden(el: Element, hidden: boolean): void {
  if (hidden) {
    if (!el.hasAttribute("hidden")) el.setAttribute("hidden", "");
  } else if (el.hasAttribute("hidden")) {
    el.removeAttribute("hidden");
  }
}

export function setScale(el: HTMLElement, ratio: number): void {
  const clamped = Number.isFinite(ratio) ? Math.min(1, Math.max(0, ratio)) : 0;
  const value = `scaleX(${clamped.toFixed(4)})`;
  if (el.style.transform !== value) el.style.transform = value;
}

export function isHiddenSubtree(el: Element | null): boolean {
  let node: Element | null = el;
  while (node) {
    if (node.hasAttribute("hidden")) return true;
    if (node.getAttribute("aria-hidden") === "true") return true;
    node = node.parentElement;
  }
  return false;
}

export function focusableIn(container: Element): HTMLElement[] {
  const selector = 'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])';
  const results: HTMLElement[] = [];
  for (const el of Array.from(container.querySelectorAll(selector))) {
    if (!(el instanceof HTMLElement)) continue;
    if (el.hasAttribute("disabled")) continue;
    if (el.getAttribute("aria-hidden") === "true") continue;
    if (isHiddenSubtree(el)) continue;
    results.push(el);
  }
  return results;
}

export function tryFocus(el: HTMLElement | null | undefined): void {
  if (!el) return;
  try {
    el.focus({ preventScroll: true });
  } catch {
    try {
      el.focus();
    } catch {
      /* focus is best-effort in non-browser environments */
    }
  }
}

/** Keeps Tab/Shift+Tab inside `container`; an explicit order is traversed on every step. */
export function trapTabKey(event: KeyboardEvent, container: Element, order?: HTMLElement[]): void {
  if (event.key !== "Tab") return;
  const explicit = order !== undefined;
  const list = (order && order.filter((el) => !el.hasAttribute("disabled") && !isHiddenSubtree(el))) || focusableIn(container);
  const active = document.activeElement as HTMLElement | null;
  const first = list[0] ?? null;
  const last = list[list.length - 1] ?? null;
  if (!first || !last) {
    event.preventDefault();
    return;
  }
  const index = active ? list.indexOf(active) : -1;
  if (explicit) {
    event.preventDefault();
    if (event.shiftKey) tryFocus(index <= 0 ? last : list[index - 1]);
    else tryFocus(index === -1 || index >= list.length - 1 ? first : list[index + 1]);
    return;
  }
  if (event.shiftKey) {
    if (index <= 0 || index === -1) {
      event.preventDefault();
      tryFocus(last);
    }
  } else if (index === -1 || index === list.length - 1) {
    event.preventDefault();
    tryFocus(first);
  }
}

export function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}
