/**
 * Epilog PrintAPI settings builder.
 *
 * The core value this module provides: given a machine id and process list,
 * it produces a valid JSON settings object for the correct generator, handling
 * all the places where the four generators differ in schema shape.
 *
 * Key differences between generators that we handle automatically:
 *   - Processes: firmware_version required; resolution + engrave_direction are
 *     per-process (inside each engrave_process object); autofocus is an enum.
 *   - Fusion: engrave_resolution + engrave_direction are top-level (global);
 *     also requires vector_grid, vector_speed_half, vector_power_comp at top level;
 *     autofocus is boolean.
 *   - Legacy: same as Fusion for engrave resolution/direction; autofocus is boolean;
 *     some machines (FiberMark, Zing) have no autofocus at all.
 *   - G2: no engrave_process; autofocus is boolean; no firmware_version required.
 */

import { getModel, allMachineIds, type EpilogGenerator, type EpilogModel } from "./machines.js";

// ── MOPA / waveform-capable machines ────────────────────────────────────────
// Waveform is only valid on MOPA fiber laser machines. Without official docs
// listing every MOPA model, we conservatively only accept waveform strings on
// explicitly dual-source Processes machines (Pro series) and warn otherwise.
const MOPA_MACHINE_IDS = new Set(["pro24", "pro32", "pro36", "pro48", "fusion32_m2", "fusion40_m2"]);

// ── Legacy machines where autofocus is unavailable ─────────────────────────
const NO_AUTOFOCUS_LEGACY = new Set(["fibermark24", "fibermark24_s2", "zing16", "zing24"]);

// ── Dithering values that are invalid on fiber laser processes ──────────────
const FIBER_INCOMPATIBLE_DITHERING = new Set(["grayscale_3d"]);

// ── Valid dithering enum values ─────────────────────────────────────────────
const VALID_DITHERING = new Set([
  "none", "standard", "floyd_steinberg", "jarvis", "stucki",
  "bayer", "brighten", "grayscale_3d"
]);

// ── Valid process kinds ─────────────────────────────────────────────────────
type ProcessKind = "engrave" | "vector" | "hatch";

export interface EpilogProcessInput {
  kind: ProcessKind;
  name?: string;
  filter?: { by: "all" } | { by: "color"; colors: string[] } | { by: "attribute"; attributes: Array<{ id: string; attribute: "all" | "stroke" | "fill" }> };
  speed_pct?: number;
  power_pct?: number;
  frequency?: number | string;
  waveform?: number | string;
  cycles?: number;
  dithering?: string;
  resolution_dpi?: number;
  engrave_direction?: "up" | "down";
  laser_type?: "co2" | "fiber";
  thickness?: number | string;
  focus?: number | string;
  offset?: number | string;
  air_assist?: boolean;
  unidirectional?: boolean;
  precision_sync?: boolean;
  vector_sorting?: "optimized" | "none";
  kerf_mm?: number;
  beziers?: boolean;
  operations?: Array<Record<string, unknown>>;
}

export interface BuildSettingsOptions {
  machine: string;
  job_name: string;
  copies?: number;
  autofocus?: "off" | "plunger" | "thickness" | boolean;
  firmware_version?: string;
  engrave_resolution_dpi?: number;
  engrave_direction?: "up" | "down";
  rotary?: "none" | "rim" | "three_jaw";
  job_alignment?: { centering_point: string; centering_offset?: { x: number; y: number } };
  svg_origin?: "zero" | "center";
  processes: EpilogProcessInput[];
}

export interface BuildSettingsResult {
  settings: Record<string, unknown>;
  generator: EpilogGenerator;
  model: EpilogModel;
  warnings: string[];
  /** The native CLI command the user runs with their own copy of the runner. */
  runnerCommand: string;
  /** The WASI form for users who have the WASM runner. */
  wasiCommand: string;
}

/** Clamp a number to an inclusive range. */
function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

