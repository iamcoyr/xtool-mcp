/**
 * Cross-vendor MCP tools.
 *
 * These aggregate across every registered pack. Anything brand-specific — file
 * writers, job submission — lives in that vendor's pack and is namespaced with
 * the vendor id (e.g. `xtool_create_xcs`, `lightburn_plan_udp_run`).
 */
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { Registry } from "../registry.js";
import type { SearchBackend } from "../types.js";
import { recommendSettings } from "../recommend.js";
import { searchTroubleshooting } from "../knowledge.js";
import { prohibitedMaterial, safetyNotesFor, OUTPUT_SAFETY_FOOTER } from "../safety.js";
import { designToSvg, generateBox, generateTestGrid, type OpType } from "../design/index.js";

export type ToolResult = {
  content: Array<{ type: "text"; text: string }>;
  isError?: boolean;
};

export const asText = (value: unknown): ToolResult => ({
  content: [
    { type: "text", text: typeof value === "string" ? value : JSON.stringify(value, null, 2) }
  ]
});

export const asError = (message: string): ToolResult => ({
  content: [{ type: "text", text: message }],
  isError: true
});

export interface KernelToolDeps {
  registry: Registry;
  search: SearchBackend;
}

/** Hard caps so a malformed request can't blow up the Worker. */
export const LIMITS = {
  testGridCells: 400,
  boxDimensionMm: 1500,
  svgBytes: 500_000,
  svgShapes: 5000
} as const;

