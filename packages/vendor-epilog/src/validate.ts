/**
 * Hand-written structural validator for Epilog PrintAPI settings objects.
 *
 * We do NOT import a JSON-Schema library and do NOT copy Epilog's schema files
 * into this repo (which would constitute redistribution of proprietary material).
 * Instead we implement the rules directly from the spec.
 *
 * The validator is intentionally conservative: it catches known-bad configurations
 * and explains why they are wrong, rather than trying to enumerate every valid
 * combination.
 */

import { generatorFor, getModel, type EpilogGenerator } from "./machines.js";

// ── Valid enum sets ─────────────────────────────────────────────────────────

const VALID_DITHERING = new Set([
  "none", "standard", "floyd_steinberg", "jarvis", "stucki",
  "bayer", "brighten", "grayscale_3d"
]);

const VALID_PROCESS_OF = new Set(["engrave_process", "vector_process", "hatch_process"]);

const VALID_FILTER_OF = new Set(["all_filter", "color_filter", "stroke_filter", "attribute_filter"]);

const VALID_AUTOFOCUS_PROCESSES = new Set(["off", "plunger", "thickness"]);

const VALID_ENGRAVE_DIRECTION = new Set(["up", "down"]);

const VALID_VECTOR_SORTING = new Set(["optimized", "none"]);

const VALID_ROTARY = new Set(["none", "rim", "three_jaw"]);

// ── Helper types ────────────────────────────────────────────────────────────

type Rec = Record<string, unknown>;