/** Build a filter object from the process input. */
function buildFilter(input: EpilogProcessInput): Record<string, unknown> {
  const f = input.filter;
  if (!f || f.by === "all") {
    return { _of: "all_filter" };
  }
  if (f.by === "color") {
    return { _of: "color_filter", colors: f.colors };
  }
  // attribute filter
  return { _of: "attribute_filter", attributes: f.attributes };
}

/** Validate and possibly warn about speed/power values. */
function validateSpeedPower(
  speed: number | undefined,
  power: number | undefined,
  warnings: string[]
): { speed: number; power: number } {
  const rawSpeed = speed ?? 50;
  const rawPower = power ?? 50;
  const clampedSpeed = clamp(Math.round(rawSpeed), 1, 100);
  const clampedPower = clamp(Math.round(rawPower), 1, 100);
  if (clampedSpeed !== rawSpeed) {
    warnings.push(`Speed ${rawSpeed}% clamped to ${clampedSpeed}% (valid range 1-100).`);
  }
  if (clampedPower !== rawPower) {
    warnings.push(`Power ${rawPower}% clamped to ${clampedPower}% (valid range 1-100).`);
  }
  return { speed: clampedSpeed, power: clampedPower };
}

/** Check for absolute speed strings and warn about firmware bugs. */
function checkAbsoluteSpeed(speed: number | string | undefined, warnings: string[]): void {
  if (typeof speed === "string") {
    warnings.push(
      `Absolute speed units (e.g. "${speed}") were introduced in PrintAPI v1.4.0 and have ` +
      `known firmware bugs. Prefer integer percent values (1-100) for reliable behavior.`
    );
  }
}

/** Check waveform usage on non-MOPA machines. */
function checkWaveform(
  waveform: number | string | undefined,
  machineId: string,
  warnings: string[]
): void {
  if (waveform !== undefined && !MOPA_MACHINE_IDS.has(machineId)) {
    warnings.push(
      `waveform is only meaningful on MOPA fiber laser machines. ` +
      `Machine "${machineId}" may not support it — verify with Epilog.`
    );
  }
}

/**
 * Build a single engrave_process object.
 * For Processes generator: resolution and engrave_direction live here.
 * For Fusion/Legacy/G2: these are hoisted to the top level instead.
 */
function buildEngraveProcess(
  input: EpilogProcessInput,
  isProcessesGenerator: boolean,
  globalResolutionDpi: number,
  globalEngraveDirection: "up" | "down",
  machineId: string,
  warnings: string[]
): Record<string, unknown> {
  const { speed, power } = validateSpeedPower(input.speed_pct, input.power_pct, warnings);

  if (input.dithering && !VALID_DITHERING.has(input.dithering)) {
    warnings.push(`Unknown dithering value "${input.dithering}". Valid values: ${[...VALID_DITHERING].join(", ")}.`);
  }

  // grayscale_3d is rejected on fiber laser processes
  if (input.dithering === "grayscale_3d" && input.laser_type === "fiber") {
    throw new Error(
      `dithering "grayscale_3d" is incompatible with laser_type "fiber". ` +
      `grayscale_3d requires a CO2 laser.`
    );
  }

  // Note: speed_pct is typed as number in EpilogProcessInput.
  // Absolute speed strings (e.g., "50mm/s") can be added to the raw settings JSON after building —
  // the runner accepts them since v1.4.0, but with known firmware bugs (see checkAbsoluteSpeed doc).
  checkWaveform(input.waveform, machineId, warnings);

  const proc: Record<string, unknown> = {
    _of: "engrave_process",
    name: input.name ?? "Engrave",
    enabled: true,
    filter: buildFilter(input),
    cycles: clamp(Math.round(input.cycles ?? 1), 1, 65535),
    speed,
    power,
  };

  // Resolution and direction: per-process on Processes, hoisted on Fusion/Legacy/G2
  if (isProcessesGenerator) {
    proc["resolution"] = input.resolution_dpi ?? globalResolutionDpi;
    proc["engrave_direction"] = input.engrave_direction ?? globalEngraveDirection;
  }

  if (input.dithering !== undefined) proc["dithering"] = input.dithering;
  if (input.operations !== undefined) proc["operations"] = input.operations;
  if (input.frequency !== undefined) proc["frequency"] = input.frequency;
  if (input.waveform !== undefined) proc["waveform"] = input.waveform;
  if (input.precision_sync !== undefined) proc["precision_sync"] = input.precision_sync;
  if (input.unidirectional !== undefined) proc["unidirectional"] = input.unidirectional;
  if (input.laser_type !== undefined) proc["laser_type"] = input.laser_type;
  if (input.thickness !== undefined) proc["thickness"] = input.thickness;
  if (input.offset !== undefined) proc["offset"] = input.offset;
  if (input.focus !== undefined) proc["focus"] = input.focus;
  if (input.air_assist !== undefined) proc["air_assist"] = input.air_assist;

  return proc;
}

