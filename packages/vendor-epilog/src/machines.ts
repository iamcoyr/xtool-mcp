/**
 * Epilog machine table: all 26 machine ids with generator, laser sources,
 * and dual-source capability.
 *
 * Work areas are left null where we cannot confirm them from the Epilog
 * PrintAPI documentation or official published specs — we do NOT guess.
 * The machine id-to-generator mapping is the most important thing here
 * because passing the wrong generator to the runner causes an immediate
 * fatal error.
 */

export type EpilogGenerator = "Processes" | "G2" | "Fusion" | "Legacy";

export interface EpilogModel {
  /** The id string the runner CLI expects, e.g. "edge12". */
  id: string;
  /** Human-readable display name. */
  name: string;
  /**
   * Which JSON schema generator to use.
   * Processes = current Fusion Pro / Ascent / Edge / Maker / G100 machines.
   * G2 = G2 Galvo.
   * Fusion = original Fusion M2 and plain Fusion series.
   * Legacy = FiberMark, Zing, Helix, Mini, Ext.
   */
  generator: EpilogGenerator;
  /**
   * True when the machine has BOTH CO2 and fiber laser sources.
   * Only dual-source machines accept laser_type: "fiber" inside CO2-capable processes.
   */
  dualSource: boolean;
  /** True for galvo-based machines (G100, G2). Engrave process not available on G2. */
  galvo: boolean;
}

export const EPILOG_MODELS: EpilogModel[] = [
  // ── Processes generator: current Fusion Pro series ─────────────────────────
  // Pro models support dual source (CO2 + fiber in same chassis)
  { id: "pro24", name: "Fusion Pro 24", generator: "Processes", dualSource: true, galvo: false },
  { id: "pro32", name: "Fusion Pro 32", generator: "Processes", dualSource: true, galvo: false },
  { id: "pro36", name: "Fusion Pro 36", generator: "Processes", dualSource: true, galvo: false },
  { id: "pro48", name: "Fusion Pro 48", generator: "Processes", dualSource: true, galvo: false },

  // ── Processes generator: Fusion Ascent series ──────────────────────────────
  { id: "ascent12", name: "Fusion Ascent 12", generator: "Processes", dualSource: false, galvo: false },
  { id: "ascent24", name: "Fusion Ascent 24", generator: "Processes", dualSource: false, galvo: false },
  { id: "ascent36", name: "Fusion Ascent 36", generator: "Processes", dualSource: false, galvo: false },

  // ── Processes generator: Fusion Edge series ────────────────────────────────
  // edge12 is documented as the default machine in the PrintAPI spec
  { id: "edge12", name: "Fusion Edge 12", generator: "Processes", dualSource: false, galvo: false },
  { id: "edge24", name: "Fusion Edge 24", generator: "Processes", dualSource: false, galvo: false },
  { id: "edge36", name: "Fusion Edge 36", generator: "Processes", dualSource: false, galvo: false },

  // ── Processes generator: Fusion Maker series ───────────────────────────────
  { id: "maker12", name: "Fusion Maker 12", generator: "Processes", dualSource: false, galvo: false },
  { id: "maker24", name: "Fusion Maker 24", generator: "Processes", dualSource: false, galvo: false },
  { id: "maker36", name: "Fusion Maker 36", generator: "Processes", dualSource: false, galvo: false },

  // ── Processes generator: G100 Galvo series ─────────────────────────────────
  // G100 is a fiber galvo — no CO2; engrave_process is unavailable on G2 but
  // the spec only explicitly restricts engrave on g2, not g100. G100 uses Processes.
  { id: "g100_4x4", name: "G100 Galvo 4x4", generator: "Processes", dualSource: false, galvo: true },
  { id: "g100_6x6", name: "G100 Galvo 6x6", generator: "Processes", dualSource: false, galvo: true },

  // ── G2 generator ───────────────────────────────────────────────────────────
  // G2 uses its own generator; engrave_process is explicitly NOT available on g2.
  { id: "g2", name: "G2 Galvo", generator: "G2", dualSource: false, galvo: true },

  // ── Fusion generator: original Fusion M2 series (dual source) ──────────────
  // M2 models are dual-source (CO2 + fiber).
  { id: "fusion32_m2", name: "Fusion M2 32", generator: "Fusion", dualSource: true, galvo: false },
  { id: "fusion40_m2", name: "Fusion M2 40", generator: "Fusion", dualSource: true, galvo: false },

  // ── Fusion generator: original Fusion series ───────────────────────────────
  { id: "fusion32", name: "Fusion 32", generator: "Fusion", dualSource: false, galvo: false },
  { id: "fusion32_fibermark", name: "Fusion 32 Fibermark", generator: "Fusion", dualSource: false, galvo: false },
  { id: "fusion40", name: "Fusion 40", generator: "Fusion", dualSource: false, galvo: false },

  // ── Legacy generator ───────────────────────────────────────────────────────
  // FiberMark: fiber-only engravers; autofocus not available on these.
  { id: "fibermark24", name: "FiberMark 24", generator: "Legacy", dualSource: false, galvo: false },
  { id: "fibermark24_s2", name: "FiberMark 24 S2", generator: "Legacy", dualSource: false, galvo: false },
  // Zing: entry-level CO2; autofocus not available.
  { id: "zing16", name: "Zing 16", generator: "Legacy", dualSource: false, galvo: false },
  { id: "zing24", name: "Zing 24", generator: "Legacy", dualSource: false, galvo: false },
  // Other legacy CO2 models
  { id: "helix24", name: "Helix 24", generator: "Legacy", dualSource: false, galvo: false },
  { id: "mini18", name: "Mini 18", generator: "Legacy", dualSource: false, galvo: false },
  { id: "mini24", name: "Mini 24", generator: "Legacy", dualSource: false, galvo: false },
  { id: "ext36", name: "Ext 36", generator: "Legacy", dualSource: false, galvo: false },
];

/** Look up a model by id (case-insensitive) or by display name. */
export function getModel(id: string): EpilogModel | undefined {
  const lower = id.toLowerCase().trim();
  return EPILOG_MODELS.find(
    (m) => m.id.toLowerCase() === lower || m.name.toLowerCase() === lower
  );
}

/** Return the generator for a given machine id. */
export function generatorFor(id: string): EpilogGenerator | undefined {
  return getModel(id)?.generator;
}

/** Return all valid machine ids (for error messages). */
export function allMachineIds(): string[] {
  return EPILOG_MODELS.map((m) => m.id);
}