function isObject(v: unknown): v is Rec {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function isString(v: unknown): v is string {
  return typeof v === "string";
}

function isNumber(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

function isBoolean(v: unknown): v is boolean {
  return typeof v === "boolean";
}

function isArray(v: unknown): v is unknown[] {
  return Array.isArray(v);
}

function isUint16(v: unknown): v is number {
  return isNumber(v) && v >= 1 && v <= 65535 && Number.isInteger(v);
}

function clampWarn(key: string, v: unknown, min: number, max: number, warnings: string[]): void {
  if (isNumber(v) && (v < min || v > max)) {
    warnings.push(`"${key}" value ${v} is outside the valid range [${min}, ${max}].`);
  }
}

// ── Filter validation ───────────────────────────────────────────────────────

function validateFilter(filter: unknown, path: string, errors: string[]): void {
  if (!isObject(filter)) {
    errors.push(`${path}.filter must be an object.`);
    return;
  }
  const of_ = filter["_of"];
  if (!isString(of_) || !VALID_FILTER_OF.has(of_)) {
    errors.push(`${path}.filter._of must be one of: ${[...VALID_FILTER_OF].join(", ")}.`);
    return;
  }
  if (of_ === "color_filter") {
    if (!isArray(filter["colors"])) {
      errors.push(`${path}.filter.colors must be an array of hex color strings.`);
    }
  }
  if (of_ === "attribute_filter") {
    if (!isArray(filter["attributes"])) {
      errors.push(`${path}.filter.attributes must be an array.`);
    }
  }
}

// ── Process validation ──────────────────────────────────────────────────────

function validateEngraveProcess(
  proc: Rec,
  path: string,
  generator: EpilogGenerator,
  errors: string[],
  warnings: string[]
): void {
  // speed + power are always required
  if (!isNumber(proc["speed"]) && !isString(proc["speed"])) {
    errors.push(`${path}.speed is required (integer percent 1-100 recommended).`);
  }
  if (!isNumber(proc["power"])) {
    errors.push(`${path}.power is required (integer percent 1-100).`);
  }

  // resolution and engrave_direction: per-process on Processes, global on others
  if (generator === "Processes") {
    if (!isNumber(proc["resolution"])) {
      errors.push(`${path}.resolution is required per-process for the Processes generator.`);
    }
    if (!isString(proc["engrave_direction"]) || !VALID_ENGRAVE_DIRECTION.has(proc["engrave_direction"] as string)) {
      errors.push(`${path}.engrave_direction must be "up" or "down" for the Processes generator.`);
    }
  }

  // dithering enum check
  if (proc["dithering"] !== undefined) {
    if (!isString(proc["dithering"]) || !VALID_DITHERING.has(proc["dithering"] as string)) {
      errors.push(
        `${path}.dithering "${proc["dithering"]}" is not a valid dithering value. ` +
        `Valid values: ${[...VALID_DITHERING].join(", ")}.`
      );
    }
    // grayscale_3d + fiber is explicitly rejected
    if (proc["dithering"] === "grayscale_3d" && proc["laser_type"] === "fiber") {
      errors.push(
        `${path}: dithering "grayscale_3d" is incompatible with laser_type "fiber".`
      );
    }
  }

  // cycles range
  if (proc["cycles"] !== undefined && !isUint16(proc["cycles"])) {
    errors.push(`${path}.cycles must be an integer in 1-65535.`);
  }

  clampWarn(`${path}.power`, proc["power"], 1, 100, warnings);
  if (isNumber(proc["speed"])) clampWarn(`${path}.speed`, proc["speed"], 1, 100, warnings);
}

function validateVectorProcess(
  proc: Rec,
  path: string,
  errors: string[],
  warnings: string[]
): void {
  if (!isNumber(proc["speed"]) && !isString(proc["speed"])) {
    errors.push(`${path}.speed is required.`);
  }
  if (!isNumber(proc["power"])) {
    errors.push(`${path}.power is required.`);
  }

  if (proc["vector_sorting"] !== undefined && !VALID_VECTOR_SORTING.has(proc["vector_sorting"] as string)) {
    errors.push(`${path}.vector_sorting must be "optimized" or "none".`);
  }

  if (proc["cycles"] !== undefined && !isUint16(proc["cycles"])) {
    errors.push(`${path}.cycles must be an integer in 1-65535.`);
  }

  clampWarn(`${path}.power`, proc["power"], 1, 100, warnings);
  if (isNumber(proc["speed"])) clampWarn(`${path}.speed`, proc["speed"], 1, 100, warnings);
}

function validateHatchProcess(
  proc: Rec,
  path: string,
  errors: string[],
  warnings: string[]
): void {
  if (!isArray(proc["patterns"]) || (proc["patterns"] as unknown[]).length === 0) {
    errors.push(`${path}.patterns must be a non-empty array.`);
  }

  if (proc["cycles"] !== undefined && !isUint16(proc["cycles"])) {
    errors.push(`${path}.cycles must be an integer in 1-65535.`);
  }
}

function validateProcess(
  proc: unknown,
  idx: number,
  generator: EpilogGenerator,
  machineId: string,
  errors: string[],
  warnings: string[]
): void {
  const path = `processes[${idx}]`;

  if (!isObject(proc)) {
    errors.push(`${path} must be an object.`);
    return;
  }

  const of_ = proc["_of"];
  if (!isString(of_) || !VALID_PROCESS_OF.has(of_)) {
    errors.push(`${path}._of must be one of: ${[...VALID_PROCESS_OF].join(", ")}.`);
    return;
  }

  // engrave_process is not available on G2
  if (of_ === "engrave_process" && generator === "G2") {
    errors.push(`${path}: engrave_process is not available for the G2 generator (machine: "${machineId}").`);
  }

  // Validate filter if present
  if (proc["filter"] !== undefined) {
    validateFilter(proc["filter"], path, errors);
  }

  // enabled must be boolean if present
  if (proc["enabled"] !== undefined && !isBoolean(proc["enabled"])) {
    errors.push(`${path}.enabled must be a boolean.`);
  }

  switch (of_) {
    case "engrave_process":
      validateEngraveProcess(proc, path, generator, errors, warnings);
      break;
    case "vector_process":
      validateVectorProcess(proc, path, errors, warnings);
      break;
    case "hatch_process":
      validateHatchProcess(proc, path, errors, warnings);
      break;
  }
}

// ── Main validator ──────────────────────────────────────────────────────────

export interface ValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
  generator: EpilogGenerator | null;
}

/**
 * Validate an Epilog PrintAPI settings object against the spec.
 *
 * @param settings - The raw settings object (from JSON.parse or buildEpilogSettings).
 * @param machineOrGenerator - A machine id (e.g. "edge12") or generator name (e.g. "Processes").
 */
export function validateEpilogSettings(
  settings: unknown,
  machineOrGenerator: string
): ValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  // ── Resolve generator ──────────────────────────────────────────────────────
  let generator: EpilogGenerator | null = null;
  let machineId: string | null = null;

  const directGenerators: EpilogGenerator[] = ["Processes", "G2", "Fusion", "Legacy"];
  const asGenerator = directGenerators.find(
    (g) => g.toLowerCase() === machineOrGenerator.toLowerCase()
  );

  if (asGenerator) {
    generator = asGenerator;
    machineId = null;
  } else {
    const model = getModel(machineOrGenerator);
    if (!model) {
      return {
        valid: false,
        errors: [`Unknown machine or generator: "${machineOrGenerator}".`],
        warnings: [],
        generator: null,
      };
    }
    generator = model.generator;
    machineId = model.id;
  }

  // ── Top-level must be an object ────────────────────────────────────────────
  if (!isObject(settings)) {
    return { valid: false, errors: ["Settings must be a JSON object."], warnings: [], generator };
  }

  // ── Required: job_name ─────────────────────────────────────────────────────
  if (!isString(settings["job_name"]) || settings["job_name"].length === 0 || settings["job_name"].length > 255) {
    errors.push(`job_name must be a non-empty string of 1-255 characters.`);
  }

  // ── Required: copies ──────────────────────────────────────────────────────
  if (!isUint16(settings["copies"])) {
    errors.push(`copies must be an integer in range 1-65535.`);
  }

  // ── Required: processes array ──────────────────────────────────────────────
  if (!isArray(settings["processes"])) {
    errors.push(`processes must be an array.`);
  } else if ((settings["processes"] as unknown[]).length === 0) {
    errors.push(`processes must contain at least one process.`);
  } else {
    for (let i = 0; i < (settings["processes"] as unknown[]).length; i++) {
      validateProcess(
        (settings["processes"] as unknown[])[i],
        i,
        generator,
        machineId ?? machineOrGenerator,
        errors,
        warnings
      );
    }
  }

  // ── Required: autofocus ────────────────────────────────────────────────────
  const af = settings["autofocus"];
  if (generator === "Processes") {
    // Processes: enum string
    if (af !== undefined && (!isString(af) || !VALID_AUTOFOCUS_PROCESSES.has(af as string))) {
      errors.push(`autofocus must be "off", "plunger", or "thickness" for the Processes generator.`);
    }
    // firmware_version is required
    if (!isString(settings["firmware_version"]) || settings["firmware_version"].length === 0) {
      errors.push(`firmware_version is required for the Processes generator.`);
    }
  } else {
    // Fusion / Legacy / G2: boolean
    if (af !== undefined && !isBoolean(af)) {
      errors.push(`autofocus must be a boolean for the ${generator} generator.`);
    }
  }

  // ── Generator-specific top-level fields ────────────────────────────────────
  //
  // Fusion/Legacy require engrave_resolution and engrave_direction globally.
  // Fusion additionally requires vector_grid, vector_speed_half, vector_power_comp.

  if (generator === "Fusion" || generator === "Legacy") {
    if (!isNumber(settings["engrave_resolution"]) || (settings["engrave_resolution"] as number) <= 0) {
      errors.push(`engrave_resolution (DPI, positive integer) is required for the ${generator} generator.`);
    }
    if (!isString(settings["engrave_direction"]) || !VALID_ENGRAVE_DIRECTION.has(settings["engrave_direction"] as string)) {
      errors.push(`engrave_direction must be "up" or "down" for the ${generator} generator.`);
    }
  }

  if (generator === "Fusion") {
    if (!isBoolean(settings["vector_grid"])) {
      errors.push(`vector_grid (boolean) is required for the Fusion generator.`);
    }
    if (!isBoolean(settings["vector_speed_half"])) {
      errors.push(`vector_speed_half (boolean) is required for the Fusion generator.`);
    }
    if (!isBoolean(settings["vector_power_comp"])) {
      errors.push(`vector_power_comp (boolean) is required for the Fusion generator.`);
    }
  }

  // ── Optional rotary ────────────────────────────────────────────────────────
  if (settings["rotary"] !== undefined && !VALID_ROTARY.has(settings["rotary"] as string)) {
    errors.push(`rotary must be one of: ${[...VALID_ROTARY].join(", ")}.`);
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    generator,
  };
}
