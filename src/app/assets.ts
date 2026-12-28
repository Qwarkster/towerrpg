export type StageAssetRole = "hero" | "enemy" | "guardian" | "environment";

export interface StageAsset {
  readonly url: string;
  readonly role: StageAssetRole;
  readonly label: string;
}

export const STAGE_ASSETS: readonly StageAsset[] = [
  { url: "./assets/hero_fighter.lod0.meshopt.glb", role: "hero", label: "Aurelian Vanguard (LOD0 meshopt hero)" },
  { url: "./assets/enemy_bonewalker.lod0.meshopt.glb", role: "enemy", label: "Crypt Bonewalker (LOD0 meshopt enemy)" },
  { url: "./assets/boss_spire_warden.lod0.meshopt.glb", role: "guardian", label: "Warden of the Spire (LOD0 meshopt guardian)" },
];
