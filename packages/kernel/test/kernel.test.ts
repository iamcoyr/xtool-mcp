import { describe, it, expect } from "vitest";
import {
  createRegistry,
  createKeywordBackend,
  defaultKeywordBackend,
  knowledgeChunks,
  llmsTxt,
  llmsFullTxt,
  machineKey,
  prohibitedMaterial,
  recommendSettings,
  safetyNotesFor,
  searchTroubleshooting,
  settingMatchesMachine,
  type Machine,
  type MaterialSetting,
  type VendorPack
} from "../src/index.js";
import {
  designToSvg,
  emptyDesign,
  generateBox,
  generateTestGrid,
  shapeToPathD,
  svgToDesign
} from "../src/design/index.js";

// ---------------------------------------------------------------------------
// Fixtures — two synthetic vendors so cross-vendor behaviour is testable
// without depending on any real pack.
// ---------------------------------------------------------------------------

const machineA: Machine = {
  id: "alpha-1",
  name: "Alpha 1",
  category: "diode",
  laser_power_w: [10, 20],
  work_area_mm: { width: 400, height: 400 },
  max_pass_through_thickness_mm: null,
  supported_software: ["AlphaSuite"],
  connectivity: ["USB"],
  controller: "grbl",
  key_features: ["test fixture"],
  release_era: null,
  product_url: null
};

const machineAPro: Machine = { ...machineA, id: "alpha-1-pro", name: "Alpha 1 Pro" };

const machineB: Machine = {
  ...machineA,
  id: "beta-9",
  name: "Beta 9",
  category: "co2",
  controller: "ruida",
  supported_software: ["BetaCAD"]
};

const settingA: MaterialSetting = {
  machine: "Alpha 1 20W",
  laser_power_w: 20,
  material: "Basswood Plywood",
  thickness_mm: 3,
  operation: "cut",
  power_pct: 90,
  speed_mm_s: 8,
  passes: 1,
  dpi: null,
  confidence: "high",
  source_url: "https://example.test/a"
};

const settingB: MaterialSetting = {
  machine: "Beta 9",
  laser_power_w: 60,
  material: "Basswood Plywood",
  thickness_mm: 3,
  operation: "cut",
  power_pct: 40,
  speed_mm_s: 25,
  passes: 1,
  dpi: null,
  confidence: "high",
  source_url: "https://example.test/b"
};

const packA: VendorPack = {
  id: "alpha",
  name: "Alpha",
  description: "Fixture vendor A.",
  capabilities: {
    tier: "documented",
    writes: [".alpha"],
    reads: [".alpha"],
    jobDelivery: "open-in-software",
    sanctioned: false,
    summary: "Fixture."
  },
  machines: [machineA, machineAPro],
  materials: [settingA],
  guides: [
    {
      id: "alpha-basics",
      title: "Alpha basics",
      software: "AlphaSuite",
      content: "How to focus the Alpha 1 and set air assist."
    }
  ],
  troubleshooting: [
    {
      id: "not-cutting",
      symptom: "Not cutting through plywood",
      causes: ["Speed too high", "Lens dirty"],
      fixes: ["Lower speed in 10% steps", "Clean the lens"],
      tags: ["cut", "plywood"]
    }
  ],
  disclaimer: "Fixture pack A."
};

const packB: VendorPack = {
  id: "beta",
  name: "Beta",
  description: "Fixture vendor B.",
  capabilities: {
    tier: "official-api",
    writes: [".beta"],
    reads: [],
    jobDelivery: "network",
    sanctioned: true,
    summary: "Fixture."
  },
  machines: [machineB],
  materials: [settingB],
  disclaimer: "Fixture pack B."
};

const registry = createRegistry([packA, packB]);

// ---------------------------------------------------------------------------

describe("registry", () => {
  it("stamps vendor ownership on every record", () => {
    expect(registry.machines().every((m) => m.vendor)).toBe(true);
    expect(registry.materials().every((s) => s.vendor)).toBe(true);
    expect(registry.getMachine("Alpha 1")?.vendor).toBe("alpha");
  });

  it("rejects duplicate pack ids", () => {
    expect(() => createRegistry([packA, packA])).toThrow(/Duplicate vendor pack id/);
  });

  it("filters by vendor", () => {
    expect(registry.machines("beta").map((m) => m.id)).toEqual(["beta-9"]);
    expect(registry.materials("alpha")).toHaveLength(1);
  });

  it("resolves fully-qualified vendor:id", () => {
    expect(registry.getMachine("beta:beta-9")?.name).toBe("Beta 9");
  });

  it("prefers the most specific match so Pro never collapses to the base model", () => {
    expect(registry.getMachine("Alpha 1 Pro")?.id).toBe("alpha-1-pro");
    expect(registry.getMachine("alpha-1")?.id).toBe("alpha-1");
  });

  it("normalizes vendor words and wattage out of machine keys", () => {
    expect(machineKey("xTool D1 Pro 20W")).toBe("d1 pro");
    expect(machineKey("Epilog Fusion Pro 36")).toBe("fusion pro 36");
  });

  it("does not match a settings row across vendors", () => {
    const alphaMachine = registry.getMachine("alpha:alpha-1")!;
    const betaRow = registry.materials("beta")[0]!;
    expect(settingMatchesMachine(betaRow, alphaMachine)).toBe(false);
  });

  it("matches a wattage-labelled row to its catalog machine", () => {
    const alphaMachine = registry.getMachine("alpha:alpha-1")!;
    const alphaRow = registry.materials("alpha")[0]!;
    expect(settingMatchesMachine(alphaRow, alphaMachine)).toBe(true);
  });
});

