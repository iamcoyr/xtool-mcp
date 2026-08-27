import { describe, it, expect } from "vitest";
import { createRegistry, prohibitedMaterial } from "@laser-mcp/kernel";
import {
  emptyDesign,
  generateBox,
  generateTestGrid,
  svgToDesign,
  type Design
} from "@laser-mcp/kernel/design";
import {
  buildXcs,
  getXToolMachine,
  validateXcs,
  xtoolMachines,
  xtoolPack
} from "../src/index.js";

const cutOp = { type: "cut" as const, power_pct: 100, speed_mm_s: 10, passes: 1 };

function rectDesign(w = 10, h = 10): Design {
  const d = emptyDesign(30, 30);
  d.shapes.push({ id: "r", kind: "rect", x: 0, y: 0, width: w, height: h, op: cutOp });
  return d;
}

describe("machine catalog", () => {
  it("loads and resolves by id and display name", () => {
    expect(xtoolMachines.length).toBeGreaterThan(5);
    expect(getXToolMachine("P2")?.category).toBe("co2");
    expect(getXToolMachine("xTool D1 Pro")?.id).toBe("d1-pro");
  });

  it("does not collapse a Pro variant onto the base model", () => {
    // The classic bug: "D1 Pro" resolving to "D1" and silently using its extId.
    expect(getXToolMachine("D1 Pro")?.id).toBe("d1-pro");
    expect(getXToolMachine("D1")?.id).toBe("d1");
    expect(getXToolMachine("F2 Ultra")?.id).not.toBe("f2");
  });

  it("tolerates a wattage suffix", () => {
    expect(getXToolMachine("D1 Pro 20W")?.id).toBe("d1-pro");
  });
});

describe(".xcs build + validate", () => {
  it("builds a structurally valid .xcs from a test grid", () => {
    const { design } = generateTestGrid({
      xParam: "power",
      xValues: [100, 80],
      yParam: "speed",
      yValues: [10, 20],
      operation: "engrave"
    });
    const built = buildXcs(design, { machine: "D1 Pro" });
    const v = validateXcs(built.json);
    expect(v.valid).toBe(true);
    expect(v.errors).toHaveLength(0);
  });

  it("applies the CIRCLE scale = diameter/5900 invariant", () => {
    const d = emptyDesign(50, 50);
    d.shapes.push({
      id: "c1",
      kind: "ellipse",
      cx: 25,
      cy: 25,
      rx: 10,
      ry: 10,
      op: cutOp
    });
    const built = buildXcs(d, { machine: "P2" });
    const canvas = (built.doc.canvas as Array<{ displays: Array<Record<string, unknown>> }>)[0];
    const disp = canvas!.displays[0]!;
    expect(disp.type).toBe("CIRCLE");
    expect((disp.scale as { x: number }).x).toBeCloseTo(20 / 5900, 6);
    expect(validateXcs(built.json).valid).toBe(true);
  });

  it("keeps display and processing ids in sync", () => {
    // If these drift, XCS silently drops the laser parameters.
    const built = buildXcs(rectDesign(), { machine: "D1 Pro" });
    const v = validateXcs(built.json);
    expect(v.valid).toBe(true);
    expect(v.errors.join(" ")).not.toMatch(/mismatch/i);
  });

  it("rejects malformed input rather than emitting a broken file", () => {
    expect(validateXcs("{not json").valid).toBe(false);
    expect(validateXcs("{}").valid).toBe(false);
  });
});

describe("extId targeting", () => {
  it("uses curated extId codes for verified machines without warning", () => {
    const d = rectDesign();
    const f2 = buildXcs(d, { machine: "F2 Ultra" });
    expect(f2.extId).toBe("GS004-CLASS-4");
    expect(f2.warnings).toHaveLength(0);
    expect(buildXcs(d, { machine: "D1" }).extId).toBe("D1");
  });

  it("warns loudly when it has to derive an unverified extId", () => {
    const warnings = buildXcs(rectDesign(), { machine: "P3" }).warnings;
    expect(warnings.length).toBeGreaterThan(0);
    expect(warnings.join(" ")).toMatch(/NOT a verified/i);
  });

  it("warns when no machine is given at all", () => {
    expect(buildXcs(rectDesign()).warnings.length).toBeGreaterThan(0);
  });
});

