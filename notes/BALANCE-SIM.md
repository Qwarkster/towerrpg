# TowerRPG balance simulator (Phase 1 P1-I skeleton)

Status: Phase 1 skeleton, `schemaVersion` 1, config `tier1-v1`. Headless, DOM-free TypeScript
under `src/game/balance/` with a `node:test` suite and a CLI script. This is the deterministic
balance baseline required by proposal §3.9 (unit + simulation tests, 1,000-hour soak, no
unwinnable floor, no economy break); it is not yet wired into gameplay or the local service.

## Commands

```bash
npm test                                            # gate; includes the balance-sim tests
npm run typecheck
npm run build
npm run sim:balance -- --hours 24 --seed 1          # JSON report on stdout (defaults: hours 24, seed 1)
npm run sim:balance -- --hours 24 --seed 1 --table  # same JSON on stdout + human table on stderr
npm run sim:balance -- --hours 1000 --seed 1        # 1,000-hour soak (fast: ~50 ms on host Node 18.19.1)
```

The script exits 0 when the report's `ok` is true, 1 when the balance check fails (`ok` false,
e.g. unreachable upgrade cadence or an unwinnable floor), and 2 on invalid arguments.

## Model

- **Deterministic RNG** (`src/game/balance/rng.ts`): mulberry32 seeded from `--seed`
  (integer `0..4294967295`). Every skill/run uses the same seed for its own RNG stream;
  `idle`, `offline` and `active` are therefore reproducible and `idle` vs `offline` keep
  the same reward event sequence. Different seeds change reward variance/drop rolls, not
  the clear-rate table or economy expectation.
- **Combat / clear rate** (`src/game/balance/simulator.ts: evaluateFloor`):
  - `enemyHp = round(baseHp * hpGrowth^(floor-1) * kindHpMultiplier)`
  - `enemyDamage = round(baseDamage * damageGrowth^(floor-1) * kindDamageMultiplier)`
  - player auto-attack `hitsToKill = ceil(enemyHp / player.attackDamage)`;
    `idleKillMs = hitsToKill * player.attackIntervalMs`;
    `idleTimeToClearMs = approachMs + idleKillMs`
  - enemy attacks taken before the kill: `hitsTaken = max(0, ceil(killMs / enemy.attackIntervalMs) - 1)`;
    a floor is winnable in a mode when `hitsTaken * enemyDamage < player.maxHp`.
  - `idleClearRatePerHour = 3600000 / idleTimeToClearMs`.
  - Active play speeds the whole clear by `active.clearRateMultiplier` (`2.25`), hard-capped
    by `clearRateMultiplierCap` and `MAX_ACTIVE_CLEAR_RATE_MULTIPLIER` (`2.5`):
    `activeTimeToClearMs = ceil(idleTimeToClearMs / multiplier)`; active survival uses
    `activeKillMs = idleKillMs / multiplier`. The active/idle clear-rate ratio is therefore
    always `<= 2.5`.
- **Gates**: floor 5 is the elite gate and floor 10 is the tier boss/tier gate
  (`tier.eliteFloor` / `tier.bossFloor`); both mark `requiresActive`. Idle auto-advance
  clears floors 1–4, then farms the highest cleared floor and stops before each gate; after
  an active clear of the elite it advances 6–9 and stops before the boss. Active clears
  gates, reaches floor 10, then farms floor 10 and reports `stoppedAtTierGate: true` (Tier 1
  has no floor 11 in this config). A state can be seeded with `floorCleared` to test each
  band.
- **Rewards**: gold per clear scales per floor and by elite/boss multipliers, with seeded
  per-clear variance (`varianceMin`–`varianceMax`). Ember shards roll a drop chance/amount
  per kind (Tier 1: 5% × 1 on trash, 3 on elite, 12 on boss). The report's floor table and
  economy use expected rewards (mean variance, drop chance × amount), so they are
  seed-independent; simulated totals are seeded.
- **Offline / idle**: `simulateOffline` truncates away time to `idle.offlineCapHours` (8h)
  and then runs the exact same idle event loop as live idle. Progression uses integer
  milliseconds, so single-shot, 8h offline, and chunked live stepping (60s chunks) produce
  identical state/rewards for the same seed.
- **Unwinnable floors**: `unwinnable` means the floor cannot be cleared even actively
  (`!activeWinnable`); `unwinnableFloors` lists those and the active run stops before the
  first one. Floors that only defeat idle stats are reported separately as
  `idleUnwinnableFloors`; the Tier 1 boss is intentionally idle-unwinnable and gated.