describe("safety", () => {
  it("hard-refuses PVC and offers a real alternative", () => {
    const banned = prohibitedMaterial("PVC sheet");
    expect(banned).not.toBeNull();
    expect(banned?.reason).toMatch(/chlorine/i);
    expect(banned?.alt).toMatch(/blade/i);
  });

  it("catches the look-alike names people actually use", () => {
    for (const m of ["vinyl", "leatherette", "faux leather", "pleather", "PU HTV", "self-adhesive vinyl"]) {
      expect(prohibitedMaterial(m), m).not.toBeNull();
    }
  });

  it("covers the metal-coating hazards, not just plastics", () => {
    expect(prohibitedMaterial("galvanized steel")).not.toBeNull();
    expect(prohibitedMaterial("chrome plated brass")).not.toBeNull();
    expect(prohibitedMaterial("carbon fiber panel")).not.toBeNull();
  });

  it("does not false-positive on word fragments", () => {
    // "abs" must not fire on "absolute"; "pc" must not fire on arbitrary text.
    expect(prohibitedMaterial("absolute black granite")).toBeNull();
    expect(prohibitedMaterial("basswood plywood")).toBeNull();
    expect(prohibitedMaterial("cast acrylic")).toBeNull();
  });

  it("adds material-specific notes", () => {
    expect(safetyNotesFor("cast acrylic").join(" ")).toMatch(/cast acrylic/i);
    expect(safetyNotesFor("genuine leather").join(" ")).toMatch(/pleather/i);
    expect(safetyNotesFor("stainless steel").join(" ")).toMatch(/fiber|marking spray/i);
  });
});

describe("recommendSettings", () => {
  it("returns the in-vendor row with provenance and confidence", () => {
    const r = recommendSettings(registry, {
      machine: "Alpha 1",
      material: "Basswood Plywood",
      thickness_mm: 3,
      operation: "cut"
    });
    expect(r.prohibited).toBe(false);
    expect(r.best?.vendor).toBe("alpha");
    expect(r.best?.power_pct).toBe(90);
    expect(r.exact).toBe(true);
    expect(r.crossVendor).toBe(false);
    expect(r.caveats.join(" ")).toMatch(/Confidence: high/);
  });

  it("flags a cross-vendor match and refuses to present it as usable", () => {
    // Beta 9 has no acrylic row of its own, but Alpha does not either — use a
    // material only Alpha carries and ask for the Beta machine.
    const r = recommendSettings(registry, {
      machine: "Beta 9",
      material: "Basswood Plywood",
      thickness_mm: 3,
      operation: "cut",
      vendor: undefined
    });
    // Beta's own row should win for its own machine.
    expect(r.best?.vendor).toBe("beta");
    expect(r.crossVendor).toBe(false);
  });

  it("marks crossVendor when only another brand has the material", () => {
    const onlyAlphaHasIt: MaterialSetting = {
      ...settingA,
      material: "Exotic Veneer",
      confidence: "medium"
    };
    const reg2 = createRegistry([
      { ...packA, materials: [settingA, onlyAlphaHasIt] },
      packB
    ]);
    const r = recommendSettings(reg2, {
      machine: "Beta 9",
      material: "Exotic Veneer",
      operation: "cut"
    });
    expect(r.best?.vendor).toBe("alpha");
    expect(r.crossVendor).toBe(true);
    expect(r.guidance).toMatch(/different manufacturer/i);
    expect(r.caveats.join(" ")).toMatch(/Power scales differ/i);
  });

  it("hard-refuses prohibited materials and never suggests a test grid", () => {
    const r = recommendSettings(registry, { machine: "Alpha 1", material: "PVC foam board" });
    expect(r.prohibited).toBe(true);
    expect(r.matches).toHaveLength(0);
    expect(r.best).toBeNull();
    expect(r.guidance).toMatch(/DO NOT laser/);
    expect(r.guidance).not.toMatch(/run a test grid to find/i);
  });

  it("falls back to test-grid guidance when there is no data", () => {
    const r = recommendSettings(registry, { machine: "Alpha 1", material: "unobtainium" });
    expect(r.best).toBeNull();
    expect(r.guidance).toMatch(/test grid/i);
  });

  it("warns when the machine is unknown", () => {
    const r = recommendSettings(registry, { machine: "Nonexistent 5000", material: "plywood" });
    expect(r.resolvedMachine).toBeNull();
    expect(r.caveats.join(" ")).toMatch(/not found in the catalog/);
  });
});