export function registerKernelTools(server: McpServer, deps: KernelToolDeps): void {
  const { registry, search } = deps;

  // -------------------------------------------------------------------------
  // Vendors & capabilities
  // -------------------------------------------------------------------------

  server.registerTool(
    "list_vendors",
    {
      title: "List supported laser vendors",
      description:
        "List every supported laser brand / control software and what this server can actually do for it: " +
        "which project files it can write, how a job reaches the machine, and whether that automation path is " +
        "sanctioned by the vendor. Call this FIRST when you do not know which vendor the user has."
    },
    async () =>
      asText(
        registry.packs.map((p) => ({
          id: p.id,
          name: p.name,
          description: p.description,
          tier: p.capabilities.tier,
          writes: p.capabilities.writes,
          reads: p.capabilities.reads,
          job_delivery: p.capabilities.jobDelivery,
          vendor_sanctioned: p.capabilities.sanctioned,
          summary: p.capabilities.summary,
          machines: (p.machines ?? []).length,
          material_settings: (p.materials ?? []).length,
          docs: p.capabilities.docs ?? [],
          disclaimer: p.disclaimer
        }))
      )
  );

  // -------------------------------------------------------------------------
  // Machines
  // -------------------------------------------------------------------------

  server.registerTool(
    "list_machines",
    {
      title: "List laser machines",
      description:
        "List known laser machines across all vendors, with category, laser power options, work area and controller. " +
        "Optionally filter to one vendor.",
      inputSchema: {
        vendor: z.string().optional().describe("Vendor id, e.g. 'xtool', 'epilog', 'lightburn'."),
        category: z
          .enum(["diode", "co2", "fiber", "infrared", "uv", "hybrid"])
          .optional()
          .describe("Filter by laser type.")
      }
    },
    async ({ vendor, category }) => {
      let rows = registry.machines(vendor?.trim().toLowerCase());
      if (category) rows = rows.filter((m) => m.category === category);
      if (rows.length === 0) {
        return asError(
          `No machines matched${vendor ? ` vendor "${vendor}"` : ""}${
            category ? ` category "${category}"` : ""
          }. Known vendors: ${registry.vendorIds.join(", ")}.`
        );
      }
      return asText(
        rows.map((m) => ({
          id: `${m.vendor}:${m.id}`,
          vendor: m.vendor,
          name: m.name,
          category: m.category,
          laser_power_w: m.laser_power_w,
          work_area_mm: m.work_area_mm,
          controller: m.controller ?? null,
          software: m.supported_software
        }))
      );
    }
  );

  server.registerTool(
    "get_machine_specs",
    {
      title: "Get machine specs",
      description:
        "Get the full specification for one machine by id, `vendor:id`, or display name (e.g. 'P2', 'xtool:d1-pro', 'Fusion Pro 36').",
      inputSchema: {
        machine: z.string().describe("Machine id, `vendor:id`, or name."),
        vendor: z.string().optional().describe("Restrict the lookup to one vendor.")
      }
    },
    async ({ machine, vendor }) => {
      const m = registry.getMachine(machine, vendor?.trim().toLowerCase());
      if (!m) {
        return asError(
          `No machine matching "${machine}". Use list_machines to see options, or list_vendors for supported brands.`
        );
      }
      const pack = m.vendor ? registry.getPack(m.vendor) : undefined;
      return asText({
        ...m,
        vendor_capabilities: pack?.capabilities ?? null,
        vendor_disclaimer: pack?.disclaimer ?? null
      });
    }
  );

  // -------------------------------------------------------------------------
  // Settings & safety
  // -------------------------------------------------------------------------

  server.registerTool(
    "recommend_settings",
    {
      title: "Recommend laser settings",
      description:
        "Recommend power/speed/passes/DPI for a material on a specific machine. Results are STARTING POINTS, " +
        "not guarantees — every result carries provenance, a confidence level, and safety caveats. " +
        "Prohibited materials are refused outright. If the best data comes from a different manufacturer, " +
        "the result says so and tells you not to copy the numbers directly. When nothing matches, it tells " +
        "you to run a test grid. ALWAYS relay `prohibited`, `confidence` and `caveats` to the user.",
      inputSchema: {
        machine: z.string().describe("Machine id or name, e.g. 'D1 Pro', 'Fusion Pro 36'."),
        material: z.string().describe("Material, e.g. 'basswood plywood', 'cast acrylic', 'leather'."),
        thickness_mm: z.number().optional(),
        operation: z.enum(["cut", "engrave", "score"]).optional(),
        laser_power_w: z.number().optional().describe("Installed laser module wattage."),
        vendor: z.string().optional().describe("Restrict to one vendor's data.")
      }
    },
    async (args) =>
      asText(recommendSettings(registry, { ...args, vendor: args.vendor?.trim().toLowerCase() }))
  );

  server.registerTool(
    "check_material_safety",
    {
      title: "Check whether a material is safe to laser",
      description:
        "Check a material against the prohibited list BEFORE planning any job. Returns `prohibited: true` with " +
        "a reason for materials that must never be lasered on any machine (PVC/vinyl, ABS, polycarbonate, PTFE, " +
        "HDPE, fiberglass, carbon fibre, foam, galvanized or chrome-plated metal). Use this whenever a user " +
        "names a material you are not certain about.",
      inputSchema: { material: z.string().describe("Material name as the user described it.") }
    },
    async ({ material }) => {
      const banned = prohibitedMaterial(material);
      return asText({
        material,
        prohibited: banned != null,
        reason: banned?.reason ?? null,
        alternative: banned?.alt ?? null,
        safety: safetyNotesFor(material),
        verdict: banned
          ? `DO NOT laser ${material}: ${banned.reason}. This applies to every laser, from every ` +
            `manufacturer. Do not attempt to find settings or run a test grid.`
          : `No hard prohibition found for "${material}", but confirm the exact composition — ` +
            `look-alike materials (e.g. "leatherette" for leather) are often PVC. ${OUTPUT_SAFETY_FOOTER}`
      });
    }
  );

  // -------------------------------------------------------------------------
  // Knowledge
  // -------------------------------------------------------------------------

  server.registerTool(
    "search_knowledge",
    {
      title: "Search the laser knowledge base",
      description:
        "Semantic/keyword search across machine specs, software guides, troubleshooting, safety notes and " +
        "material settings for every supported vendor.",
      inputSchema: {
        query: z.string().describe("What you want to know."),
        limit: z.number().int().min(1).max(20).optional(),
        vendor: z.string().optional().describe("Restrict results to one vendor.")
      }
    },
    async ({ query, limit, vendor }) => {
      const want = limit ?? 5;
      const v = vendor?.trim().toLowerCase();
      // Over-fetch then filter, so a vendor filter still returns a full page.
      const hits = await search.search(query, v ? Math.max(want * 4, 20) : want);
      const filtered = v ? hits.filter((h) => h.vendor === v).slice(0, want) : hits.slice(0, want);
      if (filtered.length === 0) return asText(`No results for "${query}".`);
      return asText({ backend: search.kind, results: filtered });
    }
  );

  server.registerTool(
    "troubleshoot",
    {
      title: "Troubleshoot a laser problem",
      description:
        "Find likely causes and fixes for a symptom (e.g. 'not cutting through', 'engraving too light', " +
        "'machine won't connect', 'fill layer produced nothing').",
      inputSchema: {
        symptom: z.string().describe("Describe what is going wrong."),
        machine: z.string().optional().describe("Machine id or name, if relevant."),
        vendor: z.string().optional()
      }
    },
    async ({ symptom, machine, vendor }) => {
      const items = searchTroubleshooting(
        registry,
        `${symptom} ${machine ?? ""}`.trim(),
        5,
        vendor?.trim().toLowerCase()
      );
      if (items.length === 0) {
        return asText(`No troubleshooting entries matched "${symptom}". Try search_knowledge.`);
      }
      return asText(items);
    }
  );

  // -------------------------------------------------------------------------
  // Vendor-neutral design generation (SVG out; vendor packs emit native files)
  // -------------------------------------------------------------------------

  server.registerTool(
    "generate_test_grid",
    {
      title: "Generate a material test grid (SVG)",
      description:
        "Generate a parameter test grid that varies two parameters (typically power vs speed) as an SVG plus a " +
        "legend. Burn it on scrap and read the best cell to dial in settings for a material with no data. " +
        "For a native project file instead, use the vendor tool (e.g. `xtool_test_grid`, `lightburn_test_grid`).",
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
        fixedSpeedMmS: z.number().optional()
      }
    },
    async (args) => {
      const cells = args.xValues.length * args.yValues.length;
      if (cells > LIMITS.testGridCells) {
        return asError(
          `Test grid would be ${cells} cells; the limit is ${LIMITS.testGridCells}. Narrow the value ranges.`
        );
      }
      if (args.material) {
        const banned = prohibitedMaterial(args.material);
        if (banned) {
          return asError(
            `Refusing to generate a test grid for ${args.material}: ${banned.reason}. ` +
              `This material must never be lasered.${banned.alt ? ` ${banned.alt}` : ""}`
          );
        }
      }
      try {
        const { design, legend, summary } = generateTestGrid(args);
        return asText({
          summary,
          legend,
          svg: designToSvg(design),
          next_step:
            "Use a vendor tool to convert this into a native project file, or import the SVG into your laser software.",
          safety: OUTPUT_SAFETY_FOOTER
        });
      } catch (e) {
        return asError(`Could not generate test grid: ${(e as Error).message}`);
      }
    }
  );

  server.registerTool(
    "create_box",
    {
      title: "Generate a finger-joint box (SVG)",
      description:
        "Generate the flat cut panels for a finger-joint box/tray as an SVG. Dimensions are outer size in mm. " +
        "Cut a test corner first — real fit depends on kerf and material. For a native project file, use the " +
        "vendor tool (e.g. `xtool_create_box`).",
      inputSchema: {
        width: z.number().positive(),
        depth: z.number().positive(),
        height: z.number().positive(),
        thickness: z.number().positive().describe("Material thickness in mm."),
        finger: z.number().positive().optional(),
        kerf: z.number().min(0).optional(),
        openTop: z.boolean().optional(),
        power_pct: z.number().min(0).max(100).optional(),
        speed_mm_s: z.number().positive().optional(),
        passes: z.number().int().positive().optional()
      }
    },
    async (args) => {
      for (const [k, v] of Object.entries({
        width: args.width,
        depth: args.depth,
        height: args.height
      })) {
        if (v > LIMITS.boxDimensionMm) {
          return asError(`${k} of ${v}mm exceeds the ${LIMITS.boxDimensionMm}mm limit.`);
        }
      }
      if (args.thickness >= Math.min(args.width, args.depth, args.height) / 2) {
        return asError(
          `Material thickness (${args.thickness}mm) is too large for a ${args.width}x${args.depth}x${args.height}mm box.`
        );
      }
      try {
        const op = {
          type: "cut" as OpType,
          power_pct: args.power_pct ?? 100,
          speed_mm_s: args.speed_mm_s ?? 10,
          passes: args.passes ?? 1
        };
        const { design, summary } = generateBox({ ...args, op });
        return asText({ summary, svg: designToSvg(design), safety: OUTPUT_SAFETY_FOOTER });
      } catch (e) {
        return asError(`Could not generate box: ${(e as Error).message}`);
      }
    }
  );
}
