import type { HudSnapshot } from "../contracts/hud-bridge";

/**
 * Shell-owned document state (title, meta description, theme-color). The scene/renderer
 * never writes DOM directly: it goes through `applyDocumentState`, which only touches
 * document-level chrome and the `data-*` attributes the HUD reads.
 */
export interface DocumentStateTarget {
  readonly title: (value: string) => void;
  readonly setMetaDescription: (value: string) => void;
  readonly setThemeColor: (value: string) => void;
  readonly setSceneAttributes: (attrs: Readonly<Record<string, string>>) => void;
}

export const DOCUMENT_DESCRIPTION = "TowerRPG — a mobile-first 3D tower idle RPG.";

const THEME_COLORS: Readonly<Record<HudSnapshot["scene"]["quality"], string>> = {
  high: "#0d1018",
  mid: "#0d1018",
  low: "#0a0d14",
};

export function documentTitleFor(snapshot: HudSnapshot): string {
  const floor = snapshot.combat?.floor;
  if (snapshot.mode === "combat" && floor) return `TowerRPG — Floor ${floor.current}`;
  if (snapshot.mode === "settings") return "TowerRPG — Settings";
  if (snapshot.mode === "session-return") return "TowerRPG — Session return";
  if (snapshot.mode === "onboarding") return "TowerRPG — Welcome";
  return "TowerRPG";
}

export function themeColorFor(snapshot: HudSnapshot): string {
  return snapshot.scene.context === "lost" ? "#2a1414" : THEME_COLORS[snapshot.scene.quality];
}

/** Deterministic attribute map for `#app` / document root; the HUD mirrors these only via its own DOM. */
export function sceneAttributesFor(snapshot: HudSnapshot): Record<string, string> {
  const attrs: Record<string, string> = {
    "data-mode": snapshot.mode,
    "data-context": snapshot.scene.context,
    "data-paused": String(snapshot.scene.paused),
    "data-quality": snapshot.scene.quality,
  };
  if (snapshot.combat) attrs["data-intensity"] = snapshot.combat.intensity;
  return attrs;
}

export function applyDocumentState(snapshot: HudSnapshot, target: DocumentStateTarget): void {
  target.title(documentTitleFor(snapshot));
  target.setMetaDescription(DOCUMENT_DESCRIPTION);
  target.setThemeColor(themeColorFor(snapshot));
  target.setSceneAttributes(sceneAttributesFor(snapshot));
}