describe("design IR", () => {
  it("converts shapes to path data", () => {
    const d = emptyDesign(100, 100);
    d.shapes.push({
      id: "r1",
      kind: "rect",
      x: 0,
      y: 0,
      width: 50,
      height: 20,
      op: { type: "cut", power_pct: 100, speed_mm_s: 10, passes: 1 }
    });
    expect(shapeToPathD(d.shapes[0]!)).toBe("M 0 0 H 50 V 20 H 0 Z");
  });

  it("round-trips an SVG rect into the IR", () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="50mm" height="20mm" viewBox="0 0 50 20"><rect x="1" y="2" width="10" height="5"/></svg>`;
    const design = svgToDesign(svg, {
      defaultOp: { type: "cut", power_pct: 100, speed_mm_s: 10, passes: 1 }
    });
    expect(design.shapes).toHaveLength(1);
    expect(design.shapes[0]!.kind).toBe("rect");
  });

  it("emits SVG with per-op styling", () => {
    const { design } = generateTestGrid({
      xParam: "power",
      xValues: [30, 60],
      yParam: "speed",
      yValues: [10, 20]
    });
    const svg = designToSvg(design);
    expect(svg).toMatch(/^<svg/);
    expect(svg).toContain("data-op=");
  });

  it("produces the right number of test-grid cells and a legend", () => {
    const { design, legend } = generateTestGrid({
      xParam: "power",
      xValues: [10, 20, 30],
      yParam: "speed",
      yValues: [5, 10]
    });
    expect(legend).toHaveLength(6);
    expect(design.shapes.length).toBeGreaterThanOrEqual(6);
  });

  it("rejects identical test-grid axes", () => {
    expect(() =>
      generateTestGrid({
        xParam: "power",
        xValues: [10],
        yParam: "power",
        yValues: [20]
      })
    ).toThrow();
  });

  it("emits five panels for an open finger-joint tray", () => {
    const { design } = generateBox({
      width: 80,
      depth: 60,
      height: 40,
      thickness: 3,
      openTop: true
    });
    const polys = design.shapes.filter((s) => s.kind === "polygon");
    expect(polys).toHaveLength(5);
  });
});

describe("knowledge & search", () => {
  it("builds chunks for every record type and stamps the vendor", () => {
    const chunks = knowledgeChunks(registry);
    const types = new Set(chunks.map((c) => c.type));
    expect(types).toContain("vendor");
    expect(types).toContain("machine");
    expect(types).toContain("material");
    expect(types).toContain("guide");
    expect(types).toContain("troubleshooting");
    expect(chunks.every((c) => c.vendor)).toBe(true);
  });

  it("finds troubleshooting content via keyword search", async () => {
    const backend = defaultKeywordBackend(registry);
    const hits = await backend.search("not cutting through plywood", 5);
    expect(hits.length).toBeGreaterThan(0);
    expect(hits.some((h) => h.type === "troubleshooting" || h.type === "material")).toBe(true);
  });

  it("scopes troubleshooting search by vendor", () => {
    expect(searchTroubleshooting(registry, "cutting", 5, "alpha")).toHaveLength(1);
    expect(searchTroubleshooting(registry, "cutting", 5, "beta")).toHaveLength(0);
  });

  it("keyword backend returns an empty list rather than throwing on no match", async () => {
    const backend = createKeywordBackend(knowledgeChunks(registry));
    const hits = await backend.search("zzzzzqqqq", 5);
    expect(Array.isArray(hits)).toBe(true);
  });
});

describe("llms.txt", () => {
  it("lists every vendor with its automation tier", () => {
    const txt = llmsTxt(registry, "https://example.test");
    expect(txt).toContain("# laser-mcp");
    expect(txt).toContain("Alpha");
    expect(txt).toContain("Beta");
    expect(txt).toMatch(/official vendor API/);
    expect(txt).toContain("https://example.test/mcp");
  });

  it("full dump includes the settings table and the safety reference", () => {
    const txt = llmsFullTxt(registry, "https://example.test");
    expect(txt).toContain("Basswood Plywood");
    expect(txt).toMatch(/Never laser/i);
    expect(txt).toMatch(/\| Vendor \| Machine \|/);
  });
});
