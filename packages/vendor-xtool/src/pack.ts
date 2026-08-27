/**
 * xTool vendor pack.
 *
 * xTool publishes no developer API or SDK — "Developer mode" in XCS only
 * updates firmware and installs drivers. Everything here therefore rests on the
 * community-reverse-engineered `.xcs` project format, which XCS and Studio open
 * directly. There is no machine-control path for modern S1/F1/P-series
 * hardware, and we do not pretend otherwise.
 */
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  asError,
  asText,
  LIMITS,
  OUTPUT_SAFETY_FOOTER,
  prohibitedMaterial,
  type Guide,
  type MaterialSetting,
  type TroubleshootingItem,
  type VendorPack
} from "@laser-mcp/kernel";
import {
  designToSvg,
  generateBox,
  generateTestGrid,
  svgToDesign,
  type Design,
  type OpType
} from "@laser-mcp/kernel/design";
import { xtoolMachines } from "./machines.js";
import { buildXcs, validateXcs, XCS_FORMAT_NOTE } from "./xcs/index.js";
import materialsData from "./data/materials.json";
import guidesData from "./data/guides.json";
import troubleshootingData from "./data/troubleshooting.json";

const XCS_FORMAT_REFERENCE = `# The xTool \`.xcs\` project format

\`.xcs\` is a JSON document that xTool Creative Space (XCS) and xTool Studio open
directly. It is **not** publicly documented — everything below is community
reverse-engineering, so always open a generated file and check the canvas before
running a job.

${XCS_FORMAT_NOTE}

## Top-level shape
- \`canvasId\` — UUID for the canvas
- \`version\` — writer version string (e.g. \`1.7.24\`)
- \`extId\` / \`extName\` — the target device model code and display name. Getting
  this wrong means Studio opens the file against the wrong machine. Verified
  codes: D1 = \`D1\`, F1 = \`F1\`, F1 Ultra = \`F1Ultra\`, F2 Ultra = \`GS004-CLASS-4\`,
  F2 Ultra UV = \`GS009-CLASS-4\`. Anything else we derive and flag with a warning.
- \`canvas\` — array of canvases, each holding \`displays\` (geometry) and
  \`_processing\` (per-shape laser parameters)

## The two halves must agree
Each shape appears twice: once in \`displays\` (its geometry) and once in
\`_processing\` (its power/speed/passes). **The ids must match exactly** or XCS
silently drops the operation and the shape engraves with defaults.

## Parameters
- \`power\` — percent, 0-100
- \`speed\` — mm/s
- \`repeat\` — pass count
- \`density\` — engrave DPI
- \`pulseWidth\` — MOPA/fiber only, and only certain discrete nanosecond values
  are legal; an out-of-range value makes the file unopenable.

## Gotchas
- \`CIRCLE\` shapes carry a scale invariant; breaking it distorts the circle.
- \`Map\` markers must be present on processing entries or parameters are ignored.
- Light source is \`blue\` for diode and \`red\` for infrared/fiber modules.
`;

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

/** Guard every design-producing tool against prohibited materials. */
function materialGate(material?: string): string | null {
  if (!material) return null;
  const banned = prohibitedMaterial(material);
  if (!banned) return null;
  return (
    `Refusing to generate a job for ${material}: ${banned.reason}. This material must never be ` +
    `lasered on any xTool machine.${banned.alt ? ` ${banned.alt}` : ""}`
  );
}

function renderXcs(
  design: Design,
  machine: string | undefined,
  summary: string,
  format: "xcs" | "svg" | "both",
  extra?: Record<string, unknown>
): Record<string, unknown> {
  const out: Record<string, unknown> = { summary, ...extra };
  if (format === "xcs" || format === "both") {
    const built = buildXcs(design, machine != null ? { machine } : {});
    out.xcs = built.json;
    out.ext_id = built.extId;
    out.ext_name = built.extName;
    if (built.warnings.length) out.warnings = built.warnings;
    out.usage = "Save the `xcs` value to a file with a .xcs extension and open it in xTool Studio or XCS.";
  }
  if (format === "svg" || format === "both") {
    out.svg = designToSvg(design);
  }
  out.safety = OUTPUT_SAFETY_FOOTER;
  return out;
}