/** Build a single vector_process object. */
function buildVectorProcess(
  input: EpilogProcessInput,
  machineId: string,
  warnings: string[]
): Record<string, unknown> {
  const { speed, power } = validateSpeedPower(input.speed_pct, input.power_pct, warnings);
  checkWaveform(input.waveform, machineId, warnings);

  const proc: Record<string, unknown> = {
    _of: "vector_process",
    name: input.name ?? "Vector",
    enabled: true,
    filter: buildFilter(input),
    cycles: clamp(Math.round(input.cycles ?? 1), 1, 65535),
    speed,
    power,
    vector_sorting: input.vector_sorting ?? "optimized",
    beziers: input.beziers ?? true,
  };

  // Default laser_side with a sensible closed/open configuration
  proc["laser_side"] = {
    closed: { _of: "right_hand_rule" },
    open: { _of: "right_hand_rule" },
    ...(input.kerf_mm !== undefined ? { kerf: { value: input.kerf_mm, unit: "mm" } } : {}),
  };

  if (input.frequency !== undefined) proc["frequency"] = input.frequency;
  if (input.waveform !== undefined) proc["waveform"] = input.waveform;
  if (input.laser_type !== undefined) proc["laser_type"] = input.laser_type;
  if (input.thickness !== undefined) proc["thickness"] = input.thickness;
  if (input.offset !== undefined) proc["offset"] = input.offset;
  if (input.focus !== undefined) proc["focus"] = input.focus;
  if (input.air_assist !== undefined) proc["air_assist"] = input.air_assist;

  return proc;
}

/** Build a single hatch_process object. */
function buildHatchProcess(
  input: EpilogProcessInput,
  machineId: string,
  warnings: string[]
): Record<string, unknown> {
  const { speed, power } = validateSpeedPower(input.speed_pct, input.power_pct, warnings);
  checkWaveform(input.waveform, machineId, warnings);

  const proc: Record<string, unknown> = {
    _of: "hatch_process",
    name: input.name ?? "Hatch",
    enabled: true,
    filter: buildFilter(input),
    cycles: clamp(Math.round(input.cycles ?? 1), 1, 65535),
    // hatch_process uses a patterns array rather than top-level speed/power
    patterns: [
      {
        pattern_type: "line",
        speed,
        power,
        passes: 1,
      },
    ],
    isolate_shapes: false,
    optimize_hatch_sort: true,
  };

  if (input.laser_type !== undefined) proc["laser_type"] = input.laser_type;
  if (input.thickness !== undefined) proc["thickness"] = input.thickness;
  if (input.offset !== undefined) proc["offset"] = input.offset;
  if (input.focus !== undefined) proc["focus"] = input.focus;
  if (input.air_assist !== undefined) proc["air_assist"] = input.air_assist;
  if (input.frequency !== undefined) proc["frequency"] = input.frequency;
  if (input.waveform !== undefined) proc["waveform"] = input.waveform;

  return proc;
}

