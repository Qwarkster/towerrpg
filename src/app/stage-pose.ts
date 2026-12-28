/**
 * Scene pose for the HUD contract (plan §5.2 obligation 1): the fixed portrait camera
 * reserves the top ~25% and the bottom ~40% of the frame for HUD chrome, so the enemy
 * stays above and the hero lower-centre in the clear band between them.
 *
 * The pose is expressed as normalised device coordinates (NDC): x -1..1 left-to-right,
 * y -1..1 bottom-to-top. Values are pure so node:test can assert the band contract
 * without WebGL.
 */
export interface StagePose {
  /** Fraction of the frame height at the bottom reserved for the HUD dock. */
  readonly dockFraction: number;
  /** Fraction of the frame height at the top reserved for the HUD header. */
  readonly headerFraction: number;
  /** Vertical NDC band left clear for the scene between the two HUD zones. */
  readonly freeBand: { readonly bottomY: number; readonly topY: number };
  /** Target height (NDC) of the hero model's feet/centre. */
  readonly hero: { readonly x: number; readonly y: number; readonly scale: number };
  /** Target position of the enemy focus point, when an enemy is on screen. */
  readonly enemy: { readonly x: number; readonly y: number };
}

export const HUD_HEADER_FRACTION = 0.25;
export const HUD_DOCK_FRACTION = 0.4;

export function stagePose(headerFraction = HUD_HEADER_FRACTION, dockFraction = HUD_DOCK_FRACTION): StagePose {
  const topY = 1 - 2 * headerFraction;
  const bottomY = -1 + 2 * dockFraction;
  const freeHeight = topY - bottomY;
  const heroY = bottomY + freeHeight * 0.22;
  const enemyY = bottomY + freeHeight * 0.78;
  return {
    headerFraction,
    dockFraction,
    freeBand: { bottomY, topY },
    hero: { x: 0, y: heroY, scale: Math.max(0.25, freeHeight * 0.62) },
    enemy: { x: 0, y: enemyY },
  };
}

/** Converts a design-grid anchor (0..1080 x 0..1920, top-left origin) to CSS percentages. */
export function designAnchorToPercent(x: number, y: number): { readonly leftPercent: number; readonly topPercent: number } {
  const leftPercent = Math.min(100, Math.max(0, (x / 1080) * 100));
  const topPercent = Math.min(100, Math.max(0, (y / 1920) * 100));
  return { leftPercent, topPercent };
}