describe("parameter clamping", () => {
  it("clamps out-of-range op params written into the .xcs", () => {
    const d = emptyDesign(20, 20);
    d.shapes.push({
      id: "r",
      kind: "rect",
      x: 0,
      y: 0,
      width: 10,
      height: 10,
      op: { type: "cut", power_pct: 150, speed_mm_s: 0, passes: 0 }
    });
    const built = buildXcs(d, { machine: "D1 Pro" });
    const cz = (
      built.doc as unknown as {
        device: {
          data: {
            value: Array<
              [
                string,
                {
                  displays: {
                    value: Array<
                      [string, { data: { VECTOR_CUTTING: { parameter: { customize: Record<string, number> } } } }]
                    >;
                  };
                }
              ]
            >;
          };
        };
      }
    ).device.data.value[0]![1].displays.value[0]![1].data.VECTOR_CUTTING.parameter.customize;
    expect(cz.power).toBe(100);
    expect(cz.speed).toBeGreaterThan(0);
    expect(cz.repeat).toBeGreaterThanOrEqual(1);
  });
});

describe("SVG import into .xcs", () => {
  it("parses an SVG rect and carries the canvas size through", () => {
    const design = svgToDesign(
      `<svg width="50mm" height="50mm" viewBox="0 0 50 50"><rect x="5" y="5" width="20" height="10"/></svg>`
    );
    expect(design.shapes).toHaveLength(1);
    expect(design.shapes[0]?.kind).toBe("rect");
    expect(design.widthMm).toBe(50);
    expect(validateXcs(buildXcs(design, { machine: "P2" }).json).valid).toBe(true);
  });
});

describe("geometry limits (enforced by the kernel generators)", () => {
  it("caps test-grid cell count", () => {
    expect(() =>
      generateTestGrid({
        xParam: "power",
        xValues: Array.from({ length: 30 }, (_, i) => i),
        yParam: "speed",
        yValues: Array.from({ length: 20 }, (_, i) => i)
      })
    ).toThrow(/400 cells/);
  });

  it("caps box dimensions", () => {
    expect(() =>
      generateBox({ width: 2000, depth: 100, height: 100, thickness: 3 })
    ).toThrow(/1500mm/);
  });
});

describe("pack contract", () => {
  it("registers in a kernel registry and declares honest capabilities", () => {
    const reg = createRegistry([xtoolPack]);
    expect(reg.vendorIds).toEqual(["xtool"]);
    expect(reg.machines()).toHaveLength(xtoolMachines.length);
    // No xTool API exists, so we must not claim a sanctioned automation path.
    expect(xtoolPack.capabilities.sanctioned).toBe(false);
    expect(xtoolPack.capabilities.tier).toBe("documented");
    expect(xtoolPack.capabilities.writes).toContain(".xcs");
    expect(xtoolPack.capabilities.jobDelivery).toBe("open-in-software");
  });

  it("carries a disclaimer that names the affiliation and the format risk", () => {
    expect(xtoolPack.disclaimer).toMatch(/not affiliated/i);
    expect(xtoolPack.disclaimer).toMatch(/reverse-engineer/i);
  });

  it("ships an .xcs format reference resource", () => {
    const res = xtoolPack.resources?.find((r) => r.uri === "laser://xtool/xcs-format");
    expect(res).toBeDefined();
    const body = typeof res!.text === "function" ? res!.text() : res!.text;
    expect(body).toMatch(/extId/);
  });

  it("only lists a prohibited material as a laser-off blade-cut row", () => {
    // The M1/M1 Ultra are hybrids with a physical blade, so vinyl/HTV rows are
    // legitimate guidance — but ONLY with the laser off. Any prohibited material
    // carrying real laser power would be a genuine safety defect.
    for (const row of xtoolPack.materials ?? []) {
      if (prohibitedMaterial(row.material) == null) continue;
      expect(row.power_pct, `${row.material} must have the laser off`).toBe(0);
      expect(row.notes ?? "", `${row.material} must document the blade requirement`).toMatch(
        /blade/i
      );
    }
  });
});
