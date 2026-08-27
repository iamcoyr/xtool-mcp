/**
 * Epilog Laser vendor pack.
 *
 * Legal / redistribution posture:
 * Epilog publishes an official PrintAPI under a proprietary license. The license
 * permits distributing verbatim copies of the Software's output, but explicitly
 * prohibits creating derivative works and redistributing the runner binary.
 *
 * Therefore this pack:
 *   - Generates the settings JSON (our own output, not Epilog's)
 *   - Generates a colour-layered SVG (our own output)
 *   - Emits the exact CLI command the user runs against THEIR OWN copy of
 *     Epilog's runner (downloaded from Epilog's own GitHub)
 *   - NEVER bundles, embeds, downloads, or executes Epilog's runner binary or WASM
 *   - NEVER copies Epilog's schema JSON files into this repository
 */

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { VendorPack, VendorToolDeps, Machine, MaterialSetting, Guide, TroubleshootingItem } from "@laser-mcp/kernel";
import { EPILOG_MODELS, getModel, allMachineIds } from "./machines.js";
import { buildEpilogSettings, type BuildSettingsOptions, type EpilogProcessInput } from "./settings.js";
import { validateEpilogSettings } from "./validate.js";
import { designToEpilogSvg, EPILOG_COLORS } from "./svg.js";
import type { Design } from "@laser-mcp/kernel/design";

import machinesData from "./data/machines.json";
import materialsData from "./data/materials.json";
import guidesData from "./data/guides.json";
import troubleshootingData from "./data/troubleshooting.json";

// ---------------------------------------------------------------------------
// Resource bodies
// ---------------------------------------------------------------------------

const PRINTAPI_REFERENCE = `# Epilog PrintAPI Settings Reference

## Top-level keys (all generators)
- job_name: string (1-255 chars, required)
- copies: uint16 1-65535 (required)
- autofocus: Processes=enum("off"|"plunger"|"thickness"); Fusion/Legacy/G2=boolean
- processes: array (minItems 1, required)
- svg_origin: { "_of": "zero" } (default) | "center"
- generic_font_families: optional
- rotary: "none" | "rim" | "three_jaw"
- job_alignment: { centering_point, centering_offset? }

## Processes generator only
- firmware_version: string (required)
- resolution + engrave_direction are per-process inside each engrave_process

## Fusion generator only (additional top-level)
- engrave_resolution: uint16 DPI (required, global)
- engrave_direction: "up" | "down" (required, global)
- vector_grid: boolean (required)
- vector_speed_half: boolean (required)
- vector_power_comp: boolean (required)

## Legacy generator only (additional top-level)
- engrave_resolution: uint16 DPI (required, global)
- engrave_direction: "up" | "down" (required, global)

## Process discriminants (_of)
- engrave_process (NOT available on G2)
- vector_process
- hatch_process

## Dithering enum (engrave_process)
none | standard | floyd_steinberg | jarvis | stucki | bayer | brighten | grayscale_3d
CONSTRAINT: grayscale_3d is rejected on fiber laser processes

## Filter types (_of)
- all_filter
- color_filter { colors: string[] }
- stroke_filter
- attribute_filter { attributes: [{id, attribute: "all"|"stroke"|"fill"}] }

## Speed/power units
- speed: integer percent 1-100 (preferred); string "50mm/s"/"5cm/s"/"2in/s" (v1.4.0+, known firmware bugs)
- power: integer percent 1-100
- frequency: number (percent) | string "20kHz"/"1MHz"/"20000Hz" (fiber only)
- waveform: number (percent) | string "100ns" (MOPA/waveform-fiber only)
- lengths (thickness/offset/focus/kerf): number (mm) | string with mm/cm/in unit

## laser_type
"co2" | "fiber" — only dual-source machines accept fiber: pro24/32/36/48, fusion32_m2, fusion40_m2
`;

