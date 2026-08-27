/**
 * @laser-mcp/kernel — vendor-neutral core.
 *
 * Provides the vendor pack contract, the machine/material registry, the safety
 * layer, the settings recommendation engine, search backends, and the MCP
 * registrar shared by the stdio and Cloudflare Worker entry points.
 *
 * The kernel contains no brand-specific logic. Every laser brand ships as a
 * `VendorPack`; see `docs/adding-a-vendor.md`.
 */
export * from "./types.js";
export { createRegistry, machineKey, settingMatchesMachine, type Registry } from "./registry.js";
export {
  prohibitedMaterial,
  safetyNotesFor,
  OUTPUT_SAFETY_FOOTER,
  type ProhibitedMaterial
} from "./safety.js";
export {
  recommendSettings,
  type RecommendQuery,
  type RecommendationResult
} from "./recommend.js";
export { knowledgeChunks, searchTroubleshooting } from "./knowledge.js";
export { tokenize } from "./text.js";
export * from "./search/index.js";
export { registerAll, SERVER_INFO, type ServerDeps, type RegisterResult } from "./mcp/register.js";
export {
  registerKernelTools,
  asText,
  asError,
  LIMITS,
  type KernelToolDeps,
  type ToolResult
} from "./mcp/tools.js";
export {
  registerKernelResources,
  SAFETY_REFERENCE,
  DESIGN_MODEL_REFERENCE
} from "./mcp/resources.js";
export { registerKernelPrompts } from "./mcp/prompts.js";
export { llmsTxt, llmsFullTxt } from "./llms.js";
