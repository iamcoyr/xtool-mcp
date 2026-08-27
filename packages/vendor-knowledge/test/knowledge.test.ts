/**
 * Vitest tests for vendor-knowledge.
 *
 * Tests:
 * - Pack data parses and every machine has a controller
 * - Platform lookup resolves correctly for Glowforge variants and Trotec
 * - LightBurn-driven brand (Ortur) routes to LightBurn pack
 * - Tool invocation via the exported pack registerTools path
 * - No material row names a prohibited material
 * - compare_platforms rejects single-platform input (via tool schema)
 */

import { describe, it, expect } from "vitest";
import { prohibitedMaterial } from "@laser-mcp/kernel";
import { knowledgePack } from "../src/index.js";
import type { Machine, MaterialSetting } from "@laser-mcp/kernel";

// ---------------------------------------------------------------------------
// Helpers — minimal McpServer stub for capturing registered tools
// ---------------------------------------------------------------------------

type ToolHandler = (args: Record<string, unknown>) => Promise<{
  content: Array<{ type: string; text: string }>;
  isError?: boolean;
}>;

interface RegisteredTool {
  name: string;
  handler: ToolHandler;
}

/** Minimal stub that captures tool registrations without running the real MCP server. */
function makeStubServer(): {
  tools: RegisteredTool[];
  registerTool: (name: string, meta: unknown, handler: ToolHandler) => void;
} {
  const tools: RegisteredTool[] = [];
  return {
    tools,
    registerTool(name: string, _meta: unknown, handler: ToolHandler) {
      tools.push({ name, handler });
    }
  };
}

// Build the stub once for all tool tests
const stub = makeStubServer();
// The stub satisfies the McpServer shape needed by registerTools.
// Cast through unknown since we only stub the one method we use.
knowledgePack.registerTools!(
  stub as unknown as import("@modelcontextprotocol/sdk/server/mcp.js").McpServer,
  {} as import("@laser-mcp/kernel").VendorToolDeps
);

function getTool(name: string): ToolHandler {
  const t = stub.tools.find((t) => t.name === name);
  if (!t) throw new Error(`Tool '${name}' not registered`);
  return t.handler;
}

// ---------------------------------------------------------------------------
// 1. Pack structure
// ---------------------------------------------------------------------------

describe("knowledgePack structure", () => {
  it("has required top-level fields", () => {
    expect(knowledgePack.id).toBe("knowledge");
    expect(typeof knowledgePack.name).toBe("string");
    expect(typeof knowledgePack.description).toBe("string");
    expect(typeof knowledgePack.disclaimer).toBe("string");
  });

  it("capabilities tier is 'knowledge'", () => {
    expect(knowledgePack.capabilities.tier).toBe("knowledge");
  });

  it("writes nothing and delivers no jobs", () => {
    expect(knowledgePack.capabilities.writes).toHaveLength(0);
    expect(knowledgePack.capabilities.jobDelivery).toBe("none");
  });

  it("has the automation-tiers resource", () => {
    const res = knowledgePack.resources?.find(
      (r) => r.uri === "laser://knowledge/automation-tiers"
    );
    expect(res).toBeDefined();
    expect(res?.mimeType).toBe("text/markdown");
    const body = typeof res?.text === "function" ? res.text() : res?.text;
    expect(typeof body).toBe("string");
    expect(body).toContain("Glowforge");
    expect(body).toContain("Trotec");
    expect(body).toContain("K40");
  });
});

// ---------------------------------------------------------------------------
// 2. Every machine has a controller
// ---------------------------------------------------------------------------

