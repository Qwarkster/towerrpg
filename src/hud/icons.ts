/**
 * Inline SVG icon vocabulary owned by the HUD (inline paths only; no external fetches,
 * no icon fonts, no innerHTML). Every icon element is created with createElementNS.
 */

export const HUD_ICON_NAMES = [
  "sword",
  "shield",
  "bolt",
  "flame",
  "coin",
  "crystal",
  "gem",
  "sparkles",
  "gear",
  "tower",
  "arrow-up",
  "arrow-down",
  "pause",
  "play",
  "alert",
  "clock",
  "gift",
  "close",
  "check",
  "back",
  "plus",
  "minus",
] as const;

export type HudIconName = (typeof HUD_ICON_NAMES)[number];

const PATHS: Readonly<Record<HudIconName, readonly string[]>> = {
  sword: ["M14.5 3.5 20 5l1.5 5.5-9.2 9.2-3-3L14.5 3.5Z", "m3 21 5-5M7 13l4 4"],
  shield: ["M12 3 4.5 6v5.2c0 4.4 3 8.1 7.5 9.8 4.5-1.7 7.5-5.4 7.5-9.8V6L12 3Z", "M9 12l2.2 2.2L15.5 10"],
  bolt: ["M13 2 5 13h5l-1 9 8-11h-5l1-9Z"],
  flame: ["M12 2c2.5 3.4 5.5 6.2 5.5 10.2A5.5 5.5 0 0 1 12 18a5.5 5.5 0 0 1-5.5-5.8C6.5 9.5 8.5 7.5 9 5c1 1.2 1.8 2.2 3 3 .4-2 .3-4 0-6Z", "M12 22v-4"],
  coin: ["M12 12m-8.5 0a8.5 8.5 0 1 0 17 0a8.5 8.5 0 1 0-17 0", "M12 7.5v9M9.5 9.8h3.8a2 2 0 0 1 0 4H10a2 2 0 0 0 0 4h4"],
  crystal: ["M12 2.5 19 9l-7 12.5L5 9l7-6.5Z", "M5 9h14M12 2.5 9.5 9l2.5 12.5L14.5 9 12 2.5Z"],
  gem: ["m7 4 10 0 4 5.5L12 21 3 9.5 7 4Z", "M3 9.5h18M9 4l-2 5.5L12 21l5-11.5L15 4"],
  sparkles: ["m12 3 1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3Z", "m19 15 .9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9L19 15Z"],
  gear: ["M12 12m-3.2 0a3.2 3.2 0 1 0 6.4 0a3.2 3.2 0 1 0-6.4 0", "M19.4 13.5a7.6 7.6 0 0 0 0-3l1.8-1.4-1.9-3.3-2.1.8a7.6 7.6 0 0 0-2.6-1.5L14.3 2h-3.8l-.3 2.2a7.6 7.6 0 0 0-2.6 1.5l-2.1-.8L3.6 8.2l1.8 1.4a7.6 7.6 0 0 0 0 3l-1.8 1.4 1.9 3.3 2.1-.8a7.6 7.6 0 0 0 2.6 1.5l.3 2.2h3.8l.3-2.2a7.6 7.6 0 0 0 2.6-1.5l2.1.8 1.9-3.3-1.8-1.4Z"],
  tower: ["M7 21V8l5-5 5 5v13", "M4 21h16M10 21v-5h4v5M9 10h6M9 13h6"],
  "arrow-up": ["M12 19V5M6 11l6-6 6 6"],
  "arrow-down": ["M12 5v14M6 13l6 6 6-6"],
  pause: ["M8 5v14M16 5v14"],
  play: ["M7 4.5 19 12 7 19.5v-15Z"],
  alert: ["M12 3 2.8 20h18.4L12 3Z", "M12 9v5M12 17.2v.2"],
  clock: ["M12 12m-8.5 0a8.5 8.5 0 1 0 17 0a8.5 8.5 0 1 0-17 0", "M12 7v5.3l3.4 2"],
  gift: ["M4 10h16v10H4zM3 6.5h18V10H3zM12 6.5V20", "M12 6.5C10.4 3.6 7 3.4 7 5.4c0 1 1.2 1.1 5 1.1Zm0 0c1.6-2.9 5-3.1 5-1.1 0 1-1.2 1.1-5 1.1Z"],
  close: ["m6 6 12 12M18 6 6 18"],
  check: ["m4.5 12.5 5 5L19.5 7"],
  back: ["M19 12H5M11 6l-6 6 6 6"],
  plus: ["M12 5v14M5 12h14"],
  minus: ["M5 12h14"],
};

const SVG_NS = "http://www.w3.org/2000/svg";

/** Returns a fresh two-node `<svg><path/></svg>` icon element; no dynamic data enters markup. */
export function iconEl(name: string, className = "hud-icon"): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("class", className);
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.8");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  const known: HudIconName = (HUD_ICON_NAMES as readonly string[]).includes(name) ? (name as HudIconName) : "sparkles";
  const path = document.createElementNS(SVG_NS, "path");
  path.setAttribute("d", PATHS[known].join(" "));
  svg.append(path);
  return svg;
}
