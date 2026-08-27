/**
 * Vendor-neutral domain types for laser-mcp.
 *
 * The kernel knows nothing about any specific brand. Every brand ships a
 * `VendorPack` that contributes machines, material settings, guides,
 * troubleshooting, and (optionally) its own file writers and MCP tools.
 *
 * Everything here is plain data so it bundles cleanly into both the Node
 * (stdio) and Cloudflare Worker builds.
 */
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

// ---------------------------------------------------------------------------
// Machines
// ---------------------------------------------------------------------------

export type LaserCategory =
  | "diode"
  | "co2"
  | "fiber"
  | "infrared"
  | "uv"
  | "hybrid";

/** Motion/laser control electronics. Drives what automation is even possible. */
export type ControllerFamily =
  | "grbl" // Ortur, Atomstack, Sculpfun, Creality Falcon, xTool D1...
  | "ruida" // Thunder, Boss, OMTech, Monport, Aeon
  | "trocen"
  | "topwisdom"
  | "galvo-jcz" // EzCad2 / BSL fiber galvo
  | "lihuiyu" // K40 / M2-Nano
  | "proprietary" // vendor DSP with no public protocol
  | "cloud"; // no local control path at all (Glowforge)

export interface WorkArea {
  width: number;
  height: number;
}

export interface Machine {
  /** Stable id, unique WITHIN a vendor. Fully-qualified id is `${vendor}:${id}`. */
  id: string;
  /** Owning vendor pack id, e.g. "xtool". Filled in by the registry. */
  vendor?: string;
  /** Display name, e.g. "xTool D1 Pro". */
  name: string;
  category: LaserCategory;
  /** Available laser module wattages (optical watts). */
  laser_power_w: number[];
  /** Null for machines with no fixed bed (e.g. handheld welders). */
  work_area_mm: WorkArea | null;
  max_pass_through_thickness_mm: number | null;
  /** Names of software that drives this machine, e.g. ["XCS","Studio","LightBurn"]. */
  supported_software: string[];
  connectivity: string[];
  /** USB/network driver name where relevant (CH340, GD32, RNDIS...). */
  driver?: string | null;
  controller?: ControllerFamily | null;
  key_features: string[];
  release_era: string | null;
  product_url: string | null;
  notes?: string;
  sources?: string[];
  /**
   * Free-form vendor extras (e.g. xTool's .xcs extId, Epilog's generator name).
   * Kept opaque so the kernel never needs to know brand specifics.
   */
  vendor_meta?: Record<string, unknown>;
}

// ---------------------------------------------------------------------------
// Material settings
// ---------------------------------------------------------------------------

export type Operation = "cut" | "engrave" | "score";

/** How trustworthy a settings row is. */
export type Confidence = "high" | "medium" | "low" | "community";

export interface MaterialSetting {
  /** Machine name or id this applies to, e.g. "D1 Pro". */
  machine: string;
  /** Owning vendor pack id. Filled in by the registry. */
  vendor?: string;
  /** Laser module wattage the numbers were captured for, if known. */
  laser_power_w: number | null;
  material: string;
  thickness_mm: number | null;
  operation: Operation;
  /** Laser power as a percentage (0-100). */
  power_pct: number | null;
  /** Head speed in mm/s. */
  speed_mm_s: number | null;
  passes: number | null;
  /** Engrave resolution, dots per inch (raster/fill engraving only). */
  dpi: number | null;
  source_url?: string | null;
  confidence: Confidence;
  notes?: string;
}

// ---------------------------------------------------------------------------
// Guides & troubleshooting
// ---------------------------------------------------------------------------

export interface Guide {
  id: string;
  title: string;
  /** Which software/scope this guide covers, e.g. "XCS", "LightBurn", "general". */
  software: string;
  vendor?: string;
  url?: string | null;
  summary?: string;
  /** Markdown body. */
  content: string;
}