describe("machines data", () => {
  const machines = knowledgePack.machines as Machine[];

  it("has at least 10 machines", () => {
    expect(machines.length).toBeGreaterThanOrEqual(10);
  });

  it("every machine has a controller field", () => {
    for (const m of machines) {
      expect(
        m.controller,
        `Machine '${m.name}' (id: ${m.id}) is missing a controller`
      ).toBeDefined();
      expect(
        m.controller,
        `Machine '${m.name}' controller is null`
      ).not.toBeNull();
    }
  });

  it("Glowforge machines use 'cloud' controller", () => {
    const glowforges = machines.filter((m) => m.id.startsWith("glowforge"));
    expect(glowforges.length).toBeGreaterThanOrEqual(4);
    for (const m of glowforges) {
      expect(m.controller).toBe("cloud");
    }
  });

  it("K40 uses 'lihuiyu' controller", () => {
    const k40 = machines.find((m) => m.id === "k40-m2-nano");
    expect(k40).toBeDefined();
    expect(k40!.controller).toBe("lihuiyu");
  });

  it("GRBL brands use 'grbl' controller", () => {
    const grblBrands = ["ortur-lm3", "atomstack-x7", "sculpfun-s30", "creality-falcon2"];
    for (const id of grblBrands) {
      const m = machines.find((m) => m.id === id);
      expect(m, `Machine '${id}' not found`).toBeDefined();
      expect(m!.controller).toBe("grbl");
    }
  });

  it("Trotec and ULS machines use 'proprietary' controller", () => {
    const proprietary = machines.filter(
      (m) => m.id.startsWith("trotec") || m.id.startsWith("uls-")
    );
    expect(proprietary.length).toBeGreaterThanOrEqual(4);
    for (const m of proprietary) {
      expect(m.controller).toBe("proprietary");
    }
  });

  it("every machine has a vendor_meta with platform and automation", () => {
    for (const m of machines) {
      expect(
        m.vendor_meta,
        `Machine '${m.name}' missing vendor_meta`
      ).toBeDefined();
      expect(
        typeof m.vendor_meta!["platform"],
        `Machine '${m.name}' vendor_meta missing platform`
      ).toBe("string");
      expect(
        typeof m.vendor_meta!["automation"],
        `Machine '${m.name}' vendor_meta missing automation`
      ).toBe("string");
    }
  });
});

// ---------------------------------------------------------------------------
// 3. Materials — no prohibited material
// ---------------------------------------------------------------------------

describe("materials data", () => {
  const materials = knowledgePack.materials as MaterialSetting[];

  it("has at least 10 material rows", () => {
    expect(materials.length).toBeGreaterThanOrEqual(10);
  });

  it("no material row names a prohibited material", () => {
    for (const row of materials) {
      const result = prohibitedMaterial(row.material);
      expect(
        result,
        `Material row '${row.material}' is prohibited: ${result?.reason}`
      ).toBeNull();
    }
  });

  it("all rows have a confidence field", () => {
    for (const row of materials) {
      expect(
        row.confidence,
        `Material '${row.material}' missing confidence`
      ).toBeDefined();
    }
  });
});

// ---------------------------------------------------------------------------
// 4. knowledge_platform_capabilities
// ---------------------------------------------------------------------------