const MACHINE_GENERATORS_TABLE = `# Epilog Machine → Generator Table

| Machine ID | Display Name | Generator | Dual Source | Galvo |
|---|---|---|---|---|
| pro24 | Fusion Pro 24 | Processes | Yes | No |
| pro32 | Fusion Pro 32 | Processes | Yes | No |
| pro36 | Fusion Pro 36 | Processes | Yes | No |
| pro48 | Fusion Pro 48 | Processes | Yes | No |
| ascent12 | Fusion Ascent 12 | Processes | No | No |
| ascent24 | Fusion Ascent 24 | Processes | No | No |
| ascent36 | Fusion Ascent 36 | Processes | No | No |
| edge12 | Fusion Edge 12 | Processes | No | No |
| edge24 | Fusion Edge 24 | Processes | No | No |
| edge36 | Fusion Edge 36 | Processes | No | No |
| maker12 | Fusion Maker 12 | Processes | No | No |
| maker24 | Fusion Maker 24 | Processes | No | No |
| maker36 | Fusion Maker 36 | Processes | No | No |
| g100_4x4 | G100 Galvo 4x4 | Processes | No | Yes |
| g100_6x6 | G100 Galvo 6x6 | Processes | No | Yes |
| g2 | G2 Galvo | G2 | No | Yes |
| fusion32_m2 | Fusion M2 32 | Fusion | Yes | No |
| fusion40_m2 | Fusion M2 40 | Fusion | Yes | No |
| fusion32 | Fusion 32 | Fusion | No | No |
| fusion32_fibermark | Fusion 32 Fibermark | Fusion | No | No |
| fusion40 | Fusion 40 | Fusion | No | No |
| fibermark24 | FiberMark 24 | Legacy | No | No |
| fibermark24_s2 | FiberMark 24 S2 | Legacy | No | No |
| zing16 | Zing 16 | Legacy | No | No |
| zing24 | Zing 24 | Legacy | No | No |
| helix24 | Helix 24 | Legacy | No | No |
| mini18 | Mini 18 | Legacy | No | No |
| mini24 | Mini 24 | Legacy | No | No |
| ext36 | Ext 36 | Legacy | No | No |

## Generator Cheat Sheet

### Processes (current machines)
- firmware_version: required
- autofocus: "off" | "plunger" | "thickness"
- resolution + engrave_direction: inside each engrave_process

### G2 (g2 only)
- No engrave_process
- autofocus: boolean

### Fusion (original Fusion/M2 series)
- engrave_resolution + engrave_direction: top-level global
- vector_grid + vector_speed_half + vector_power_comp: top-level required booleans
- autofocus: boolean

### Legacy (FiberMark/Zing/Helix/Mini/Ext)
- engrave_resolution + engrave_direction: top-level global
- autofocus: boolean (omit on FiberMark and Zing — no hardware)
`;

// ---------------------------------------------------------------------------
// Zod schemas for tool inputs
// ---------------------------------------------------------------------------

const ProcessFilterSchema = z.union([
  z.object({ by: z.literal("all") }),
  z.object({ by: z.literal("color"), colors: z.array(z.string()) }),
  z.object({
    by: z.literal("attribute"),
    attributes: z.array(z.object({ id: z.string(), attribute: z.enum(["all", "stroke", "fill"]) }))
  })
]);

const ProcessInputSchema = z.object({
  kind: z.enum(["engrave", "vector", "hatch"]),
  name: z.string().optional(),
  filter: ProcessFilterSchema.optional(),
  speed_pct: z.number().optional(),
  power_pct: z.number().optional(),
  frequency: z.union([z.number(), z.string()]).optional(),
  waveform: z.union([z.number(), z.string()]).optional(),
  cycles: z.number().optional(),
  dithering: z.string().optional(),
  resolution_dpi: z.number().optional(),
  engrave_direction: z.enum(["up", "down"]).optional(),
  laser_type: z.enum(["co2", "fiber"]).optional(),
  thickness: z.union([z.number(), z.string()]).optional(),
  focus: z.union([z.number(), z.string()]).optional(),
  offset: z.union([z.number(), z.string()]).optional(),
  air_assist: z.boolean().optional(),
  unidirectional: z.boolean().optional(),
  precision_sync: z.boolean().optional(),
  vector_sorting: z.enum(["optimized", "none"]).optional(),
  kerf_mm: z.number().optional(),
  beziers: z.boolean().optional(),
  operations: z.array(z.record(z.unknown())).optional(),
});

const BuildSettingsSchema = z.object({
  machine: z.string().describe("Epilog machine id, e.g. 'edge12'"),
  job_name: z.string().describe("Job name, 1-255 characters"),
  copies: z.number().optional(),
  autofocus: z.union([z.enum(["off", "plunger", "thickness"]), z.boolean()]).optional(),
  firmware_version: z.string().optional(),
  engrave_resolution_dpi: z.number().optional(),
  engrave_direction: z.enum(["up", "down"]).optional(),
  rotary: z.enum(["none", "rim", "three_jaw"]).optional(),
  job_alignment: z.object({
    centering_point: z.string(),
    centering_offset: z.object({ x: z.number(), y: z.number() }).optional()
  }).optional(),
  svg_origin: z.enum(["zero", "center"]).optional(),
  processes: z.array(ProcessInputSchema),
});

