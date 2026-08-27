/**
 * LightBurn vendor pack.
 *
 * LightBurn is cross-brand laser control software (not a machine brand).
 * It supports Ruida, GRBL, Trocen, Galvo/JCZ, and more.
 *
 * Disclaimer: This is an unofficial community implementation. Not affiliated
 * with or endorsed by LightBurn Software LLC. The .lbrn2 format is not
 * officially documented and is implemented from community reverse-engineering.
 * Always verify generated files in LightBurn's preview pane before running.
 */

import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { prohibitedMaterial } from "@laser-mcp/kernel";
import type { VendorPack, VendorToolDeps, Machine, MaterialSetting, Guide, TroubleshootingItem } from "@laser-mcp/kernel";
import { svgToDesign, generateTestGrid } from "@laser-mcp/kernel/design";
import type { Design } from "@laser-mcp/kernel/design";

import { buildLbrn2 } from "./lbrn2/writer.js";
import { parseLbrn2 } from "./lbrn2/parse.js";
import { planUdpRun } from "./udp.js";

import machinesRaw from "./data/machines.json";
import materialsRaw from "./data/materials.json";
import guidesRaw from "./data/guides.json";
import troubleshootingRaw from "./data/troubleshooting.json";

const machines = machinesRaw as unknown as Machine[];
const materials = materialsRaw as unknown as MaterialSetting[];
const guides = guidesRaw as unknown as Guide[];
const troubleshooting = troubleshootingRaw as unknown as TroubleshootingItem[];

/**
 * Refuse to generate a job for a material that must never be lasered.
 * Material chemistry is machine-independent, so this uses the kernel's list —
 * a hard refusal on xTool is a hard refusal here too.
 */
function materialGate(material?: string): string | null {
  if (!material) return null;
  const banned = prohibitedMaterial(material);
  if (!banned) return null;
  return (
    `Refusing to generate a LightBurn job for ${material}: ${banned.reason}. ` +
    `This material must never be lasered on any machine.` +
    (banned.alt ? ` ${banned.alt}` : "")
  );
}

/** Build the Design IR operation applied to imported SVG shapes. */
function opFor(args: {
  operation?: "cut" | "score" | "engrave";
  power_pct?: number;
  speed_mm_s?: number;
  passes?: number;
  dpi?: number;
}) {
  const type = args.operation ?? "cut";
  return {
    type,
    power_pct: Math.min(100, Math.max(0, args.power_pct ?? (type === "engrave" ? 40 : 100))),
    speed_mm_s: Math.max(0.1, args.speed_mm_s ?? (type === "engrave" ? 200 : 10)),
    passes: Math.max(1, Math.round(args.passes ?? 1)),
    ...(args.dpi != null ? { dpi: Math.max(1, Math.round(args.dpi)) } : {})
  };
}

// ---------------------------------------------------------------------------
// Input limits (mirrors xtool pack conventions)
// ---------------------------------------------------------------------------

const MAX_SVG_BYTES = 500 * 1024; // 500 KB
const MAX_SHAPES = 5000;
const MAX_GRID_CELLS = 400;

// ---------------------------------------------------------------------------
// Zod schemas for tool inputs
// ---------------------------------------------------------------------------

const OpParamsSchema = z.object({
  type: z.enum(["cut", "score", "engrave"]),
  power_pct: z.number().min(0).max(100),
  speed_mm_s: z.number().positive(),
  passes: z.number().int().min(1),
  dpi: z.number().positive().optional(),
});

const ShapeBaseSchema = z.object({
  id: z.string(),
  op: OpParamsSchema,
});

const RectShapeSchema = ShapeBaseSchema.extend({
  kind: z.literal("rect"),
  x: z.number(),
  y: z.number(),
  width: z.number().positive(),
  height: z.number().positive(),
  rx: z.number().optional(),
});

const EllipseShapeSchema = ShapeBaseSchema.extend({
  kind: z.literal("ellipse"),
  cx: z.number(),
  cy: z.number(),
  rx: z.number().positive(),
  ry: z.number().positive(),
});

const LineShapeSchema = ShapeBaseSchema.extend({
  kind: z.literal("line"),
  x1: z.number(), y1: z.number(),
  x2: z.number(), y2: z.number(),
});

const PolylineShapeSchema = ShapeBaseSchema.extend({
  kind: z.literal("polyline"),
  points: z.array(z.tuple([z.number(), z.number()])),
});