describe("knowledge_platform_capabilities tool", () => {
  const tool = getTool("knowledge_platform_capabilities");

  it("resolves 'glowforge' (lowercase, exact)", async () => {
    const result = await tool({ platform: "glowforge" });
    expect(result.isError).toBeFalsy();
    const text = result.content[0]?.text ?? "";
    const parsed = JSON.parse(text) as Record<string, unknown>;
    expect(parsed.platform).toBe("glowforge");
    expect(parsed.automation_tier).toBe("closed");
    expect(parsed.cloud_dependent).toBe(true);
    expect(parsed.official_api).toBe(false);
  });

  it("resolves 'Glow Forge' (spaced, different case)", async () => {
    const result = await tool({ platform: "Glow Forge" });
    expect(result.isError).toBeFalsy();
    const text = result.content[0]?.text ?? "";
    const parsed = JSON.parse(text) as Record<string, unknown>;
    expect(parsed.platform).toBe("glowforge");
  });

  it("resolves 'GLOWFORGE PRO' (uppercase with model name)", async () => {
    const result = await tool({ platform: "GLOWFORGE PRO" });
    expect(result.isError).toBeFalsy();
    const text = result.content[0]?.text ?? "";
    const parsed = JSON.parse(text) as Record<string, unknown>;
    expect(parsed.platform).toBe("glowforge");
  });

  it("resolves 'trotec' and reports official API", async () => {
    const result = await tool({ platform: "trotec" });
    expect(result.isError).toBeFalsy();
    const text = result.content[0]?.text ?? "";
    const parsed = JSON.parse(text) as Record<string, unknown>;
    expect(parsed.platform).toBe("trotec");
    expect(parsed.official_api).toBe(true);
    expect(parsed.automation_tier).toBe("official-api");
    expect(parsed.cloud_dependent).toBe(false);
    expect(parsed.lightburn_driven).toBe(false);
  });

  it("resolves 'Trotec Ruby' alias", async () => {
    const result = await tool({ platform: "Trotec Ruby" });
    expect(result.isError).toBeFalsy();
    const text = result.content[0]?.text ?? "";
    const parsed = JSON.parse(text) as Record<string, unknown>;
    expect(parsed.platform).toBe("trotec");
  });

  it("routes 'ortur' to LightBurn pack", async () => {
    const result = await tool({ platform: "ortur" });
    expect(result.isError).toBeFalsy();
    const text = result.content[0]?.text ?? "";
    const parsed = JSON.parse(text) as Record<string, unknown>;
    expect(parsed.lightburn_driven).toBe(true);
    expect(String(parsed.recommended_pack)).toContain("lightburn");
    expect(String(parsed.next_step)).toContain("lightburn_create_lbrn");
  });

  it("routes 'Laser Master 3' (partial alias) to LightBurn pack", async () => {
    const result = await tool({ platform: "Laser Master 3" });
    expect(result.isError).toBeFalsy();
    const text = result.content[0]?.text ?? "";
    const parsed = JSON.parse(text) as Record<string, unknown>;
    expect(parsed.lightburn_driven).toBe(true);
  });

  it("returns an error for an unknown platform", async () => {
    const result = await tool({ platform: "ZapperPro X9000" });
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text).toContain("not found");
  });

  it("notes K40 LightBurn incompatibility", async () => {
    const result = await tool({ platform: "k40" });
    expect(result.isError).toBeFalsy();
    const text = result.content[0]?.text ?? "";
    const parsed = JSON.parse(text) as Record<string, unknown>;
    expect(parsed.lightburn_driven).toBe(false);
    expect(String(parsed.next_step)).toContain("K40 Whisperer");
  });
});

// ---------------------------------------------------------------------------
// 5. knowledge_compare_platforms
// ---------------------------------------------------------------------------

describe("knowledge_compare_platforms tool", () => {
  const tool = getTool("knowledge_compare_platforms");

  it("rejects a single-platform input", async () => {
    // Zod schema has min(2); the handler receives already-validated input.
    // In our stub, zod validation does not run (no server middleware), so
    // we test our handler's own guard.
    const result = await tool({ platforms: ["glowforge"] });
    // Either an error or a validation issue — should not produce a valid comparison
    // The handler's guard: if (platforms.length < 2) return asError(...)
    expect(result.isError).toBe(true);
    expect(result.content[0]?.text.toLowerCase()).toContain("at least 2");
  });

  it("compares Glowforge vs Ortur and produces a takeaway", async () => {
    const result = await tool({ platforms: ["glowforge", "ortur"] });
    expect(result.isError).toBeFalsy();
    const text = result.content[0]?.text ?? "";
    const parsed = JSON.parse(text) as {
      comparison: Array<{ query: string; found: boolean; data?: Record<string, unknown> }>;
      takeaway: string;
    };
    expect(parsed.comparison).toHaveLength(2);
    expect(parsed.takeaway).toBeTruthy();
    expect(parsed.takeaway.length).toBeGreaterThan(10);
    // Glowforge should show up as found
    const glowResult = parsed.comparison.find((c) => c.query === "glowforge");
    expect(glowResult?.found).toBe(true);
    expect(glowResult?.data?.cloud_dependent).toBe(true);
    // Takeaway should mention cloud
    expect(parsed.takeaway.toLowerCase()).toContain("cloud");
  });

  it("handles an unknown platform gracefully within a comparison", async () => {
    const result = await tool({ platforms: ["glowforge", "ZapperPro9000"] });
    expect(result.isError).toBeFalsy();
    const text = result.content[0]?.text ?? "";
    const parsed = JSON.parse(text) as {
      comparison: Array<{ query: string; found: boolean; error?: string }>;
      takeaway: string;
    };
    const unknown = parsed.comparison.find((c) => c.query === "ZapperPro9000");
    expect(unknown?.found).toBe(false);
    expect(unknown?.error).toBeTruthy();
  });

  it("compares Trotec vs ULS and mentions the Trotec API", async () => {
    const result = await tool({ platforms: ["trotec", "universal laser systems"] });
    expect(result.isError).toBeFalsy();
    const text = result.content[0]?.text ?? "";
    const parsed = JSON.parse(text) as {
      comparison: Array<{ query: string; found: boolean; data?: Record<string, unknown> }>;
      takeaway: string;
    };
    const trotec = parsed.comparison.find((c) => c.query === "trotec");
    expect(trotec?.data?.official_api).toBe(true);
    const uls = parsed.comparison.find((c) => c.query === "universal laser systems");
    expect(uls?.data?.official_api).toBe(false);
    // Takeaway should mention the API
    expect(parsed.takeaway.toLowerCase()).toMatch(/api|trotec/);
  });
});