- **Economy sanity**: session gold = 8h offline idle income + 5 active minutes at
  `economy.upgrade.referenceFloor` (floor 4). `sessionsPerUpgrade = rank-1 gold cost /
  goldPerSession`; `upgradeTargetReachable` is true when it lies in
  `[targetSessionsMin, targetSessionsMax]` (2–3). If not, `economy.issues` says whether the
  upgrade is too cheap or not reachable in the target sessions and top-level `ok` is false.
  A recursive sanity pass also flags any non-finite, negative or beyond-safe-range number in
  the report (`sanity.ok` / `sanity.issues`) to catch overflow drift.

## Config format and versioning

- File/module: `src/game/balance/config.ts` exporting `TIER1_BALANCE_CONFIG` (typed by
  `src/game/balance/types.ts`) plus `validateBalanceConfig` / `assertValidBalanceConfig`.
- `schemaVersion: 1` is the config schema; bump it for structural changes and update the
  validator. `configVersion: "tier1-v1"` is the data revision; bump it for tuning edits.
- Sections: `tier` (floor count, elite/boss gate floors), `idle` (`offlineCapHours`),
  `active` (multiplier and 2.5x cap), `combat` (player max HP/damage/interval; enemy base
  HP/damage, per-floor growth, attack interval, approach overhead; elite/boss multipliers),
  `economy` (gold base/growth/kind multipliers/variance, ember-shard drop chances/amounts,
  upgrade base cost/growth/ranks/reference floor/target sessions, session active minutes).
- Validation rejects malformed drafts with per-path errors: wrong versions, non-finite or
  non-positive stats, elite/boss floor ordering or range, `eliteFloor < 2` (floor 1 cannot be
  a gate), active multiplier above its cap, cap above 2.5, inverted variance, drop chances
  outside `[0,1]`, non-integer shard amounts, reference floor outside `[1, floorCount]`,
  invalid ranks/target range. The simulator validates before running and throws
  `invalid balance config: ...`.

## Measured Tier 1 baseline (`tier1-v1`, seed 1, 24h)

Command: `npm run sim:balance -- --hours 24 --seed 1 --table` (table on stderr, JSON on
stdout). Clear-rate/economy table is analytic expected values and seed-independent:

| floor | kind | gate | enemy HP | enemy dmg | idle clear (s) | active clear (s) | idle clears/h | active clears/h | active ratio | expected gold/h idle | expected shards/h idle | idle-winnable | active-winnable |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | trash | no | 300 | 15 | 16.0 | 7.1 | 225.0 | 506.2 | 2.25 | 4500.0 | 11.25 | yes | yes |
| 2 | trash | no | 354 | 16 | 19.0 | 8.4 | 189.5 | 426.3 | 2.25 | 4357.9 | 9.47 | yes | yes |
| 3 | trash | no | 418 | 17 | 21.0 | 9.3 | 171.4 | 385.7 | 2.25 | 4628.6 | 8.57 | yes | yes |
| 4 | trash | no | 493 | 19 | 24.0 | 10.7 | 150.0 | 337.5 | 2.25 | 4650.0 | 7.50 | yes | yes |
| 5 | elite | yes | 1163 | 26 | 51.0 | 22.7 | 70.6 | 158.8 | 2.25 | 5082.4 | 211.76 | yes | yes |
| 6 | trash | no | 686 | 22 | 32.0 | 14.2 | 112.5 | 253.1 | 2.25 | 4725.0 | 5.63 | yes | yes |
| 7 | trash | no | 810 | 24 | 37.0 | 16.4 | 97.3 | 218.9 | 2.25 | 4767.6 | 4.86 | yes | yes |
| 8 | trash | no | 956 | 26 | 43.0 | 19.1 | 83.7 | 188.4 | 2.25 | 4772.1 | 4.19 | yes | yes |
| 9 | trash | no | 1128 | 28 | 50.0 | 22.2 | 72.0 | 162.0 | 2.25 | 4752.0 | 3.60 | yes | yes |
| 10 | boss | yes | 2661 | 33 | 111.0 | 49.3 | 32.4 | 73.0 | 2.25 | 12324.3 | 389.19 | no | yes |

24h simulation summaries (same clear counts across seeds; gold/shards vary with the seeded
reward rolls):