const PolygonShapeSchema = ShapeBaseSchema.extend({
  kind: z.literal("polygon"),
  points: z.array(z.tuple([z.number(), z.number()])),
});

const PathShapeSchema = ShapeBaseSchema.extend({
  kind: z.literal("path"),
  d: z.string(),
});

const TextShapeSchema = ShapeBaseSchema.extend({
  kind: z.literal("text"),
  x: z.number(), y: z.number(),
  text: z.string(),
  fontSize: z.number().positive(),
});

const ShapeSchema = z.discriminatedUnion("kind", [
  RectShapeSchema,
  EllipseShapeSchema,
  LineShapeSchema,
  PolylineShapeSchema,
  PolygonShapeSchema,
  PathShapeSchema,
  TextShapeSchema,
]);

const DesignSchema = z.object({
  widthMm: z.number().positive(),
  heightMm: z.number().positive(),
  units: z.literal("mm"),
  shapes: z.array(ShapeSchema).max(MAX_SHAPES),
  meta: z.object({
    title: z.string().optional(),
    machine: z.string().optional(),
    material: z.string().optional(),
    notes: z.string().optional(),
    generator: z.string().optional(),
  }).optional(),
});

// ---------------------------------------------------------------------------
// Helper: safe tool handler wrapper
// ---------------------------------------------------------------------------

type ToolResult = { content: Array<{ type: "text"; text: string }>; isError?: boolean };

function ok(data: unknown): ToolResult {
  return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
}

function err(message: string): ToolResult {
  return {
    content: [{ type: "text", text: JSON.stringify({ error: message }, null, 2) }],
    isError: true,
  };
}

// ---------------------------------------------------------------------------
// Lbrn2 format reference resource body
// ---------------------------------------------------------------------------

const LBRN2_FORMAT_REFERENCE = `# .lbrn2 Format Reference (Community Reverse-Engineered)

LightBurn project files use the \`.lbrn2\` XML format. This is NOT officially
documented by LightBurn Software LLC.

## Root Element

\`\`\`xml
<LightBurnProject AppVersion="1.7.03" FormatVersion="1"
  MaterialHeight="0" MirrorX="False" MirrorY="False">
\`\`\`

MirrorX/MirrorY are always False for top-left origin.

## CutSetting

One per layer. type: Cut | Scan | Offset | ScanImage | Tool.
Properties are child elements, NOT attributes:

\`\`\`xml
<CutSetting type="Cut">
  <index Value="0"/>
  <name Value="My Layer"/>
  <priority Value="0"/>
  <speed Value="25"/>        <!-- mm/sec ALWAYS (not mm/min) -->
  <maxPower Value="80"/>     <!-- 0-100 % -->
  <minPower Value="80"/>
  <numPasses Value="1"/>
  <!-- Scan only: -->
  <interval Value="0.1"/>    <!-- mm; = 25.4/DPI -->
  <bidir Value="1"/>
  <!-- runBlower QUIRK: absent = ON; only emit to turn OFF: -->
  <runBlower Value="0"/>
</CutSetting>
\`\`\`

## XForm

Affine matrix: \`a b c d e f\` = [[a c e],[b d f],[0 0 1]].
Identity: \`1 0 0 1 0 0\`. Translation: \`1 0 0 1 tx ty\`.

**CRITICAL for Rect/Ellipse:** XForm translation = CENTER of shape, not top-left.
A 100×50 rect with top-left at (0,0) needs XForm \`1 0 0 1 50 25\`.

## Shape Types

### Rect
\`\`\`xml
<Shape Type="Rect" CutIndex="0" W="100" H="50" Cr="0">
  <XForm>1 0 0 1 50 25</XForm>
</Shape>
\`\`\`

### Ellipse
\`\`\`xml
<Shape Type="Ellipse" CutIndex="0" Rx="25" Ry="25">
  <XForm>1 0 0 1 cx cy</XForm>
</Shape>
\`\`\`

### Path
\`\`\`xml
<Shape Type="Path" CutIndex="0" VertID="4" PrimID="4">
  <XForm>1 0 0 1 0 0</XForm>
  <VertList>V0 0c0x0c1x0V50 0c0x0c1x0V50 100c0x0c1x0V0 100c0x0c1x0</VertList>
  <PrimList>L0 1L1 2L2 3L3 0</PrimList>
</Shape>
\`\`\`

### Text
\`\`\`xml
<Shape Type="Text" CutIndex="0" Font="Arial" Str="Hello"
  H="10" Bold="0" Italic="0" HasBackupPath="0">
  <XForm>1 0 0 1 x y</XForm>
</Shape>
\`\`\`
HasBackupPath="0" is REQUIRED when not emitting font outlines.

## VertList Grammar

Vertices delimited by literal \`V\`. Per vertex:
\`V{x} {y}{ctrl}\`
- ONE space between x and y
- NO space between y and ctrl tokens
- Straight line: \`c0x{f}c1x{f}\` (y=0 omitted)
- Bezier: \`c0x{f}c0y{f}c1x{f}c1y{f}\` with optional trailing \`S\`
- c0 = entry/left handle; c1 = exit/right handle

Example (50×100 rect): \`V0 0c0x0c1x0V50 0c0x0c1x0V50 100c0x0c1x0V0 100c0x0c1x0\`

## PrimList Grammar

Concatenated tokens: \`{type}{start} {end}\`
- type: L (line) or B (bezier)
- start/end: 0-based VertList indices

Example (closed rect): \`L0 1L1 2L2 3L3 0\`

## GOTCHAS

1. Never put XML comments before \`<Thumbnail>\` — crashes LightBurn.
2. speed is mm/sec (UI shows mm/min).
3. runBlower absent = ON; only emit to turn OFF.
4. Scan layers require closed paths — open paths silently dropped.
5. Max 30 layers.
`;