const opFrom = (
  operation: OpType | undefined,
  power?: number,
  speed?: number,
  passes?: number,
  dpi?: number
) => {
  const type = operation ?? "cut";
  return {
    type,
    power_pct: clamp(power ?? (type === "engrave" ? 40 : 100), 0, 100),
    speed_mm_s: Math.max(0.1, speed ?? (type === "engrave" ? 200 : 10)),
    passes: Math.max(1, Math.round(passes ?? 1)),
    ...(dpi != null ? { dpi: Math.max(1, Math.round(dpi)) } : {})
  };
};

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

// ---------------------------------------------------------------------------
// Tools
// ---------------------------------------------------------------------------

function registerTools(server: McpServer): void {
  server.registerTool(
    "xtool_create_xcs",
    {
      title: "Create an xTool .xcs project",
      description:
        "Build an xTool .xcs project file from SVG artwork, applying one laser operation to every shape. " +
        "Opens directly in xTool Studio / XCS. The .xcs format is reverse-engineered — always check the " +
        "canvas in Studio before running.",
      inputSchema: {
        svg: z.string().describe("The SVG document as a string."),
        machine: z.string().optional().describe("xTool machine id or name, e.g. 'P2', 'D1 Pro'."),
        material: z.string().optional().describe("Material name — checked against the prohibited list."),
        operation: z.enum(["cut", "engrave", "score"]).optional(),
        power_pct: z.number().min(0).max(100).optional(),
        speed_mm_s: z.number().positive().optional(),
        passes: z.number().int().positive().optional(),
        dpi: z.number().int().positive().optional(),
        materialThicknessMm: z.number().positive().optional(),
        format: z.enum(["xcs", "svg", "both"]).optional()
      }
    },
    async (args) => {
      const gate = materialGate(args.material);
      if (gate) return asError(gate);
      if (args.svg.length > LIMITS.svgBytes) {
        return asError(`SVG is ${args.svg.length} bytes; the limit is ${LIMITS.svgBytes}.`);
      }
      try {
        const op = opFrom(args.operation, args.power_pct, args.speed_mm_s, args.passes, args.dpi);
        const design = svgToDesign(args.svg, { defaultOp: op });
        if (design.shapes.length === 0) return asError("No shapes found in the SVG.");
        if (design.shapes.length > LIMITS.svgShapes) {
          return asError(
            `SVG has ${design.shapes.length} shapes; the limit is ${LIMITS.svgShapes}.`
          );
        }
        const built = buildXcs(design, {
          ...(args.machine != null ? { machine: args.machine } : {}),
          ...(args.materialThicknessMm != null
            ? { materialThicknessMm: args.materialThicknessMm }
            : {})
        });
        return asText({
          summary: `Converted ${design.shapes.length} shape(s) to .xcs for ${built.extName} (${built.extId}).`,
          ext_id: built.extId,
          ext_name: built.extName,
          warnings: built.warnings,
          xcs: built.json,
          ...(args.format === "svg" || args.format === "both" ? { svg: designToSvg(design) } : {}),
          usage: "Save the `xcs` value as a .xcs file and open it in xTool Studio / XCS.",
          safety: OUTPUT_SAFETY_FOOTER
        });
      } catch (e) {
        return asError(`Could not convert SVG: ${(e as Error).message}`);
      }
    }
  );

  server.registerTool(
    "xtool_test_grid",
    {
      title: "Generate an xTool material test grid",
      description:
        "Generate a .xcs parameter test grid varying two parameters (typically power vs speed). Burn it on " +
        "scrap and read the best cell to dial in a material with no published settings.",
      inputSchema: {
        machine: z.string().optional(),
        material: z.string().optional(),
        operation: z.enum(["cut", "engrave", "score"]).optional(),
        xParam: z.enum(["power", "speed"]),
        xValues: z.array(z.number()).min(1),
        yParam: z.enum(["power", "speed"]),
        yValues: z.array(z.number()).min(1),
        cellSizeMm: z.number().positive().optional(),
        gapMm: z.number().min(0).optional(),
        passes: z.number().int().positive().optional(),
        dpi: z.number().int().positive().optional(),
        fixedPowerPct: z.number().optional(),
        fixedSpeedMmS: z.number().optional(),
        format: z.enum(["xcs", "svg", "both"]).optional()
      }
    },
    async (args) => {
      const gate = materialGate(args.material);
      if (gate) return asError(gate);
      const cells = args.xValues.length * args.yValues.length;
      if (cells > LIMITS.testGridCells) {
        return asError(`Grid would be ${cells} cells; the limit is ${LIMITS.testGridCells}.`);
      }
      try {
        const { design, legend, summary } = generateTestGrid(args);
        return asText(
          renderXcs(design, args.machine, summary, args.format ?? "xcs", { legend })
        );
      } catch (e) {
        return asError(`Could not generate test grid: ${(e as Error).message}`);
      }
    }
  );

  server.registerTool(
    "xtool_create_box",
    {
      title: "Generate an xTool finger-joint box",
      description:
        "Generate the flat cut panels for a finger-joint box/tray as a .xcs. Outer dimensions in mm. " +
        "Cut a test corner first — fit depends on real kerf and material.",
      inputSchema: {
        width: z.number().positive(),
        depth: z.number().positive(),
        height: z.number().positive(),
        thickness: z.number().positive().describe("Material thickness in mm."),
        finger: z.number().positive().optional(),
        kerf: z.number().min(0).optional(),
        openTop: z.boolean().optional(),
        machine: z.string().optional(),
        material: z.string().optional(),
        power_pct: z.number().min(0).max(100).optional(),
        speed_mm_s: z.number().positive().optional(),
        passes: z.number().int().positive().optional(),
        format: z.enum(["xcs", "svg", "both"]).optional()
      }
    },
    async (args) => {
      const gate = materialGate(args.material);
      if (gate) return asError(gate);
      for (const [k, v] of Object.entries({
        width: args.width,
        depth: args.depth,
        height: args.height
      })) {
        if (v > LIMITS.boxDimensionMm) {
          return asError(`${k} of ${v}mm exceeds the ${LIMITS.boxDimensionMm}mm limit.`);
        }
      }
      try {
        const op = opFrom("cut", args.power_pct, args.speed_mm_s, args.passes);
        const { design, summary } = generateBox({ ...args, op });
        return asText(renderXcs(design, args.machine, summary, args.format ?? "xcs"));
      } catch (e) {
        return asError(`Could not generate box: ${(e as Error).message}`);
      }
    }
  );

  server.registerTool(
    "xtool_validate_xcs",
    {
      title: "Validate an xTool .xcs file",
      description:
        "Check a .xcs document for the structural problems that make XCS misbehave: missing Map markers, " +
        "display/processing id mismatch, broken CIRCLE scale invariant, illegal MOPA pulse widths.",
      inputSchema: { xcs: z.string().describe("The .xcs file contents (JSON).") }
    },
    async ({ xcs }) => {
      try {
        return asText(validateXcs(xcs));
      } catch (e) {
        return asError(`Could not validate: ${(e as Error).message}`);
      }
    }
  );
}