export interface TroubleshootingItem {
  id: string;
  symptom: string;
  vendor?: string;
  /** Applicable machine ids/names. Empty/undefined = applies to all. */
  machines?: string[];
  causes: string[];
  fixes: string[];
  source_url?: string | null;
  tags?: string[];
}

// ---------------------------------------------------------------------------
// Vendor capability declaration
// ---------------------------------------------------------------------------

/**
 * How much automation a vendor actually permits. This is the honest,
 * evidence-based tier from the capability survey — not marketing.
 *
 * - `official-api`  vendor publishes a supported programmatic interface
 * - `documented`    format/protocol is documented or solidly reverse-engineered
 * - `knowledge`     no automation surface; we can only advise
 * - `closed`        actively cloud-locked; local automation not possible
 */
export type AutomationTier = "official-api" | "documented" | "knowledge" | "closed";

/** How a job reaches the machine, if at all. */
export type JobDelivery =
  | "none" // we cannot deliver a job; user opens the file by hand
  | "open-in-software" // we emit a project file the vendor software opens
  | "local-agent" // a local command/daemon submits it (Epilog runner, LightBurn UDP)
  | "network"; // direct network submission from anywhere

export interface VendorCapabilities {
  tier: AutomationTier;
  /** Project/design file extensions this pack can WRITE, e.g. [".xcs"]. */
  writes: string[];
  /** File extensions this pack can READ/parse. */
  reads: string[];
  jobDelivery: JobDelivery;
  /** True when the automation path is explicitly sanctioned by the vendor. */
  sanctioned: boolean;
  /** One-line plain statement of what we can and cannot do for this brand. */
  summary: string;
  /** Documentation for the automation surface, if any. */
  docs?: string[];
}

// ---------------------------------------------------------------------------
// Vendor pack
// ---------------------------------------------------------------------------

export interface VendorToolDeps {
  search: SearchBackend;
}

/**
 * A brand (or cross-brand software) plugin.
 *
 * Adding support for a new laser means writing one of these and registering it.
 * Data-only packs are entirely valid — `registerTools` is optional.
 */
export interface VendorPack {
  /** Stable lowercase id, e.g. "xtool", "lightburn", "epilog". */
  id: string;
  /** Display name, e.g. "xTool". */
  name: string;
  /** Short description shown by the `list_vendors` tool. */
  description: string;
  capabilities: VendorCapabilities;
  machines?: Machine[];
  materials?: MaterialSetting[];
  guides?: Guide[];
  troubleshooting?: TroubleshootingItem[];
  /**
   * Register vendor-specific MCP tools (file writers, job submission helpers).
   * Tool names MUST be prefixed with the vendor id, e.g. `xtool_create_xcs`.
   */
  registerTools?: (server: McpServer, deps: VendorToolDeps) => void;
  /** Extra MCP resources, e.g. a file-format reference. */
  resources?: VendorResource[];
  /** Required legal/affiliation notice. Surfaced in tool output and resources. */
  disclaimer: string;
}

export interface VendorResource {
  uri: string;
  name: string;
  title?: string;
  description?: string;
  mimeType?: string;
  /** Resource body, or a function returning it. */
  text: string | (() => string);
}

// ---------------------------------------------------------------------------
// Search
// ---------------------------------------------------------------------------

export type ChunkType =
  | "machine"
  | "material"
  | "guide"
  | "troubleshooting"
  | "safety"
  | "vendor";

/** A unit of searchable knowledge, derived from the registered packs. */
export interface KnowledgeChunk {
  id: string;
  type: ChunkType;
  title: string;
  text: string;
  vendor?: string;
  url?: string | null;
}

export interface SearchHit {
  id: string;
  type: ChunkType;
  title: string;
  snippet: string;
  score: number;
  vendor?: string;
  url?: string | null;
}

export interface SearchBackend {
  readonly kind: "keyword" | "vector";
  search(query: string, k?: number): Promise<SearchHit[]>;
}

export interface EmbeddingVector {
  id: string;
  vector: number[];
}

export interface EmbeddingIndex {
  model: string;
  dims: number;
  vectors: EmbeddingVector[];
}
