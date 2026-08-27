/**
 * Knowledge-only vendor pack for laser platforms with no usable local
 * automation surface.
 *
 * Covers: Glowforge (cloud-locked), Trotec (Ruby REST API — real but not yet
 * implemented here), Universal Laser Systems (print-driver), Kern (KCAM),
 * and GRBL-class diode brands (Ortur, Atomstack, Sculpfun, Creality Falcon,
 * Longer, TwoTrees, WeCreat, Snapmaker, K40/M2-Nano).
 *
 * For GRBL-class brands the key user-facing message is: use the LightBurn
 * pack, which generates real project files. This pack routes them there and
 * provides honest specs, material guidance, and safety notes.
 *
 * We do not generate files, do not submit jobs, and do not pretend to have
 * capabilities we lack.
 */
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  asError,
  asText,
  type Guide,
  type MaterialSetting,
  type TroubleshootingItem,
  type VendorPack
} from "@laser-mcp/kernel";
import machinesData from "./data/machines.json";
import materialsData from "./data/materials.json";
import guidesData from "./data/guides.json";
import troubleshootingData from "./data/troubleshooting.json";
import type { Machine } from "@laser-mcp/kernel";

// ---------------------------------------------------------------------------
// Platform index for routing tools
// ---------------------------------------------------------------------------

interface PlatformInfo {
  /** Canonical lowercase name used as the key. */
  name: string;
  /** Aliases for case-insensitive / partial matching. */
  aliases: string[];
  automationTier: "official-api" | "documented" | "knowledge" | "closed";
  architecture: string;
  officialApi: boolean;
  apiStatus: string;
  lightburnDriven: boolean;
  controller: string;
  cloudDependent: boolean;
  fileFormat: string | null;
  recommendedPack: string;
  nextStep: string;
  notes: string;
}