/**
 * Resolve the autofocus value for a given generator and machine.
 * Processes uses enum strings; Fusion/Legacy/G2 use boolean.
 * Coerce as needed and warn when conversion happens.
 */
function resolveAutofocus(
  raw: "off" | "plunger" | "thickness" | boolean | undefined,
  generator: EpilogGenerator,
  machineId: string,
  warnings: string[]
): unknown {
  // Some legacy machines have no autofocus hardware at all
  if (generator === "Legacy" && NO_AUTOFOCUS_LEGACY.has(machineId)) {
    if (raw !== undefined) {
      warnings.push(`Machine "${machineId}" does not support autofocus — the autofocus setting will be omitted.`);
    }
    return undefined;
  }

  if (generator === "Processes") {
    // Processes: enum "off" | "plunger" | "thickness"
    if (raw === undefined) return "off";
    if (typeof raw === "boolean") {
      // Coerce boolean → enum with warning
      const coerced = raw ? "plunger" : "off";
      warnings.push(
        `Machine "${machineId}" uses the Processes generator, which requires autofocus as an enum ` +
        `("off", "plunger", "thickness"). Boolean ${raw} coerced to "${coerced}".`
      );
      return coerced;
    }
    return raw; // already a valid enum string
  } else {
    // Fusion / Legacy / G2: autofocus must be boolean
    if (raw === undefined) return false;
    if (typeof raw === "string") {
      // Coerce enum string → boolean with warning
      const coerced = raw !== "off";
      warnings.push(
        `Machine "${machineId}" uses the ${generator} generator, which requires autofocus as a boolean. ` +
        `String "${raw}" coerced to ${coerced}.`
      );
      return coerced;
    }
    return raw; // already boolean
  }
}

/**
 * Build a complete, valid Epilog PrintAPI settings object for the given machine.
 *
 * This is the primary function exported by this module. It handles all the
 * generator-specific differences automatically so callers don't need to know them.
 */