// ---------------------------------------------------------------------------
// 6. Guides and troubleshooting
// ---------------------------------------------------------------------------

describe("guides data", () => {
  const guides = knowledgePack.guides ?? [];

  it("has at least 8 guides", () => {
    expect(guides.length).toBeGreaterThanOrEqual(8);
  });

  it("every guide has id, title, software, and content", () => {
    for (const g of guides) {
      expect(g.id, "guide missing id").toBeTruthy();
      expect(g.title, `guide '${g.id}' missing title`).toBeTruthy();
      expect(g.software, `guide '${g.id}' missing software`).toBeTruthy();
      expect(g.content, `guide '${g.id}' missing content`).toBeTruthy();
    }
  });

  it("includes the required Glowforge automation guide", () => {
    const guide = guides.find((g) => g.id === "glowforge-automation");
    expect(guide).toBeDefined();
    expect(guide!.content).toContain("cloud");
  });

  it("includes the Trotec Ruby API guide with PAT instructions", () => {
    const guide = guides.find((g) => g.id === "trotec-ruby-api");
    expect(guide).toBeDefined();
    expect(guide!.content).toContain("PAT");
    expect(guide!.content).toContain("Swagger");
  });

  it("includes the LightBurn routing guide mentioning K40 exception", () => {
    const guide = guides.find((g) => g.id === "lightburn-routing");
    expect(guide).toBeDefined();
    expect(guide!.content).toContain("M2-Nano");
    expect(guide!.content).toContain("K40 Whisperer");
  });

  it("includes the diode vs CO2 vs fiber guide", () => {
    const guide = guides.find((g) => g.id === "diode-vs-co2-vs-fiber");
    expect(guide).toBeDefined();
    expect(guide!.content).toContain("fiber");
    expect(guide!.content).toContain("diode");
  });
});

describe("troubleshooting data", () => {
  const items = knowledgePack.troubleshooting ?? [];

  it("has at least 8 troubleshooting items", () => {
    expect(items.length).toBeGreaterThanOrEqual(8);
  });

  it("every item has id, symptom, causes, and fixes", () => {
    for (const item of items) {
      expect(item.id, "item missing id").toBeTruthy();
      expect(item.symptom, `item '${item.id}' missing symptom`).toBeTruthy();
      expect(item.causes, `item '${item.id}' missing causes`).toBeDefined();
      expect(item.causes.length, `item '${item.id}' has no causes`).toBeGreaterThan(0);
      expect(item.fixes, `item '${item.id}' missing fixes`).toBeDefined();
      expect(item.fixes.length, `item '${item.id}' has no fixes`).toBeGreaterThan(0);
    }
  });

  it("includes the K40-LightBurn incompatibility item", () => {
    const item = items.find((i) => i.id === "k40-lightburn-not-detected");
    expect(item).toBeDefined();
    expect(item!.fixes.some((f) => f.includes("K40 Whisperer"))).toBe(true);
  });

  it("includes Trotec Ruby 401 troubleshooting", () => {
    const item = items.find((i) => i.id === "trotec-ruby-api-401");
    expect(item).toBeDefined();
    expect(item!.causes.some((c) => c.toLowerCase().includes("pat"))).toBe(true);
  });

  it("includes WeCreat LightBurn USB-only item", () => {
    const item = items.find((i) => i.id === "wecreat-lightburn-network-fail");
    expect(item).toBeDefined();
    expect(item!.fixes.some((f) => f.toLowerCase().includes("usb"))).toBe(true);
  });
});