// ---------------------------------------------------------------------------
// Pack
// ---------------------------------------------------------------------------

export const xtoolPack: VendorPack = {
  id: "xtool",
  name: "xTool",
  description:
    "Diode, CO2, fiber and hybrid desktop machines (D1, S1, M1, F1/F2, P-series) driven by xTool " +
    "Creative Space (XCS) or xTool Studio. No official API exists, so automation is via the " +
    "community-reverse-engineered .xcs project format.",
  capabilities: {
    tier: "documented",
    writes: [".xcs", ".svg"],
    reads: [".xcs", ".svg"],
    jobDelivery: "open-in-software",
    sanctioned: false,
    summary:
      "We generate .xcs project files that open directly in XCS/Studio. There is no published xTool " +
      "API, so we cannot start, stop, or monitor a job — the user presses Start in xTool's own software.",
    docs: ["https://support.xtool.com/learning-center"]
  },
  machines: xtoolMachines,
  materials: materialsData as unknown as MaterialSetting[],
  guides: guidesData as unknown as Guide[],
  troubleshooting: troubleshootingData as unknown as TroubleshootingItem[],
  registerTools,
  resources: [
    {
      uri: "laser://xtool/xcs-format",
      name: "xcs-format",
      title: "xTool .xcs format reference",
      description:
        "Community reverse-engineering of the .xcs project format, including the display/processing id rule.",
      mimeType: "text/markdown",
      text: XCS_FORMAT_REFERENCE
    }
  ],
  disclaimer:
    "Unofficial community project. Not affiliated with, endorsed by, or supported by Makeblock/xTool. " +
    "The .xcs format is not publicly documented and is implemented from community reverse-engineering, " +
    "so a generated file may not match every Studio/XCS version — always open it and verify the canvas " +
    "and parameters before running a job."
};