const PLATFORMS: PlatformInfo[] = [
  {
    name: "glowforge",
    aliases: ["glow forge", "glowforge aura", "glowforge basic", "glowforge plus", "glowforge pro", "glowforge spark"],
    automationTier: "closed",
    architecture: "Browser app → Glowforge cloud → WebSocket → machine. No local path.",
    officialApi: false,
    apiStatus: "No official API as of 2026. Cloud endpoints are not documented for third-party use.",
    lightburnDriven: false,
    controller: "cloud",
    cloudDependent: true,
    fileFormat: null,
    recommendedPack: "knowledge (this pack for guidance only)",
    nextStep:
      "Design in the Glowforge web app (app.glowforge.com). Use Proofgrade materials where possible. " +
      "Use `knowledge_platform_capabilities` for material safety and specs.",
    notes:
      "No file format exists that we can generate. There is no offline mode. If the Glowforge cloud is down, the machine cannot run jobs."
  },
  {
    name: "trotec",
    aliases: [
      "trotec ruby", "trotec speedy", "speedy 100", "speedy 300", "speedy 360", "speedy 400",
      "rayjet", "trotec sp500", "trotec q400", "trotec q800", "trotec r-series"
    ],
    automationTier: "official-api",
    architecture: "Proprietary Trotec DSP controller, driven by Ruby software (or legacy JobControl). " +
      "Ruby 2.9+ exposes a REST API over HTTPS with Personal Access Token auth.",
    officialApi: true,
    apiStatus:
      "Ruby 2.9 (July 2024) introduced a sanctioned REST API with Swagger/OpenAPI docs. " +
      "Ruby 2.10 (Nov 2024) and 2.11 (Jul 2025) are current. A Trotec API client is roadmapped " +
      "but not yet implemented in this pack.",
    lightburnDriven: false,
    controller: "proprietary",
    cloudDependent: false,
    fileFormat: ".rld (RDWorks-compatible)",
    recommendedPack:
      "knowledge (this pack for guidance); trotec pack (roadmapped — not yet released)",
    nextStep:
      "For immediate automation: obtain a PAT in Ruby → Settings → User Management → Personal Access Tokens, " +
      "then explore the Swagger UI at http://<ruby-host>:8080/swagger. " +
      "For no-code automation: use Ruby JobManager folder-watch (drop an .rld file into a watched folder). " +
      "See the guide 'Trotec Ruby REST API: how to get started'.",
    notes:
      "Not LightBurn-compatible. Design in CorelDRAW or Illustrator and print to Ruby/JobControl. " +
      "The REST API is the real deal — it is vendor-sanctioned, not a reverse-engineered protocol."
  },
  {
    name: "universal laser systems",
    aliases: ["uls", "vls", "pls", "ils", "ultra x", "ulsinc", "universal laser"],
    automationTier: "knowledge",
    architecture:
      "Print-driver workflow. Jobs arrive as print output from CorelDRAW, Illustrator, etc. " +
      "into UCP (Universal Control Panel) or LSM (Laser System Manager for ULTRA X series).",
    officialApi: false,
    apiStatus:
      "No public SDK or software API. The 'Automation Interface' is hardware I/O signals (PLC/conveyor start-stop-fault-done), not a software API.",
    lightburnDriven: false,
    controller: "proprietary",
    cloudDependent: false,
    fileFormat: null,
    recommendedPack: "knowledge (this pack for guidance only)",
    nextStep:
      "Design in CorelDRAW or Illustrator, set laser parameters via colour mapping, and print to the ULS driver. " +
      "For PLC integration, use the hardware I/O signals. Contact ULS for custom integration inquiries.",
    notes:
      "Not LightBurn-compatible. Interchangeable laser cartridges support CO2 9.3µm, 10.6µm, and fiber — " +
      "check which cartridge is installed before selecting materials."
  },
  {
    name: "kern",
    aliases: ["kern laser", "kcam", "kern hse", "optiflex", "fibercut", "kern fiber"],
    automationTier: "knowledge",
    architecture:
      "Proprietary KCAM software driven by DXF, PDF, NC/G-code, PLT, or TIF input. " +
      "Documented design path: CorelDRAW → KCAM PDF Exporter macro → KCAM.",
    officialApi: false,
    apiStatus:
      "No public SDK. Hardware I/O signals available for PLC handshaking. Custom integrations are made-to-order.",
    lightburnDriven: false,
    controller: "proprietary",
    cloudDependent: false,
    fileFormat: "DXF, PDF, NC/G-code, PLT, TIF",
    recommendedPack: "knowledge (this pack for guidance only)",
    nextStep:
      "Design in CorelDRAW (preferred) using the Kern PDF Exporter macro, or export DXF from AutoCAD. " +
      "Open in KCAM. For PLC integration, use the hardware I/O interface. " +
      "Contact Kern for custom integration projects.",
    notes:
      "Industrial US manufacturer, Minnesota, since 1982. Large-format CO2 and fiber. " +
      "Not LightBurn-compatible."
  },
  {
    name: "ortur",
    aliases: ["ortur laser master", "laser master 2", "laser master 3", "lm2", "lm3"],
    automationTier: "documented",
    architecture: "GRBL controller. Fully driven by LightBurn software.",
    officialApi: false,
    apiStatus: "No official API. GRBL is an open protocol; LightBurn drives it via USB or WiFi.",
    lightburnDriven: true,
    controller: "grbl",
    cloudDependent: false,
    fileFormat: ".lbrn2 (LightBurn project)",
    recommendedPack: "lightburn",
    nextStep:
      "Use the LightBurn pack: `lightburn_create_lbrn` generates real project files for Ortur machines.",
    notes: "GRBL-based. LightBurn is the recommended software."
  },
  {
    name: "atomstack",
    aliases: ["atom stack", "atomstack a5", "atomstack x7", "atomstack s10"],
    automationTier: "documented",
    architecture: "GRBL controller. Fully driven by LightBurn software.",
    officialApi: false,
    apiStatus: "No official API. GRBL is an open protocol; LightBurn drives it via USB or WiFi.",
    lightburnDriven: true,
    controller: "grbl",
    cloudDependent: false,
    fileFormat: ".lbrn2 (LightBurn project)",
    recommendedPack: "lightburn",
    nextStep:
      "Use the LightBurn pack: `lightburn_create_lbrn` generates real project files for Atomstack machines.",
    notes: "GRBL-based. LightBurn is the recommended software."
  },
  {
    name: "sculpfun",
    aliases: ["sculpfun s9", "sculpfun s30"],
    automationTier: "documented",
    architecture: "GRBL controller. Fully driven by LightBurn software.",
    officialApi: false,
    apiStatus: "No official API. GRBL is an open protocol; LightBurn drives it via USB or WiFi.",
    lightburnDriven: true,
    controller: "grbl",
    cloudDependent: false,
    fileFormat: ".lbrn2 (LightBurn project)",
    recommendedPack: "lightburn",
    nextStep:
      "Use the LightBurn pack: `lightburn_create_lbrn` generates real project files for Sculpfun machines.",
    notes: "GRBL-based. LightBurn is the recommended software."
  },
  {
    name: "creality falcon",
    aliases: ["creality", "falcon2", "falcon 2", "creality laser"],
    automationTier: "documented",
    architecture: "GRBL or GRBL-M3 controller. Fully driven by LightBurn software.",
    officialApi: false,
    apiStatus: "No official API. GRBL is an open protocol.",
    lightburnDriven: true,
    controller: "grbl",
    cloudDependent: false,
    fileFormat: ".lbrn2 (LightBurn project)",
    recommendedPack: "lightburn",
    nextStep:
      "Use the LightBurn pack: `lightburn_create_lbrn` generates real project files. " +
      "Select GRBL or GRBL-M3 device profile based on your Falcon2 variant.",
    notes: "GRBL/GRBL-M3. Controller variant affects LightBurn device profile selection."
  },
  {
    name: "longer",
    aliases: ["longer ray5", "ray5"],
    automationTier: "documented",
    architecture: "GRBL controller. Fully driven by LightBurn software.",
    officialApi: false,
    apiStatus: "No official API. GRBL is an open protocol.",
    lightburnDriven: true,
    controller: "grbl",
    cloudDependent: false,
    fileFormat: ".lbrn2 (LightBurn project)",
    recommendedPack: "lightburn",
    nextStep:
      "Use the LightBurn pack: `lightburn_create_lbrn` generates real project files for Longer Ray5.",
    notes: "GRBL-based. LightBurn is the recommended software."
  },
  {
    name: "twotrees",
    aliases: ["two trees", "ts2", "twotrees ts2"],
    automationTier: "documented",
    architecture: "GRBL controller. Fully driven by LightBurn software. Connect at 115200 baud.",
    officialApi: false,
    apiStatus: "No official API. GRBL is an open protocol.",
    lightburnDriven: true,
    controller: "grbl",
    cloudDependent: false,
    fileFormat: ".lbrn2 (LightBurn project)",
    recommendedPack: "lightburn",
    nextStep:
      "Use the LightBurn pack: `lightburn_create_lbrn` generates real project files. " +
      "Set baud rate to 115200 in LightBurn device setup.",
    notes: "GRBL at 115200 baud."
  },
  {
    name: "wecreat",
    aliases: ["we creat", "wecreat vision", "vision"],
    automationTier: "documented",
    architecture:
      "Proprietary GRBL variant. LightBurn USB-only (network not supported). " +
      "Requires MakeIt 2.0.0+, firmware ≥2.0.19.005, LightBurn ≥1.6.00.",
    officialApi: false,
    apiStatus: "No official API. Proprietary GRBL variant with LightBurn USB support.",
    lightburnDriven: true,
    controller: "grbl",
    cloudDependent: false,
    fileFormat: ".lbrn2 (LightBurn project)",
    recommendedPack: "lightburn",
    nextStep:
      "Use the LightBurn pack once version requirements are met. " +
      "Connect via USB only — not WiFi/network. " +
      "Requirements: MakeIt ≥2.0.0, firmware ≥2.0.19.005, LightBurn ≥1.6.00.",
    notes:
      "Proprietary GRBL variant. LightBurn USB-only. Network mode is not supported in LightBurn."
  },
  {
    name: "snapmaker",
    aliases: ["snapmaker artisan", "snapmaker 2", "snapmaker ray"],
    automationTier: "knowledge",
    architecture:
      "Multi-tool platform. Luban software is open source. " +
      "Unofficial HTTP API: POST /api/v1/connect, POST /api/v1/upload, GET /api/v1/status, POST /api/v1/execute_code. " +
      "Laser module also LightBurn-compatible.",
    officialApi: false,
    apiStatus:
      "Unofficial HTTP API (community-documented from Luban source; firmware-dependent; not officially supported). " +
      "Luban is open source: https://github.com/Snapmaker/Luban",
    lightburnDriven: true,
    controller: "proprietary",
    cloudDependent: false,
    fileFormat: ".gcode (for API upload), .lbrn2 (via LightBurn)",
    recommendedPack: "lightburn (for laser module), or use Luban directly",
    nextStep:
      "For the laser module: use the LightBurn pack. " +
      "For the HTTP API: call POST /api/v1/connect first to get a session token, then POST /api/v1/upload with a .gcode file. " +
      "See the guide 'Snapmaker: Luban is open source, and the unofficial machine HTTP API'.",
    notes:
      "Unofficial API is firmware-dependent and may change without notice. " +
      "Luban source: https://github.com/Snapmaker/Luban"
  },
  {
    name: "k40",
    aliases: ["k40 whisperer", "m2-nano", "m2 nano", "lihuiyu", "lhymicro", "co2 k40"],
    automationTier: "knowledge",
    architecture:
      "Lihuiyu (M2-Nano) board using Lhymicro-GL protocol (not G-code). " +
      "Open-source drivers: K40 Whisperer, meerk40t.",
    officialApi: false,
    apiStatus:
      "No official API. Open-source drivers (K40 Whisperer, meerk40t) reverse-engineer the Lhymicro-GL protocol.",
    lightburnDriven: false,
    controller: "lihuiyu",
    cloudDependent: false,
    fileFormat: null,
    recommendedPack:
      "Use K40 Whisperer or meerk40t for stock hardware. " +
      "After a board swap to GRBL/Ruida, use the lightburn pack.",
    nextStep:
      "For stock M2-Nano: use K40 Whisperer (https://www.scorchworks.com/K40whisperer/) " +
      "or meerk40t (https://github.com/meerk40t/meerk40t). " +
      "LightBurn does NOT support the stock M2-Nano. " +
      "To use LightBurn, swap the controller board for a GRBL or Ruida board.",
    notes:
      "LightBurn has never supported the stock M2-Nano Lhymicro-GL protocol. Board swap required for LightBurn."
  }
];

