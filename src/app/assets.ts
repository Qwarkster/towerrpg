export interface StageAsset {
  readonly url: string;
  readonly role: "hero" | "environment";
  readonly label: string;
}

export const STAGE_ASSETS: readonly StageAsset[] = [
  { url: "./assets/hero_fighter_textured.glb", role: "hero", label: "Aurelian Vanguard (textured hero)" },
];
