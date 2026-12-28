import type { HudSnapshot } from "../contracts/hud-bridge";

export const HUD_FIXTURE_SCHEMA = "towerrpg.hud-fixture/v0.1";
export const HUD_FIXTURE_IDS = [
  "idle-combat",
  "active-combat",
  "session-return",
  "settings",
  "onboarding-step2",
  "variant-large-text",
  "variant-colorblind",
  "variant-reduced-motion",
] as const;
export type HudFixtureId = (typeof HUD_FIXTURE_IDS)[number];

export interface HudFixture {
  readonly schema: string;
  readonly id: string;
  readonly title: string;
  readonly sourceComp: string;
  readonly viewport: { readonly width: number; readonly height: number; readonly referenceCss: { readonly width: number; readonly height: number }; readonly dprCap: number };
  readonly seed: number;
  readonly clock: { readonly nowMs: number; readonly fixture: true };
  readonly snapshot: HudSnapshot;
  readonly expected: {
    readonly screen: string;
    readonly mode: string;
    readonly intensity?: string;
    readonly visualBaseline: string;
    readonly requiredTestIds: readonly string[];
    readonly formatted?: Readonly<Record<string, string>>;
  };
}

export interface FixtureQuery {
  readonly fixture: HudFixtureId | null;
  readonly plate: "scene-dark" | "scene-bright" | null;
  readonly hudGallery: boolean;
  readonly testMode: boolean;
  readonly perf: boolean;
}

/** Parses `?fixture=<id>&plate=<scene-dark|scene-bright>&hud=1&test=1&perf=1` for dev/test builds. */
export function parseFixtureQuery(search: string): FixtureQuery {
  const params = new URLSearchParams(search);
  const rawFixture = params.get("fixture");
  const fixture = (HUD_FIXTURE_IDS as readonly string[]).includes(rawFixture ?? "") ? (rawFixture as HudFixtureId) : null;
  const plate = params.get("plate") === "scene-bright" ? "scene-bright" : params.get("plate") === "scene-dark" ? "scene-dark" : null;
  return {
    fixture,
    plate,
    hudGallery: params.get("hud") === "1",
    testMode: params.get("test") === "1",
    perf: params.get("perf") === "1",
  };
}

export interface FixtureMode {
  readonly plate: FixtureQuery["plate"];
  readonly fixtureId: HudFixtureId | null;
}

/** Dev/test builds only: ?fixture and ?plate are inert in production builds (D6). */
export function resolveFixtureMode(query: FixtureQuery, dev: boolean): FixtureMode {
  return dev ? { plate: query.plate, fixtureId: query.fixture } : { plate: null, fixtureId: null };
}

export function isValidHudFixture(value: unknown): value is HudFixture {
  if (!value || typeof value !== "object") return false;
  const fixture = value as Partial<HudFixture>;
  if (fixture.schema !== HUD_FIXTURE_SCHEMA) return false;
  if (typeof fixture.id !== "string" || !(HUD_FIXTURE_IDS as readonly string[]).includes(fixture.id)) return false;
  if (!fixture.clock || fixture.clock.fixture !== true || typeof fixture.clock.nowMs !== "number") return false;
  if (typeof fixture.seed !== "number") return false;
  const snapshot = fixture.snapshot;
  if (!snapshot || typeof snapshot.revision !== "number") return false;
  if (!snapshot.settings || !snapshot.scene || !snapshot.capabilities) return false;
  return fixture.expected !== undefined && Array.isArray(fixture.expected.requiredTestIds);
}

/**
 * Dynamic-imports a fixture JSON so it is split out of the production entry bundle
 * (AC-GL-05); only the test/dev harness calls this.
 */
export async function loadHudFixture(id: HudFixtureId, loader?: (id: HudFixtureId) => Promise<{ default: unknown }>): Promise<HudFixture> {
  const mod = await (loader
    ? loader(id)
    : import(/* @vite-ignore */ `../../test/fixtures/hud/${id}.json`));
  const fixture = mod.default;
  if (!isValidHudFixture(fixture)) throw new Error(`invalid HUD fixture: ${id}`);
  return fixture;
}