// ---------------------------------------------------------------------------
// registerTools
// ---------------------------------------------------------------------------

function registerTools(server: McpServer, _deps: VendorToolDeps): void {
  // ── lightburn_create_lbrn ──────────────────────────────────────────────
  server.tool(
    "lightburn_create_lbrn",
    "Generate a LightBurn .lbrn2 project file from a Design IR object or SVG text.",
    {
      design: DesignSchema.optional().describe(
        "Design IR object. Provide either this or svgText, not both."
      ),
      svg: z.string().max(MAX_SVG_BYTES).optional().describe(
        "SVG source text. Alias of svgText."
      ),
      svgText: z.string().max(MAX_SVG_BYTES).optional().describe(
        "SVG source text to import. Provide either this or design, not both."
      ),
      operation: z.enum(["cut", "score", "engrave"]).optional()
        .describe("Operation applied to imported SVG shapes. Default cut."),
      power_pct: z.number().min(0).max(100).optional(),
      speed_mm_s: z.number().positive().optional().describe("Head speed in mm/s."),
      passes: z.number().int().min(1).optional(),
      dpi: z.number().int().positive().optional().describe("Engrave DPI (fill only)."),
      material: z.string().optional()
        .describe("Material name — checked against the prohibited list before generating."),
      materialHeight_mm: z.number().min(0).optional(),
      notes: z.string().optional(),
      appVersion: z.string().optional(),
      thumbnail: z.boolean().optional(),
    },
    (args) => {
      try {
        let design: Design;

        const gate = materialGate(args.material);
        if (gate) return err(gate);

        const svgIn = args.svg ?? args.svgText;
        if (args.svg !== undefined && args.svgText !== undefined && args.svg !== args.svgText) {
          return err("Provide svg or svgText, not both.");
        }
        if (svgIn !== undefined && args.design !== undefined) {
          return err("Provide either design or svg, not both.");
        }
        if (svgIn !== undefined) {
          if (svgIn.length > MAX_SVG_BYTES) {
            return err(`SVG is too large (${svgIn.length} bytes > ${MAX_SVG_BYTES} limit).`);
          }
          const imported = svgToDesign(svgIn, { defaultOp: opFor(args) });
          if (imported.shapes.length > MAX_SHAPES) {
            return err(`SVG produces ${imported.shapes.length} shapes, which exceeds the ${MAX_SHAPES}-shape limit.`);
          }
          design = imported;
        } else if (args.design !== undefined) {
          // Zod already validated via DesignSchema; cast through unknown
          design = args.design as unknown as Design;
        } else {
          return err("Provide either a `design` object or `svg` source text.");
        }

        const result = buildLbrn2({
          design,
          materialHeight_mm: args.materialHeight_mm,
          notes: args.notes,
          appVersion: args.appVersion,
          thumbnail: args.thumbnail,
        });
        return ok(result);
      } catch (e) {
        return err(e instanceof Error ? e.message : String(e));
      }
    }
  );

  // ── lightburn_svg_to_lbrn ──────────────────────────────────────────────
  server.tool(
    "lightburn_svg_to_lbrn",
    "Convert an SVG string to a LightBurn .lbrn2 file, with optional per-op defaults.",
    {
      svg: z.string().max(MAX_SVG_BYTES).optional().describe("SVG source text."),
      svgText: z.string().max(MAX_SVG_BYTES).optional().describe("SVG source text. Alias of svg."),
      defaultPower_pct: z.number().min(0).max(100).optional().describe(
        "Default power % for shapes without embedded laser params."
      ),
      defaultSpeed_mm_s: z.number().positive().optional().describe(
        "Default speed mm/s."
      ),
      defaultPasses: z.number().int().min(1).optional(),
      defaultDpi: z.number().int().positive().optional(),
      operation: z.enum(["cut", "score", "engrave"]).optional(),
      material: z.string().optional()
        .describe("Material name — checked against the prohibited list before generating."),
      materialHeight_mm: z.number().min(0).optional(),
      notes: z.string().optional(),
    },
    (args) => {
      try {
        const gate2 = materialGate(args.material);
        if (gate2) return err(gate2);

        const svgIn2 = args.svg ?? args.svgText;
        if (svgIn2 === undefined) {
          return err("Provide `svg` source text.");
        }
        if (svgIn2.length > MAX_SVG_BYTES) {
          return err(`SVG is too large (${svgIn2.length} bytes > ${MAX_SVG_BYTES} limit).`);
        }

        const imported = svgToDesign(svgIn2, {
          defaultOp: opFor({
            operation: args.operation,
            power_pct: args.defaultPower_pct,
            speed_mm_s: args.defaultSpeed_mm_s,
            passes: args.defaultPasses,
            dpi: args.defaultDpi
          })
        });

        if (imported.shapes.length > MAX_SHAPES) {
          return err(`SVG produces ${imported.shapes.length} shapes (limit ${MAX_SHAPES}).`);
        }

        // Apply defaults to shapes that have zero/unset parameters
        if (
          args.defaultPower_pct !== undefined ||
          args.defaultSpeed_mm_s !== undefined ||
          args.defaultPasses !== undefined
        ) {
          for (const shape of imported.shapes) {
            if (args.defaultPower_pct !== undefined && shape.op.power_pct === 0) {
              shape.op.power_pct = args.defaultPower_pct;
            }
            if (args.defaultSpeed_mm_s !== undefined && shape.op.speed_mm_s === 0) {
              shape.op.speed_mm_s = args.defaultSpeed_mm_s;
            }
            if (args.defaultPasses !== undefined && shape.op.passes === 0) {
              shape.op.passes = args.defaultPasses;
            }
          }
        }

        const result = buildLbrn2({
          design: imported,
          materialHeight_mm: args.materialHeight_mm,
          notes: args.notes,
        });
        return ok(result);
      } catch (e) {
        return err(e instanceof Error ? e.message : String(e));
      }
    }
  );

  // ── lightburn_test_grid ────────────────────────────────────────────────
  server.tool(
    "lightburn_test_grid",
    "Generate a LightBurn material test grid .lbrn2 file. Varies power and speed in a matrix.",
    {
      xParam: z.enum(["power", "speed"]).describe("Parameter varied across columns."),
      xValues: z.array(z.number()).min(1).max(20).describe("Values for xParam."),
      yParam: z.enum(["power", "speed"]).describe("Parameter varied across rows."),
      yValues: z.array(z.number()).min(1).max(20).describe("Values for yParam."),
      cellSizeMm: z.number().positive().optional().describe("Cell size in mm. Default 8."),
      operation: z.enum(["cut", "score", "engrave"]).optional(),
      passes: z.number().int().min(1).optional(),
      dpi: z.number().positive().optional(),
      fixedPowerPct: z.number().min(0).max(100).optional(),
      fixedSpeedMmS: z.number().positive().optional(),
      material: z.string().optional(),
    },
    (args) => {
      try {
        const cellCount = args.xValues.length * args.yValues.length;

        if (cellCount > MAX_GRID_CELLS) {
          return err(
            `Grid would have ${cellCount} cells (${args.xValues.length}×${args.yValues.length}), ` +
              `which exceeds the ${MAX_GRID_CELLS}-cell limit. Reduce the number of parameter values.`
          );
        }

        const gridGate = materialGate(args.material);
        if (gridGate) return err(gridGate);

        const gridResult = generateTestGrid({
          xParam: args.xParam,
          xValues: args.xValues,
          yParam: args.yParam,
          yValues: args.yValues,
          cellSizeMm: args.cellSizeMm,
          operation: args.operation,
          passes: args.passes,
          dpi: args.dpi,
          fixedPowerPct: args.fixedPowerPct,
          fixedSpeedMmS: args.fixedSpeedMmS,
          material: args.material,
        });

        const lbrnResult = buildLbrn2({ design: gridResult.design });

        return ok({
          xml: lbrnResult.xml,
          filename: lbrnResult.filename,
          layers: lbrnResult.layers,
          warnings: lbrnResult.warnings,
          legend: gridResult.legend,
          summary: gridResult.summary,
          cellCount: gridResult.legend.length,
        });
      } catch (e) {
        return err(e instanceof Error ? e.message : String(e));
      }
    }
  );

  // ── lightburn_inspect_lbrn ────────────────────────────────────────────
  server.tool(
    "lightburn_inspect_lbrn",
    "Parse a pasted .lbrn2 file and report its layers, settings, and shape count.",
    {
      xml: z.string().describe("Contents of the .lbrn2 file."),
    },
    (args) => {
      try {
        const result = parseLbrn2(args.xml);
        return ok(result);
      } catch (e) {
        return err(e instanceof Error ? e.message : String(e));
      }
    }
  );

  // ── lightburn_plan_udp_run ────────────────────────────────────────────
  server.tool(
    "lightburn_plan_udp_run",
    [
      "Plan a LightBurn UDP automation sequence and generate a local Python 3 script to execute it.",
      "IMPORTANT: If the 'start' option is true, the returned script will START A REAL LASER JOB.",
      "The script must be run locally on the same machine as LightBurn — it cannot be executed remotely.",
    ].join(" "),
    {
      filePath: z.string().describe(
        "Absolute path to the .lbrn2 file on the machine running LightBurn."
      ),
      deviceName: z.string().optional().describe(
        "LightBurn device name (from Edit > Device Settings). Required for multi-device setups."
      ),
      host: z.string().optional().describe(
        "IP or hostname of the machine running LightBurn. Default '127.0.0.1'."
      ),
      start: z.boolean().optional().describe(
        "Include START command to run the laser job. Default FALSE. The START command initiates a real laser operation."
      ),
      mode: z.enum(["load", "forceload", "import"]).optional().describe(
        "File load mode: 'load' (prompt if unsaved), 'forceload' (discard unsaved), 'import' (add to current project)."
      ),
    },
    (args) => {
      try {
        const plan = planUdpRun({
          filePath: args.filePath,
          deviceName: args.deviceName,
          host: args.host,
          start: args.start,
          mode: args.mode,
        });
        return ok(plan);
      } catch (e) {
        return err(e instanceof Error ? e.message : String(e));
      }
    }
  );
}