export function buildEpilogSettings(opts: BuildSettingsOptions): BuildSettingsResult {
  const warnings: string[] = [];

  // ── Resolve machine ────────────────────────────────────────────────────────
  const model = getModel(opts.machine);
  if (!model) {
    throw new Error(
      `Unknown machine id "${opts.machine}". Valid ids: ${allMachineIds().join(", ")}.`
    );
  }

  const { generator } = model;
  const isProcesses = generator === "Processes";
  const isFusion = generator === "Fusion";
  const isLegacy = generator === "Legacy";
  const isG2 = generator === "G2";

  // ── Validate job_name ──────────────────────────────────────────────────────
  if (!opts.job_name || opts.job_name.length > 255) {
    throw new Error(`job_name must be a non-empty string of 1-255 characters.`);
  }

  // ── firmware_version: required for Processes, warn if missing ──────────────
  let firmwareVersion: string | undefined = opts.firmware_version;
  if (isProcesses && !firmwareVersion) {
    firmwareVersion = "1.4.0"; // placeholder so the settings remain structurally valid
    warnings.push(
      `firmware_version is required for the Processes generator. ` +
      `Defaulted to "1.4.0" — set this to match your actual Epilog runner version.`
    );
  }

  // ── Validate processes array ───────────────────────────────────────────────
  if (!opts.processes || opts.processes.length === 0) {
    throw new Error(`At least one process is required (processes array must not be empty).`);
  }

  // ── Global engrave defaults ────────────────────────────────────────────────
  const globalResolutionDpi = opts.engrave_resolution_dpi ?? 300;
  const globalEngraveDirection = opts.engrave_direction ?? "down";

  // ── Check laser_type compatibility ────────────────────────────────────────
  for (const proc of opts.processes) {
    if (proc.laser_type === "fiber" && !model.dualSource && !model.galvo) {
      warnings.push(
        `Process "${proc.name ?? proc.kind}" specifies laser_type "fiber", ` +
        `but machine "${model.id}" is not a dual-source or fiber-only machine. ` +
        `Verify this is correct.`
      );
    }
  }

  // ── Build process objects ──────────────────────────────────────────────────
  const builtProcesses: Record<string, unknown>[] = [];

  for (const proc of opts.processes) {
    // engrave_process is explicitly NOT available on G2
    if (proc.kind === "engrave" && isG2) {
      throw new Error(
        `engrave_process is not available on the G2 generator (machine: "${model.id}"). ` +
        `Use vector_process or hatch_process instead.`
      );
    }

    switch (proc.kind) {
      case "engrave":
        builtProcesses.push(
          buildEngraveProcess(
            proc,
            isProcesses,
            globalResolutionDpi,
            globalEngraveDirection,
            model.id,
            warnings
          )
        );
        break;
      case "vector":
        builtProcesses.push(buildVectorProcess(proc, model.id, warnings));
        break;
      case "hatch":
        builtProcesses.push(buildHatchProcess(proc, model.id, warnings));
        break;
    }
  }

  // ── Resolve autofocus ──────────────────────────────────────────────────────
  const autofocusValue = resolveAutofocus(opts.autofocus, generator, model.id, warnings);

  // ── Assemble top-level settings object ────────────────────────────────────
  const settings: Record<string, unknown> = {
    job_name: opts.job_name,
    copies: clamp(Math.round(opts.copies ?? 1), 1, 65535),
    processes: builtProcesses,
  };

  // Only include autofocus if not suppressed for no-autofocus machines
  if (autofocusValue !== undefined) {
    settings["autofocus"] = autofocusValue;
  }

  if (firmwareVersion !== undefined) {
    settings["firmware_version"] = firmwareVersion;
  }

  // svg_origin: map our "zero"|"center" to PrintAPI form
  if (opts.svg_origin) {
    settings["svg_origin"] = opts.svg_origin === "center"
      ? "center"
      : { _of: "zero" };
  }

  if (opts.rotary && opts.rotary !== "none") {
    settings["rotary"] = opts.rotary;
  }

  if (opts.job_alignment) {
    settings["job_alignment"] = opts.job_alignment;
  }

  // ── Generator-specific top-level fields ───────────────────────────────────
  //
  // Fusion/Legacy: engrave_resolution and engrave_direction are global (not per-process).
  // The spec says Fusion ALSO requires vector_grid, vector_speed_half, vector_power_comp.
  // G2: no extra top-level fields beyond the common ones.
  // Processes: firmware_version (already set) and per-process resolution — nothing else.

  if (isFusion || isLegacy) {
    settings["engrave_resolution"] = globalResolutionDpi;
    settings["engrave_direction"] = globalEngraveDirection;
  }

  if (isFusion) {
    // These three boolean flags are required by the Fusion generator schema.
    // Default to the most conservative/off values; callers can override by
    // including them in their own settings JSON after building.
    settings["vector_grid"] = false;
    settings["vector_speed_half"] = false;
    settings["vector_power_comp"] = false;
  }

  // ── Build runner commands ──────────────────────────────────────────────────
  // We never ship Epilog's binary; these are the commands the user runs
  // against their own locally-installed copy of the Epilog PrintAPI runner.
  const runnerCommand = [
    "epilog-print-api-runner",
    "--machine", model.id,
    "--svg", "<artwork.svg>",
    "--settings", "<settings.json>",
    // optional: "--ip-addr <MACHINE_IP>  to send directly to the machine"
  ].join(" ");

  const wasiCommand = [
    "wasmtime",
    "--dir=.",
    "--wasi inherit-network=true",
    "epilog_print_api_runner.wasi.wasm",
    "--machine", model.id,
    "--svg", "<artwork.svg>",
    "--settings", "<settings.json>",
  ].join(" ");

  return { settings, generator, model, warnings, runnerCommand, wasiCommand };
}
