/**
 * @laser-mcp/vendor-lightburn
 *
 * LightBurn cross-brand laser control software pack.
 * Generates .lbrn2 project files, parses .lbrn2 files,
 * and plans LightBurn UDP automation sequences.
 */

export { lightburnPack } from "./pack.js";
export { buildLbrn2 } from "./lbrn2/writer.js";
export { parseLbrn2 } from "./lbrn2/parse.js";
export { planUdpRun } from "./udp.js";

// Re-export public types
export type { LbrnLayer, BuildLbrnOptions, BuildLbrnResult } from "./lbrn2/writer.js";
export type { ParseLbrn2Result } from "./lbrn2/parse.js";
export type { LbUdpCommand, UdpPlanStep, UdpPlan, PlanUdpRunOptions } from "./udp.js";