// ---------------------------------------------------------------------------
// VendorPack export
// ---------------------------------------------------------------------------

export const lightburnPack: VendorPack = {
  id: "lightburn",
  name: "LightBurn",
  description:
    "Cross-brand laser control software supporting Ruida CO2, GRBL diode, Trocen, and JCZ galvo machines. " +
    "Generates .lbrn2 project files and plans UDP automation sequences.",

  capabilities: {
    tier: "official-api",
    writes: [".lbrn2"],
    reads: [".lbrn2"],
    jobDelivery: "local-agent",
    sanctioned: true,
    summary:
      "We generate .lbrn2 project files and plan LightBurn UDP automation runs. " +
      "The UDP commands (LOADFILE, START, etc.) must be executed by a local script on the " +
      "same machine as LightBurn — the MCP server cannot open UDP sockets directly.",
    docs: ["https://docs.lightburnsoftware.com/latest/Guides/AutomationWithUDP/"],
  },

  machines,
  materials,
  guides,
  troubleshooting,

  disclaimer:
    "Unofficial community project. Not affiliated with or endorsed by LightBurn Software LLC. " +
    "The .lbrn2 format is not officially documented and is implemented from community " +
    "reverse-engineering. Always verify generated files in LightBurn's preview pane before " +
    "running a laser job. Test on scrap material first.",

  registerTools,

  resources: [
    {
      uri: "laser://lightburn/lbrn2-format",
      name: "lbrn2",
      title: "LightBurn .lbrn2 Format Reference",
      description:
        "Condensed community-reverse-engineered .lbrn2 format spec including VertList/PrimList grammar.",
      mimeType: "text/markdown",
      text: LBRN2_FORMAT_REFERENCE,
    },
  ],
};