// ---------------------------------------------------------------------------
// Lookup helper
// ---------------------------------------------------------------------------

function normStr(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function findPlatform(query: string): PlatformInfo | null {
  const q = normStr(query);
  // Exact name match first
  for (const p of PLATFORMS) {
    if (p.name === q) return p;
  }
  // Alias match
  for (const p of PLATFORMS) {
    if (p.aliases.some((a) => normStr(a) === q)) return p;
  }
  // Partial match on name or alias
  for (const p of PLATFORMS) {
    if (p.name.includes(q) || q.includes(p.name)) return p;
    if (p.aliases.some((a) => normStr(a).includes(q) || q.includes(normStr(a)))) return p;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Automation tiers table (resource body)
// ---------------------------------------------------------------------------

const AUTOMATION_TIERS_TABLE = `# Laser platform automation tiers

This table covers all platforms in the laser-mcp knowledge pack, plus xTool, LightBurn-driven brands, and Epilog for reference.

| Brand | Software | File format | Official API | LightBurn | Controller | Cloud dependency | Automation tier | What laser-mcp can do |
|---|---|---|---|---|---|---|---|---|
| Glowforge | Glowforge App | None (cloud only) | No | No | cloud | Yes — required | closed | Specs, material guidance, safety only |
| Trotec | Ruby / JobControl | .rld | Yes (Ruby 2.9+, PAT auth) | No | proprietary | No | official-api | Specs, guidance; API client roadmapped |
| Universal Laser Systems | UCP / LSM | None (print driver) | No (hardware I/O only) | No | proprietary | No | knowledge | Specs, material guidance, safety only |
| Kern | KCAM | DXF, PDF, NC, PLT | No (hardware I/O only) | No | proprietary | No | knowledge | Specs, material guidance, safety only |
| Ortur | LightBurn / LaserGRBL | .lbrn2 | No | Yes | grbl | No | documented | Route to LightBurn pack |
| Atomstack | LightBurn / LaserGRBL | .lbrn2 | No | Yes | grbl | No | documented | Route to LightBurn pack |
| Sculpfun | LightBurn / LaserGRBL | .lbrn2 | No | Yes | grbl | No | documented | Route to LightBurn pack |
| Creality Falcon | LightBurn / LaserGRBL | .lbrn2 | No | Yes | grbl / grbl-m3 | No | documented | Route to LightBurn pack |
| Longer | LightBurn / LaserGRBL | .lbrn2 | No | Yes | grbl | No | documented | Route to LightBurn pack |
| TwoTrees | LightBurn / LaserGRBL | .lbrn2 | No | Yes (115200 baud) | grbl | No | documented | Route to LightBurn pack |
| WeCreat Vision | MakeIt / LightBurn | .lbrn2 | No | USB only (≥1.6.00) | grbl (proprietary variant) | No | documented | Route to LightBurn pack (with caveats) |
| Snapmaker | Luban (open source) | .gcode / .lbrn2 | Unofficial HTTP API | Yes (laser module) | proprietary | No | knowledge | Specs, guidance; route to LightBurn for laser |
| K40 / M2-Nano | K40 Whisperer / meerk40t | None (Lhymicro-GL) | No | No (stock board) | lihuiyu | No | knowledge | Route to K40 Whisperer / meerk40t |
| xTool D1/D1 Pro | XCS / LightBurn | .xcs / .lbrn2 | No | Yes | grbl | No | documented | xTool pack writes .xcs; LightBurn pack |
| xTool S1/P2/F1 | XCS / Studio | .xcs | No | S1: yes, others: no | proprietary | No | documented | xTool pack writes .xcs |
| Epilog | Epilog Software Suite / PrintAPI | SVG + JSON settings -> .prn | **Yes — official PrintAPI** | No | proprietary | No | official-api | Epilog pack builds validated settings + SVG; you run Epilog's own runner |
| Thunder / OMTech / Boss | LightBurn / RDWorks | .lbrn2 / .rd | No | Yes | ruida | No | documented | LightBurn pack |

**Notes:**
- "Official API" means a vendor-sanctioned, documented programmatic interface. Reverse-engineered protocols are not official.
- "LightBurn" column indicates whether LightBurn software can drive the machine natively.
- Trotec's REST API is real and sanctioned but this pack has not yet implemented a client.
- K40 with M2-Nano board: LightBurn does NOT support the stock board. Use K40 Whisperer or meerk40t.
- WeCreat Vision requires USB connection and specific firmware/software versions for LightBurn.

*Specifications are from public sources and may be out of date. Verify against the vendor before purchase or operation.*
`;

// ---------------------------------------------------------------------------
// registerTools
// ---------------------------------------------------------------------------

function registerTools(server: McpServer): void {
  // -------------------------------------------------------------------------
  // knowledge_platform_capabilities
  // -------------------------------------------------------------------------
  server.registerTool(
    "knowledge_platform_capabilities",
    {
      title: "Look up laser platform automation capabilities",
      description:
        "Look up what automation is and is not possible for a specific laser platform. " +
        "Returns architecture, official API status, LightBurn compatibility, recommended pack, " +
        "and a plain-language next step. This is the routing tool — if a brand is LightBurn-driven, " +
        "it tells you to use `lightburn_create_lbrn` instead.",
      inputSchema: {
        platform: z
          .string()
          .min(1)
          .describe(
            "Platform or brand name, e.g. 'Glowforge', 'Trotec', 'Ortur', 'K40'. " +
              "Tolerant of partial matches and spacing variations."
          )
      }
    },
    async ({ platform }) => {
      const found = findPlatform(platform);
      if (!found) {
        return asError(
          `Platform '${platform}' was not found in the knowledge base. ` +
            `Known platforms: Glowforge, Trotec, Universal Laser Systems (ULS), Kern, ` +
            `Ortur, Atomstack, Sculpfun, Creality Falcon, Longer, TwoTrees, WeCreat Vision, ` +
            `Snapmaker, K40/M2-Nano. ` +
            `For xTool machines, use the xTool pack. ` +
            `For Epilog machines, use the Epilog pack. ` +
            `For Thunder/OMTech/Boss/Ruida machines, use the LightBurn pack.`
        );
      }

      return asText({
        platform: found.name,
        automation_tier: found.automationTier,
        architecture: found.architecture,
        official_api: found.officialApi,
        api_status: found.apiStatus,
        lightburn_driven: found.lightburnDriven,
        controller: found.controller,
        cloud_dependent: found.cloudDependent,
        file_format: found.fileFormat,
        recommended_pack: found.recommendedPack,
        next_step: found.nextStep,
        notes: found.notes,
        disclaimer:
          "Unofficial community project. Not affiliated with or endorsed by any manufacturer named. " +
          "Verify specifications against the vendor before purchase or operation."
      });
    }
  );

  // -------------------------------------------------------------------------
  // knowledge_compare_platforms
  // -------------------------------------------------------------------------
  server.registerTool(
    "knowledge_compare_platforms",
    {
      title: "Compare laser platforms",
      description:
        "Compare 2-6 laser platforms across: automation tier, official API, file format, " +
        "LightBurn support, controller, cloud dependency. Returns a side-by-side comparison " +
        "and an honest takeaway.",
      inputSchema: {
        platforms: z
          .array(z.string().min(1))
          .min(2)
          .max(6)
          .describe("Array of 2-6 platform names to compare, e.g. ['Glowforge', 'Ortur', 'Trotec'].")
      }
    },
    async ({ platforms }) => {
      if (platforms.length < 2) {
        return asError("At least 2 platforms are required for a comparison.");
      }

      const results: Array<{
        query: string;
        found: boolean;
        data?: {
          name: string;
          automation_tier: string;
          official_api: boolean;
          file_format: string | null;
          lightburn: boolean;
          controller: string;
          cloud_dependent: boolean;
        };
        error?: string;
      }> = [];

      const foundPlatforms: PlatformInfo[] = [];

      for (const query of platforms) {
        const p = findPlatform(query);
        if (!p) {
          results.push({
            query,
            found: false,
            error: `'${query}' not found in knowledge base`
          });
        } else {
          foundPlatforms.push(p);
          results.push({
            query,
            found: true,
            data: {
              name: p.name,
              automation_tier: p.automationTier,
              official_api: p.officialApi,
              file_format: p.fileFormat,
              lightburn: p.lightburnDriven,
              controller: p.controller,
              cloud_dependent: p.cloudDependent
            }
          });
        }
      }

      // Build takeaway
      const cloudLocked = foundPlatforms.filter((p) => p.cloudDependent);
      const hasApi = foundPlatforms.filter((p) => p.officialApi);
      const lightburnDriven = foundPlatforms.filter((p) => p.lightburnDriven);
      const openController = foundPlatforms.filter(
        (p) => !p.cloudDependent && (p.controller === "grbl" || p.controller === "ruida")
      );

      const takeawayParts: string[] = [];

      if (cloudLocked.length > 0) {
        takeawayParts.push(
          `${cloudLocked.map((p) => p.name).join(", ")} ${cloudLocked.length === 1 ? "is" : "are"} cloud-locked — ` +
            `${cloudLocked.length === 1 ? "it" : "they"} cannot operate without an internet connection and ` +
            `${cloudLocked.length === 1 ? "has" : "have"} no local automation path.`
        );
      }
      if (hasApi.length > 0) {
        takeawayParts.push(
          `${hasApi.map((p) => p.name).join(", ")} ${hasApi.length === 1 ? "has" : "have"} a real, sanctioned API — ` +
            `the best automation target in this comparison.`
        );
      }
      if (lightburnDriven.length > 0) {
        takeawayParts.push(
          `${lightburnDriven.map((p) => p.name).join(", ")} ${lightburnDriven.length === 1 ? "is" : "are"} driven by LightBurn — ` +
            `use the LightBurn pack to generate real project files.`
        );
      }
      if (openController.length > 0) {
        takeawayParts.push(
          `${openController.map((p) => p.name).join(", ")} ${openController.length === 1 ? "uses" : "use"} an open controller (GRBL/Ruida), ` +
            `giving the most flexibility and offline operation.`
        );
      }
      if (takeawayParts.length === 0) {
        takeawayParts.push(
          "All platforms in this comparison use proprietary software with limited automation surfaces. " +
            "Contact vendors directly for integration options."
        );
      }

      return asText({
        comparison: results,
        takeaway: takeawayParts.join(" "),
        disclaimer:
          "Unofficial community project. Not affiliated with or endorsed by any manufacturer named. " +
          "Verify specifications against the vendor before purchase or operation."
      });
    }
  );
}

// ---------------------------------------------------------------------------
// Pack definition
// ---------------------------------------------------------------------------

export const knowledgePack: VendorPack = {
  id: "knowledge",
  name: "Other platforms (knowledge only)",
  description:
    "Knowledge-only pack covering laser platforms with no usable local automation surface: " +
    "Glowforge (cloud-locked), Trotec (Ruby REST API — real but not yet implemented), " +
    "Universal Laser Systems (print-driver), Kern (KCAM). " +
    "Also covers GRBL-class diode brands (Ortur, Atomstack, Sculpfun, Creality Falcon, " +
    "Longer, TwoTrees, WeCreat, Snapmaker, K40/M2-Nano) with routing advice — " +
    "these are driven by LightBurn and the LightBurn pack generates real files for them.",
  capabilities: {
    tier: "knowledge",
    writes: [],
    reads: [],
    jobDelivery: "none",
    sanctioned: false,
    summary:
      "This pack provides machine specs, material guidance, safety notes, and workflow advice. " +
      "It cannot generate job files and cannot control any machine. " +
      "For GRBL-driven brands (Ortur, Atomstack, Sculpfun, Creality Falcon, Longer, TwoTrees, WeCreat), " +
      "the LightBurn pack generates real .lbrn2 project files — use that instead. " +
      "For Glowforge, design in their web app. " +
      "For Trotec, the Ruby REST API is real and sanctioned but a client is not yet implemented here.",
    docs: [
      "https://www.troteclaser.com/en/resources/blog/laser-software-automation-how-ruby-takes-you-from-manual-to-api",
      "https://www.troteclaser.com/en-us/helpcenter/software/ruby/ruby-2-9",
      "https://github.com/Snapmaker/Luban",
      "https://www.scorchworks.com/K40whisperer/",
      "https://github.com/meerk40t/meerk40t"
    ]
  },
  machines: machinesData as unknown as Machine[],
  materials: materialsData as unknown as MaterialSetting[],
  guides: guidesData as unknown as Guide[],
  troubleshooting: troubleshootingData as unknown as TroubleshootingItem[],
  registerTools,
  resources: [
    {
      uri: "laser://knowledge/automation-tiers",
      name: "automation-tiers",
      title: "Laser platform automation tiers",
      description:
        "Complete reference table: every brand in this pack plus xTool, LightBurn-driven machines, " +
        "and Epilog. Columns: Brand | Software | Format | Official API | LightBurn | Controller | " +
        "Cloud dependency | Automation tier | What we can do.",
      mimeType: "text/markdown",
      text: AUTOMATION_TIERS_TABLE
    }
  ],
  disclaimer:
    "Unofficial community project, not affiliated with or endorsed by Glowforge Inc., Trotec Laser, " +
    "Universal Laser Systems, Kern Laser Systems, Ortur, Atomstack, Sculpfun, Creality, Longer, " +
    "TwoTrees, WeCreat, Snapmaker, or any other manufacturer named in this pack. " +
    "Specifications and API information are from public sources and may be out of date — " +
    "verify against the vendor before purchase or operation. " +
    "No warranty is provided for the accuracy of material settings; always test on scrap first."
};
