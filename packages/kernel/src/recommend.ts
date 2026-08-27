/**
 * Material-settings recommendation engine.
 *
 * Never presents a number as authoritative. Every result carries provenance,
 * a confidence level, and safety caveats, and falls back to "run a test grid"
 * guidance when the data is thin. Prohibited materials are refused outright
 * before any lookup happens.
 */
import { prohibitedMaterial, safetyNotesFor } from "./safety.js";
import { settingMatchesMachine, type Registry } from "./registry.js";
import { tokenize } from "./text.js";
import type { Machine, MaterialSetting, Operation } from "./types.js";

const norm = (s: string): string => s.trim().toLowerCase();

export interface RecommendQuery {
  machine: string;
  material: string;
  thickness_mm?: number;
  operation?: Operation;
  laser_power_w?: number;
  /** Restrict to one vendor pack. */
  vendor?: string;
}

export interface RecommendationResult {
  resolvedMachine: Machine | null;
  /** True when the material must not be lasered at all (e.g. PVC/vinyl). */
  prohibited: boolean;
  matches: MaterialSetting[];
  best: MaterialSetting | null;
  /** True only when machine + material + operation + thickness all matched. */
  exact: boolean;
  /** True when `best` came from a different vendor than the resolved machine. */
  crossVendor: boolean;
  safety: string[];
  caveats: string[];
  guidance: string;
}

const CONFIDENCE_WEIGHT: Record<MaterialSetting["confidence"], number> = {
  high: 2,
  medium: 1,
  community: 0.5,
  low: 0
};

function materialCloseness(candidate: string, query: string): number {
  const c = norm(candidate);
  const q = norm(query);
  if (c === q) return 4;
  if (c.includes(q) || q.includes(c)) return 3;
  const ct = new Set(tokenize(candidate));
  const qt = tokenize(query);
  if (qt.length === 0) return -5;
  const found = qt.filter((t) => ct.has(t)).length;
  if (found === 0) return -5;
  // Reward the fraction of query terms present so "cast acrylic" beats
  // "extruded acrylic" for a cast-acrylic query.
  return (found / qt.length) * 2;
}

export function recommendSettings(
  registry: Registry,
  query: RecommendQuery
): RecommendationResult {
  const machine = registry.getMachine(query.machine, query.vendor) ?? null;

  // Hard refusal happens before any data lookup.
  const banned = prohibitedMaterial(query.material);
  if (banned) {
    return {
      resolvedMachine: machine,
      prohibited: true,
      matches: [],
      best: null,
      exact: false,
      crossVendor: false,
      safety: safetyNotesFor(query.material),
      caveats: [banned.reason],
      guidance:
        `DO NOT laser ${query.material}. Reason: ${banned.reason}. This is unsafe on ANY laser ` +
        `machine, from any manufacturer — do not run a test grid to "find settings" either.` +
        (banned.alt ? ` ${banned.alt}` : "")
    };
  }

  const pool = registry.materials(query.vendor);

  const scored = pool
    .map((row) => {
      let score = 0;

      if (machine) {
        if (settingMatchesMachine(row, machine)) score += 3;
        else if (row.vendor === machine.vendor) score -= 2; // same brand, wrong model
        else score -= 5; // different brand entirely
      }

      const mc = materialCloseness(row.material, query.material);
      if (mc < 0) return { row, score: -Infinity };
      score += mc;

      if (query.operation) {
        if (row.operation === query.operation) score += 2;
        else score -= 3;
      }

      if (query.thickness_mm != null && row.thickness_mm != null) {
        const diff = Math.abs(row.thickness_mm - query.thickness_mm);
        score += diff === 0 ? 2 : Math.max(-3, 1 - diff);
      }

      if (query.laser_power_w != null && row.laser_power_w != null) {
        score += row.laser_power_w === query.laser_power_w ? 1 : -0.5;
      }

      score += CONFIDENCE_WEIGHT[row.confidence];
      return { row, score };
    })
    .filter((s) => Number.isFinite(s.score))
    .sort((a, b) => b.score - a.score);

  const matches = scored.slice(0, 5).map((s) => s.row);
  const best = matches[0] ?? null;

  const exact =
    best != null &&
    (machine ? settingMatchesMachine(best, machine) : true) &&
    norm(best.material) === norm(query.material) &&
    (query.operation ? best.operation === query.operation : true) &&
    (query.thickness_mm != null && best.thickness_mm != null
      ? best.thickness_mm === query.thickness_mm
      : true);

  const crossVendor =
    best != null && machine != null && best.vendor != null && best.vendor !== machine.vendor;

  return {
    resolvedMachine: machine,
    prohibited: false,
    matches,
    best,
    exact,
    crossVendor,
    safety: safetyNotesFor(query.material),
    caveats: caveatsFor(query, machine, best, exact, crossVendor),
    guidance: guidanceFor(query, machine, best, exact, crossVendor)
  };
}

function caveatsFor(
  q: RecommendQuery,
  machine: Machine | null,
  best: MaterialSetting | null,
  exact: boolean,
  crossVendor: boolean
): string[] {
  const caveats: string[] = [];
  if (!machine) {
    caveats.push(
      `Machine "${q.machine}" was not found in the catalog; results are not machine-specific.`
    );
  }
  if (crossVendor && best) {
    caveats.push(
      `The closest data is for a ${best.vendor} machine, not your ${machine?.vendor} machine. ` +
        `Power scales differ between manufacturers — treat these numbers as a rough ratio only ` +
        `and re-dial from a test grid.`
    );
  }
  if (best && !exact) {
    caveats.push(
      `No exact match. Closest data is for ${best.machine} / ${best.material}` +
        `${best.thickness_mm != null ? ` @ ${best.thickness_mm}mm` : ""} (${best.operation}).`
    );
  }
  if (best) {
    caveats.push(`Confidence: ${best.confidence}. Source: ${best.source_url ?? "unattributed"}.`);
  }
  return caveats;
}

function guidanceFor(
  q: RecommendQuery,
  machine: Machine | null,
  best: MaterialSetting | null,
  exact: boolean,
  crossVendor: boolean
): string {
  if (!best) {
    return (
      `No settings data found for ${q.material}${
        machine ? ` on ${machine.name}` : ""
      }. Run a material test grid to find safe values — use the "generate_test_grid" tool ` +
      `(vary power on one axis and speed on the other), cut it on scrap, and read the best cell.`
    );
  }
  if (crossVendor) {
    return (
      `These numbers come from a different manufacturer's machine. Do NOT copy them directly. ` +
      `Use them only to judge roughly how aggressive the job needs to be, then run a test grid ` +
      `on your own machine to find real values.`
    );
  }
  if (exact) {
    return (
      `Use these as a validated starting point, then fine-tune on scrap. If the cut doesn't ` +
      `go through, add a pass or lower speed in small steps.`
    );
  }
  return (
    `Treat this as an approximate starting point only — it is not an exact match for your ` +
    `machine/material/thickness. Verify on scrap and adjust. When in doubt, run a test grid.`
  );
}