| seed | idle (floor, gate) | idle gold / shards | offline applied | offline gold / shards | active (floor, tier gate) | active gold / shards | sessions/upgrade | ok |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 4, gate 5 | 111,421 / 196 | 8h / 24h capped | 37,108 / 69 | 10, tier gate | 663,770 / 20,980 | 2.364 | true |
| 2 | 4, gate 5 | 111,502 / 171 | 8h / 24h capped | 37,132 / 61 | 10, tier gate | 665,246 / 20,979 | 2.364 | true |
| 3 | 4, gate 5 | 111,630 / 185 | 8h / 24h capped | 37,245 / 59 | 10, tier gate | 664,730 / 20,980 | 2.364 | true |

Economy check (seed-independent expected values, reference floor 4): offline 8h
`37,200` gold + 5 active minutes `871.8` gold = `38,071.8` gold/session; rank-1 upgrade
cost `90,000` → `2.364` sessions/upgrade, inside the 2–3 session target
(`upgradeTargetReachable: true`, `economy.issues: []`). Rank costs at the same reference
floor are informational: 90,000 / 162,000 / 291,600 / 524,880 / 944,784 gold
(2.36 / 4.25 / 7.66 / 13.79 / 24.82 sessions).

1,000-hour soak (`--hours 1000 --seed 1`, ~43 ms, `ok: true`, `unwinnableFloors: []`,
`sanity.ok: true`): idle floor 4 (`150,000` clears, `4,650,232` gold, `7,476` shards),
offline 8h `37,108` gold, active floor 10 (`72,978` clears, `27,724,025` gold,
`875,632` shards).

## Assumptions

- A0: player starts each encounter at full HP; there is no attrition, healing, shield or
  gear model yet. Enemy attacks before the killing blow are counted discretely as above.
- A1: `active.clearRateMultiplier` represents skill/stance/active uptime as a clear-time
  speed-up; it is capped at 2.5x idle.
- A2: elite floor 5 and boss floor 10 both require an active interaction; idle never clears
  or advances past a gate. If the product later lets elites be idled, remove the elite gate
  in config/model and update the gate test.
- A3: offline time is truncated at `offlineCapHours` (8h); online idle is uncapped. The
  simulator's `offline` run applies `min(hours, 8)` and must equal live idle for that span.
- A4: economy target is evaluated for the rank-1 upgrade at `referenceFloor: 4` with an
  8h offline + 5 active-minute session; it does not assume floor advancement or upgrades.
  Later ranks and higher floors are expected to be tuned in Phase 2/4 once upgrades exist.
- A5: expected clear rates/rewards in the floor table ignore per-seed variance; simulated
  totals use the seeded gold variance and shard drop rolls.
- A6: Node 18.19.1 is the host runtime despite `engines: >=20`; the simulator uses no
  Node-only APIs (tsx only on the test/script loader path), so Node 20+ is unaffected.

## Deliberately not covered yet

- Tiers 2–4 and multi-tier progression (Tier 1 only; floor 10 is the tier boundary).
- Forge/weapon ranks, talent tree, upgrades, respec, materials, relics, pity counter, loot
  tables/schema validation beyond gold/ember shards (Phase 4).
- Active skill timings, stances, telegraphed dodge/block windows, boss phases, elite
  modifiers, player death/revive and encounter waves.
- Daily bounties/floor modifiers, replay multipliers, downward depth levels, ascension,
  offline-cap expansion and session-return UX.
- Server-authoritative save/claim API, local persistent store, idempotency and anti-cheat
  validation (separate P1-I local-service contract PR), PWA/UI and device performance.
- 10k DAU load profile (the accepted home-LAN/Tailscale scope only needs a bounded local
  soak/concurrency test in Phase 3).

## Files

- `src/game/balance/types.ts` — config, floor, state, report and validation types/constants.
- `src/game/balance/rng.ts` — deterministic seeded mulberry32 RNG.
- `src/game/balance/config.ts` — `TIER1_BALANCE_CONFIG` (`tier1-v1`) and schema validator.
- `src/game/balance/simulator.ts` — floor evaluation, idle/offline/active simulation,
  economy and sanity checks, report builder.
- `scripts/balance-sim.mjs` — `npm run sim:balance` CLI (`--hours`, `--seed`, `--table`).
- `test/balance-sim.test.mjs` — node:test coverage (11 tests).