// ---------------------------------------------------------------------------
// registerTools
// ---------------------------------------------------------------------------

function registerTools(server: McpServer, _deps: VendorToolDeps): void {
  // ── epilog_list_machines ─────────────────────────────────────────────────
  server.tool(
    "epilog_list_machines",
    "List all Epilog machines supported by the PrintAPI, with their generator, dual-source flag, and galvo flag. IMPORTANT: This pack generates settings JSON + SVG + runner command for you to run locally with your own copy of Epilog's PrintAPI runner — we never ship or execute Epilog's software.",
    {},
    async () => {
      const rows = EPILOG_MODELS.map((m) => ({
        id: m.id,
        name: m.name,
        generator: m.generator,
        dualSource: m.dualSource,
        galvo: m.galvo,
      }));
      return {
        content: [{ type: "text", text: JSON.stringify(rows, null, 2) }]
      };
    }
  );

  // ── epilog_explain_generator ─────────────────────────────────────────────
  server.tool(
    "epilog_explain_generator",
    "Given an Epilog machine id, explain which generator it uses and what that means for the settings JSON shape. Helpful for understanding why the schema differs between machines.",
    { machine: z.string().describe("Epilog machine id, e.g. 'edge12' or 'fusion32'") },
    async ({ machine }) => {
      const model = getModel(machine);
      if (!model) {
        return {
          content: [{
            type: "text",
            text: `Unknown machine "${machine}". Valid ids: ${allMachineIds().join(", ")}.`
          }],
          isError: true,
        };
      }

      const explanations: Record<string, string> = {
        Processes: `Generator: Processes (current generation).
- firmware_version is REQUIRED at the top level.
- autofocus is an enum string: "off" | "plunger" | "thickness".
- resolution and engrave_direction are per-process (inside each engrave_process object).
- All three process types are available: engrave_process, vector_process, hatch_process.`,

        G2: `Generator: G2.
- engrave_process is NOT available — use vector_process or hatch_process.
- autofocus is a boolean (true/false).
- No firmware_version required.`,

        Fusion: `Generator: Fusion (original series).
- engrave_resolution (DPI) and engrave_direction are TOP-LEVEL (global for all processes).
- Three additional top-level booleans are REQUIRED: vector_grid, vector_speed_half, vector_power_comp.
- autofocus is a boolean (true/false).
- No firmware_version required.`,

        Legacy: `Generator: Legacy.
- engrave_resolution (DPI) and engrave_direction are TOP-LEVEL (global for all processes).
- autofocus is a boolean (true/false).
- autofocus is NOT available on FiberMark (fibermark24, fibermark24_s2) and Zing (zing16, zing24) machines.
- No firmware_version required.`,
      };

      const generatorDesc = explanations[model.generator] ?? `Generator: ${model.generator} (no additional notes).`;
      const text = `Machine: ${model.name} (${model.id})
${generatorDesc}
Dual source (CO2+fiber): ${model.dualSource}
Galvo: ${model.galvo}`;

      return { content: [{ type: "text", text }] };
    }
  );

  // ── epilog_build_settings ────────────────────────────────────────────────
  server.tool(
    "epilog_build_settings",
    "Build a valid Epilog PrintAPI settings JSON for a given machine. Automatically selects the correct generator schema shape (Processes/G2/Fusion/Legacy), enforces all constraints, and returns the CLI command to run with your own copy of Epilog's runner. IMPORTANT: This pack generates the settings JSON and SVG that you feed to Epilog's own PrintAPI runner. We never ship, embed, or execute Epilog's runner binary — download it yourself from https://github.com/EpilogLaserCorp/epilog-print-api-release.",
    BuildSettingsSchema.shape,
    async (input) => {
      try {
        const opts = input as BuildSettingsOptions;
        const result = buildEpilogSettings(opts);
        return {
          content: [{
            type: "text",
            text: JSON.stringify({
              generator: result.generator,
              machine: { id: result.model.id, name: result.model.name },
              warnings: result.warnings,
              settings: result.settings,
              runnerCommand: result.runnerCommand,
              wasiCommand: result.wasiCommand,
            }, null, 2)
          }]
        };
      } catch (err) {
        return {
          content: [{ type: "text", text: `Error: ${(err as Error).message}` }],
          isError: true,
        };
      }
    }
  );

  // ── epilog_validate_settings ─────────────────────────────────────────────
  server.tool(
    "epilog_validate_settings",
    "Validate an Epilog PrintAPI settings object against the spec. Returns a list of errors and warnings. Does not execute any Epilog software.",
    {
      settings: z.record(z.unknown()).describe("The settings JSON object to validate"),
      machine: z.string().describe("Machine id (e.g. 'edge12') or generator name ('Processes', 'Fusion', 'Legacy', 'G2')")
    },
    async ({ settings, machine }) => {
      const result = validateEpilogSettings(settings, machine);
      return {
        content: [{
          type: "text",
          text: JSON.stringify(result, null, 2)
        }]
      };
    }
  );

  // ── epilog_design_to_svg ─────────────────────────────────────────────────
  server.tool(
    "epilog_design_to_svg",
    "Convert a neutral Design IR to an Epilog-compatible colour-layered SVG. Each operation type is rendered in a canonical colour: cut → stroke #FF0000 (red), score → stroke #0000FF (blue), engrave → fill #000000 (black). These colours can then be targeted with Epilog's color_filter in the settings JSON.",
    {
      design: z.object({
        widthMm: z.number(),
        heightMm: z.number(),
        units: z.literal("mm"),
        shapes: z.array(z.record(z.unknown())),
        meta: z.record(z.unknown()).optional(),
      }).describe("Neutral Design IR"),
      colorByOp: z.boolean().optional().describe("Use distinct colours per operation type (default true)")
    },
    async ({ design, colorByOp }) => {
      try {
        // We use a type cast because the Zod schema matches the Design shape structurally
        const result = designToEpilogSvg(design as unknown as Design, { colorByOp });
        return {
          content: [{
            type: "text",
            text: JSON.stringify({
              colorMap: result.colorMap,
              svgLength: result.svg.length,
              svg: result.svg,
            }, null, 2)
          }]
        };
      } catch (err) {
        return {
          content: [{ type: "text", text: `Error: ${(err as Error).message}` }],
          isError: true,
        };
      }
    }
  );

  // ── epilog_job_from_design ───────────────────────────────────────────────
  server.tool(
    "epilog_job_from_design",
    "One-shot: given a Design IR and machine, generate both the colour-layered SVG and the validated settings JSON, with auto-created color_filter processes for each operation type found in the design. Returns settings JSON, SVG, colorMap, runner command, and all warnings. IMPORTANT: We generate the input files; you run Epilog's own runner locally — download from https://github.com/EpilogLaserCorp/epilog-print-api-release.",
    {
      design: z.object({
        widthMm: z.number(),
        heightMm: z.number(),
        units: z.literal("mm"),
        shapes: z.array(z.record(z.unknown())),
        meta: z.record(z.unknown()).optional(),
      }),
      machine: z.string().describe("Epilog machine id, e.g. 'edge12'"),
      job_name: z.string().describe("Job name"),
      copies: z.number().optional(),
      autofocus: z.union([z.enum(["off", "plunger", "thickness"]), z.boolean()]).optional(),
      firmware_version: z.string().optional(),
      engrave_resolution_dpi: z.number().optional(),
      engrave_direction: z.enum(["up", "down"]).optional(),
      cut_speed_pct: z.number().optional().describe("Cut process speed percent"),
      cut_power_pct: z.number().optional().describe("Cut process power percent"),
      score_speed_pct: z.number().optional().describe("Score process speed percent"),
      score_power_pct: z.number().optional().describe("Score process power percent"),
      engrave_speed_pct: z.number().optional().describe("Engrave process speed percent"),
      engrave_power_pct: z.number().optional().describe("Engrave process power percent"),
    },
    async (input) => {
      try {
        const { design, machine, job_name } = input;
        const typedDesign = design as unknown as Design;

        // Generate the colour-layered SVG first
        const svgResult = designToEpilogSvg(typedDesign, { colorByOp: true });

        // Determine which operation types are present in the design
        type OpType = "cut" | "score" | "engrave";
        const opTypes = new Set<OpType>();
        for (const shape of typedDesign.shapes) {
          const s = shape as { op?: { type?: string } };
          const opType = s.op?.type;
          if (opType === "cut" || opType === "score" || opType === "engrave") {
            opTypes.add(opType);
          }
        }

        // Build auto-processes for each op type found, in execution order:
        // engrave first (so material is intact), then score, then cut
        const processes: EpilogProcessInput[] = [];

        if (opTypes.has("engrave")) {
          processes.push({
            kind: "engrave",
            name: "Engrave (black fill)",
            filter: { by: "color", colors: [EPILOG_COLORS.engrave] },
            speed_pct: input.engrave_speed_pct ?? 70,
            power_pct: input.engrave_power_pct ?? 60,
            resolution_dpi: input.engrave_resolution_dpi ?? 300,
          });
        }

        if (opTypes.has("score")) {
          processes.push({
            kind: "vector",
            name: "Score (blue stroke)",
            filter: { by: "color", colors: [EPILOG_COLORS.score] },
            speed_pct: input.score_speed_pct ?? 40,
            power_pct: input.score_power_pct ?? 30,
          });
        }

        if (opTypes.has("cut")) {
          processes.push({
            kind: "vector",
            name: "Cut (red stroke)",
            filter: { by: "color", colors: [EPILOG_COLORS.cut] },
            speed_pct: input.cut_speed_pct ?? 20,
            power_pct: input.cut_power_pct ?? 80,
          });
        }

        // If design has no shapes with recognizable ops, fall back to a single all_filter vector process
        if (processes.length === 0) {
          processes.push({
            kind: "vector",
            name: "All shapes",
            filter: { by: "all" },
            speed_pct: 30,
            power_pct: 70,
          });
        }

        const settingsResult = buildEpilogSettings({
          machine,
          job_name,
          copies: input.copies,
          autofocus: input.autofocus,
          firmware_version: input.firmware_version,
          engrave_resolution_dpi: input.engrave_resolution_dpi,
          engrave_direction: input.engrave_direction,
          processes,
        });

        return {
          content: [{
            type: "text",
            text: JSON.stringify({
              generator: settingsResult.generator,
              machine: { id: settingsResult.model.id, name: settingsResult.model.name },
              warnings: settingsResult.warnings,
              colorMap: svgResult.colorMap,
              settings: settingsResult.settings,
              svg: svgResult.svg,
              runnerCommand: settingsResult.runnerCommand,
              wasiCommand: settingsResult.wasiCommand,
            }, null, 2)
          }]
        };
      } catch (err) {
        return {
          content: [{ type: "text", text: `Error: ${(err as Error).message}` }],
          isError: true,
        };
      }
    }
  );
}

