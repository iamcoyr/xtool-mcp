/**
 * @laser-mcp/vendor-epilog
 *
 * Epilog Laser vendor pack implementing the PrintAPI workflow:
 *   settings JSON + colour-layered SVG + runner command.
 *
 * Legal note: Epilog's PrintAPI runner is proprietary-licensed. This package
 * generates only its own output (settings JSON, SVG, CLI invocations). It does
 * NOT bundle, embed, download, or execute Epilog's runner binary or WASM.
 * Download the runner from https://github.com/EpilogLaserCorp/epilog-print-api-release.
 */

// ── Primary pack export ────────────────────────────────────────────────────
export { epilogPack } from "./pack.js";

// ── Settings builder ───────────────────────────────────────────────────────
export {
  buildEpilogSettings,
  type BuildSettingsOptions,
  type BuildSettingsResult,
  type EpilogProcessInput,
} from "./settings.js";

// ── Validator ──────────────────────────────────────────────────────────────
export { validateEpilogSettings, type ValidationResult } from "./validate.js";

// ── SVG helper ─────────────────────────────────────────────────────────────
export {
  designToEpilogSvg,
  EPILOG_COLORS,
  type DesignToEpilogSvgResult,
  type EpilogOpColor,
} from "./svg.js";

// ── Machine table ──────────────────────────────────────────────────────────
export {
  EPILOG_MODELS,
  getModel,
  generatorFor,
  allMachineIds,
  type EpilogGenerator,
  type EpilogModel,
} from "./machines.js";