// ---------------------------------------------------------------------------
// Pack declaration
// ---------------------------------------------------------------------------

export const epilogPack: VendorPack = {
  id: "epilog",
  name: "Epilog Laser",
  description:
    "Epilog Laser support via the official PrintAPI. Generates validated settings JSON + colour-layered SVG + runner command. You run Epilog's own runner locally — we never ship their software.",

  capabilities: {
    tier: "official-api",
    writes: [".json", ".svg"],
    reads: [],
    jobDelivery: "local-agent",
    sanctioned: true,
    summary:
      "Epilog publishes an official PrintAPI. This pack generates validated settings JSON + a colour-layered SVG + the exact runner command. The user runs Epilog's own runner locally (downloaded from Epilog's GitHub). We never redistribute Epilog software.",
    docs: [
      "https://github.com/EpilogLaserCorp/epilog-print-api-release",
      "https://www.epiloglaser.com/laser-machines/laser-features/print-api/",
    ],
  },

  disclaimer:
    "Unofficial community project. Not affiliated with or endorsed by Epilog Laser. " +
    "Epilog's PrintAPI is their official, sanctioned interface — we use it correctly and with permission. " +
    "However the PrintAPI runner itself is proprietary-licensed by Epilog and is NOT redistributed here. " +
    "Download it yourself from https://github.com/EpilogLaserCorp/epilog-print-api-release. " +
    "This pack only produces its own input files (settings JSON, SVG) and CLI invocations.",

  machines: machinesData as Machine[],
  materials: materialsData as MaterialSetting[],
  guides: guidesData as Guide[],
  troubleshooting: troubleshootingData as TroubleshootingItem[],

  registerTools,

  resources: [
    {
      uri: "laser://epilog/printapi-reference",
      name: "Epilog PrintAPI Settings Reference",
      title: "PrintAPI Settings Reference",
      description:
        "Condensed reference for all Epilog PrintAPI settings keys, units, enums, and per-generator differences.",
      mimeType: "text/markdown",
      text: PRINTAPI_REFERENCE,
    },
    {
      uri: "laser://epilog/machine-generators",
      name: "Epilog Machine → Generator Table",
      title: "Machine to Generator Mapping",
      description:
        "Full table of all 26 Epilog machine ids and which PrintAPI generator each uses.",
      mimeType: "text/markdown",
      text: MACHINE_GENERATORS_TABLE,
    },
  ],
};
