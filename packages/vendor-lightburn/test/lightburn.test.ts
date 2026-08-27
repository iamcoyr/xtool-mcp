/**
 * Vitest tests for vendor-lightburn.
 *
 * These tests verify the hard parts of the .lbrn2 format:
 * - Rect center-translation XForm
 * - Exact VertList/PrimList encoding for a 50×100 closed rectangle
 * - DPI → interval conversion
 * - speed in mm/sec
 * - runBlower inverse-default quirk
 * - Text HasBackupPath="0"
 * - Unclosed path on Scan layer warning
 * - planUdpRun defaults and Python script port bindings
 * - XML special character escaping
 */

import { describe, it, expect } from "vitest";
import { buildLbrn2 } from "../src/lbrn2/writer.js";
import { parseLbrn2 } from "../src/lbrn2/parse.js";
import { planUdpRun } from "../src/udp.js";
import { lightburnPack } from "../src/pack.js";
import { prohibitedMaterial } from "@laser-mcp/kernel";
import type { Design } from "@laser-mcp/kernel/design";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeDesign(shapes: Design["shapes"]): Design {
  return { widthMm: 200, heightMm: 200, units: "mm", shapes };
}

const CUT_OP = {
  type: "cut" as const,
  power_pct: 80,
  speed_mm_s: 25,
  passes: 1,
};

const ENGRAVE_OP = {
  type: "engrave" as const,
  power_pct: 60,
  speed_mm_s: 200,
  passes: 1,
  dpi: 254,
};

// ---------------------------------------------------------------------------
// 1. Rect XForm — center translation
// ---------------------------------------------------------------------------

describe("Rect shape", () => {
  it("places XForm translation at the center of the rectangle", () => {
    // 100×50 rect with top-left at (0,0) → center = (50, 25)
    const design = makeDesign([
      { id: "r1", kind: "rect", x: 0, y: 0, width: 100, height: 50, op: CUT_OP },
    ]);
    const { xml } = buildLbrn2({ design });

    // Shape declaration
    expect(xml).toContain('Type="Rect"');
    expect(xml).toContain('W="100"');
    expect(xml).toContain('H="50"');

    // XForm must have center at (50, 25)
    expect(xml).toContain("<XForm>1 0 0 1 50 25</XForm>");
  });

  it("handles a rect not at origin correctly", () => {
    // 60×40 rect with top-left at (10, 20) → center = (40, 40)
    const design = makeDesign([
      { id: "r2", kind: "rect", x: 10, y: 20, width: 60, height: 40, op: CUT_OP },
    ]);
    const { xml } = buildLbrn2({ design });
    expect(xml).toContain("<XForm>1 0 0 1 40 40</XForm>");
  });
});

// ---------------------------------------------------------------------------
// 2. Exact VertList/PrimList for a 50×100 closed rectangle path
// ---------------------------------------------------------------------------

describe("Path shape — 50×100 closed rectangle", () => {
  /**
   * Worked example from the spec:
   * Vertices: (0,0), (50,0), (50,100), (0,100)
   * VertList: V0 0c0x0c1x0V50 0c0x0c1x0V50 100c0x0c1x0V0 100c0x0c1x0
   * PrimList: L0 1L1 2L2 3L3 0
   */
  it("produces the exact VertList and PrimList from the spec worked example", () => {
    const d = "M 0 0 L 50 0 L 50 100 L 0 100 Z";
    const design = makeDesign([
      { id: "p1", kind: "path", d, op: CUT_OP },
    ]);
    const { xml } = buildLbrn2({ design });

    expect(xml).toContain("V0 0c0x0c1x0V50 0c0x0c1x0V50 100c0x0c1x0V0 100c0x0c1x0");
    expect(xml).toContain("L0 1L1 2L2 3L3 0");
  });
});

// ---------------------------------------------------------------------------
// 3. DPI → interval conversion
// ---------------------------------------------------------------------------

describe("DPI to interval conversion", () => {
  it("converts DPI 254 to interval 0.1 mm", () => {
    const design = makeDesign([
      { id: "e1", kind: "rect", x: 0, y: 0, width: 50, height: 50, op: ENGRAVE_OP },
    ]);
    const { xml, layers } = buildLbrn2({ design });

    // Check the layer descriptor
    const layer = layers[0];
    expect(layer).toBeDefined();
    expect(layer!.dpi).toBe(254);
    expect(layer!.interval_mm).toBeCloseTo(0.1, 6);

    // Check the XML CutSetting emits interval=0.1
    expect(xml).toContain('<interval Value="0.1"/>');
  });

  it("converts DPI 508 to interval 0.05 mm", () => {
    const design = makeDesign([
      {
        id: "e2", kind: "rect", x: 0, y: 0, width: 50, height: 50,
        op: { type: "engrave" as const, power_pct: 50, speed_mm_s: 100, passes: 1, dpi: 508 },
      },
    ]);
    const { layers } = buildLbrn2({ design });
    expect(layers[0]!.interval_mm).toBeCloseTo(0.05, 6);
  });
});

// ---------------------------------------------------------------------------
// 4. Speed is emitted in mm/sec
// ---------------------------------------------------------------------------

describe("Speed units", () => {
  it("emits speed as mm/sec (not mm/min)", () => {
    const design = makeDesign([
      { id: "r3", kind: "rect", x: 0, y: 0, width: 10, height: 10, op: CUT_OP },
    ]);
    const { xml } = buildLbrn2({ design });

    // CUT_OP has speed_mm_s = 25, which should appear as 25 (mm/sec)
    expect(xml).toContain('<speed Value="25"/>');
    // Make sure it didn't accidentally emit 1500 (25 * 60 = mm/min)
    expect(xml).not.toContain('<speed Value="1500"/>');
  });
});

// ---------------------------------------------------------------------------
// 5. runBlower inverse-default quirk
// ---------------------------------------------------------------------------

describe("runBlower (air assist)", () => {
  it("does NOT emit runBlower element when air assist is on (absent = ON default)", () => {
    // No airAssist field → no runBlower element should appear
    const design = makeDesign([
      { id: "r4", kind: "rect", x: 0, y: 0, width: 10, height: 10, op: CUT_OP },
    ]);
    const { xml } = buildLbrn2({ design });
    expect(xml).not.toContain("runBlower");
  });

  it("emits runBlower Value='0' when air assist is explicitly turned OFF", () => {
    // We build lbrn2 directly with a custom layer that has airAssist=false.
    // The buildLbrn2 function derives layers from op groups; we verify through
    // parseLbrn2 round-trip after injecting the value.
    //
    // Direct approach: build, manually check the XML for runBlower.
    // buildLbrn2 does not expose a per-shape airAssist flag, so we test
    // parseLbrn2's recognition of the element.
    const xmlWithOff =
      `<LightBurnProject AppVersion="1.7.03" FormatVersion="1" MaterialHeight="0" MirrorX="False" MirrorY="False">` +
      `<CutSetting type="Cut"><index Value="0"/><name Value="test"/><priority Value="0"/>` +
      `<speed Value="25"/><maxPower Value="80"/><minPower Value="80"/><numPasses Value="1"/>` +
      `<runBlower Value="0"/></CutSetting>` +
      `</LightBurnProject>`;

    const parsed = parseLbrn2(xmlWithOff);
    expect(parsed.layers[0]!.airAssist).toBe(false);
  });

  it("parseLbrn2 treats absent runBlower as air assist ON (undefined)", () => {
    const xmlNoBlower =
      `<LightBurnProject AppVersion="1.7.03" FormatVersion="1" MaterialHeight="0" MirrorX="False" MirrorY="False">` +
      `<CutSetting type="Cut"><index Value="0"/><name Value="test"/><priority Value="0"/>` +
      `<speed Value="25"/><maxPower Value="80"/><minPower Value="80"/><numPasses Value="1"/>` +
      `</CutSetting>` +
      `</LightBurnProject>`;

    const parsed = parseLbrn2(xmlNoBlower);
    // airAssist should be undefined (absent = ON, but we don't set it explicitly)
    expect(parsed.layers[0]!.airAssist).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// 6. Text shapes emit HasBackupPath="0"
// ---------------------------------------------------------------------------

describe("Text shape", () => {
  it("emits HasBackupPath=\"0\" on text shapes", () => {
    const design = makeDesign([
      {
        id: "t1", kind: "text", x: 10, y: 20, text: "Hello", fontSize: 12,
        op: { type: "engrave" as const, power_pct: 50, speed_mm_s: 100, passes: 1 },
      },
    ]);
    const { xml } = buildLbrn2({ design });
    expect(xml).toContain('HasBackupPath="0"');
    expect(xml).toContain('Type="Text"');
    expect(xml).toContain('Str="Hello"');
  });
});

// ---------------------------------------------------------------------------
// 7. Unclosed path on a Scan (fill) layer produces a warning
// ---------------------------------------------------------------------------

describe("Unclosed path on Scan layer", () => {
  it("warns when an open path is assigned to an engrave (Scan) layer", () => {
    const openPathD = "M 0 0 L 50 0 L 50 100"; // no Z — open path
    const design = makeDesign([
      { id: "p2", kind: "path", d: openPathD, op: ENGRAVE_OP },
    ]);
    const { warnings } = buildLbrn2({ design });

    const hasUnclosedWarning = warnings.some((w) =>
      w.toLowerCase().includes("scan") ||
      w.toLowerCase().includes("unclosed") ||
      w.toLowerCase().includes("open")
    );
    expect(hasUnclosedWarning).toBe(true);
  });

  it("does NOT warn when a closed path is assigned to a Scan layer", () => {
    const closedPathD = "M 0 0 L 50 0 L 50 100 L 0 100 Z";
    const design = makeDesign([
      { id: "p3", kind: "path", d: closedPathD, op: ENGRAVE_OP },
    ]);
    const { warnings } = buildLbrn2({ design });

    const hasUnclosedWarning = warnings.some((w) =>
      w.toLowerCase().includes("unclosed") || w.toLowerCase().includes("open path")
    );
    expect(hasUnclosedWarning).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// 8. planUdpRun — defaults and python script port bindings
// ---------------------------------------------------------------------------

describe("planUdpRun", () => {
  it("defaults to NOT starting a laser job (start=false)", () => {
    const plan = planUdpRun({ filePath: "/tmp/test.lbrn2" });

    // No START command in steps
    const hasStart = plan.steps.some((s) => s.command === "START");
    expect(hasStart).toBe(false);

    // Warning mentions START is not included
    const hasWarning = plan.warnings.some((w) =>
      w.toUpperCase().includes("START") && w.toLowerCase().includes("not")
    );
    expect(hasWarning).toBe(true);
  });

  it("includes START when explicitly requested", () => {
    const plan = planUdpRun({ filePath: "/tmp/test.lbrn2", start: true });
    const hasStart = plan.steps.some((s) => s.command === "START");
    expect(hasStart).toBe(true);
  });

  it("uses the correct ports: 19840 for sending, 19841 for listening", () => {
    const plan = planUdpRun({ filePath: "/tmp/test.lbrn2" });
    expect(plan.sendPort).toBe(19840);
    expect(plan.listenPort).toBe(19841);
  });

  it("python script binds to 19841 and targets 19840", () => {
    const plan = planUdpRun({ filePath: "/tmp/test.lbrn2" });
    // The script must bind to the listen port
    expect(plan.pythonScript).toContain("19841");
    // And send to the LightBurn port
    expect(plan.pythonScript).toContain("19840");
    // Bind call should be present
    expect(plan.pythonScript).toContain("bind");
  });

  it("includes PING as the first step", () => {
    const plan = planUdpRun({ filePath: "/tmp/test.lbrn2" });
    expect(plan.steps[0]!.command).toBe("PING");
  });

  it("includes LOADFILE with the provided path", () => {
    const plan = planUdpRun({ filePath: "/home/user/design.lbrn2" });
    const loadStep = plan.steps.find((s) => s.command.startsWith("LOADFILE:"));
    expect(loadStep).toBeDefined();
    expect(loadStep!.command).toBe("LOADFILE:/home/user/design.lbrn2");
  });

  it("uses FORCELOAD when mode is forceload", () => {
    const plan = planUdpRun({ filePath: "/tmp/test.lbrn2", mode: "forceload" });
    const loadStep = plan.steps.find((s) => s.command.startsWith("FORCELOAD:"));
    expect(loadStep).toBeDefined();
  });

  it("includes LASER command when deviceName is provided", () => {
    const plan = planUdpRun({ filePath: "/tmp/test.lbrn2", deviceName: "My K40" });
    const laserStep = plan.steps.find((s) => s.command.startsWith("LASER:"));
    expect(laserStep).toBeDefined();
    expect(laserStep!.command).toBe("LASER:My K40");
  });

  it("python script has a safety notice about real laser jobs", () => {
    const plan = planUdpRun({ filePath: "/tmp/test.lbrn2", start: true });
    const script = plan.pythonScript.toLowerCase();
    // Must mention the real-laser-job hazard
    expect(script).toMatch(/real laser|laser job|attended|safety/);
  });
});

// ---------------------------------------------------------------------------
// 9. XML special character escaping
// ---------------------------------------------------------------------------

describe("XML escaping", () => {
  it("escapes & < > in notes", () => {
    const design = makeDesign([
      { id: "r5", kind: "rect", x: 0, y: 0, width: 10, height: 10, op: CUT_OP },
    ]);
    const { xml } = buildLbrn2({ design, notes: 'a & b < c > d "e" \'f\'' });
    expect(xml).toContain("&amp;");
    expect(xml).toContain("&lt;");
    expect(xml).toContain("&gt;");
    expect(xml).toContain("&quot;");
  });

  it("escapes special characters in text shape Str attribute", () => {
    const design = makeDesign([
      {
        id: "t2", kind: "text", x: 0, y: 0, text: 'Hello & <World> "Test"', fontSize: 10,
        op: { type: "engrave" as const, power_pct: 50, speed_mm_s: 100, passes: 1 },
      },
    ]);
    const { xml } = buildLbrn2({ design });
    expect(xml).toContain("&amp;");
    expect(xml).toContain("&lt;");
    expect(xml).toContain("&quot;");
  });
});

// ---------------------------------------------------------------------------
// 10. parseLbrn2 round-trip
// ---------------------------------------------------------------------------

describe("parseLbrn2", () => {
  it("correctly reads back layers from a built XML", () => {
    const design = makeDesign([
      { id: "r6", kind: "rect", x: 0, y: 0, width: 50, height: 30, op: CUT_OP },
      {
        id: "r7", kind: "rect", x: 60, y: 0, width: 30, height: 30,
        op: { type: "engrave" as const, power_pct: 60, speed_mm_s: 200, passes: 1, dpi: 254 },
      },
    ]);
    const { xml } = buildLbrn2({ design });
    const parsed = parseLbrn2(xml);

    expect(parsed.layers).toHaveLength(2);
    expect(parsed.shapeCount).toBe(2);

    const cutLayer = parsed.layers.find((l) => l.type === "Cut");
    expect(cutLayer).toBeDefined();
    expect(cutLayer!.speed_mm_s).toBe(25);
    expect(cutLayer!.maxPower_pct).toBe(80);

    const scanLayer = parsed.layers.find((l) => l.type === "Scan");
    expect(scanLayer).toBeDefined();
    expect(scanLayer!.dpi).toBe(254);
  });
});

// ---------------------------------------------------------------------------
// 11. 30-layer limit warning
// ---------------------------------------------------------------------------

describe("30-layer limit", () => {
  it("warns and merges when more than 30 distinct op signatures are provided", () => {
    // Create 35 shapes with distinct speeds (so 35 distinct op keys)
    const shapes: Design["shapes"] = Array.from({ length: 35 }, (_, i) => ({
      id: `r${i}`,
      kind: "rect" as const,
      x: i * 10,
      y: 0,
      width: 8,
      height: 8,
      op: { type: "cut" as const, power_pct: 80, speed_mm_s: i + 1, passes: 1 },
    }));

    const design = makeDesign(shapes);
    const { warnings, layers } = buildLbrn2({ design });

    expect(layers).toHaveLength(30);
    expect(warnings.some((w) => w.includes("30"))).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// 12. Ellipse native type
// ---------------------------------------------------------------------------

describe("Ellipse shape", () => {
  it("emits a native Ellipse shape with correct Rx/Ry and center XForm", () => {
    const design = makeDesign([
      { id: "el1", kind: "ellipse", cx: 50, cy: 30, rx: 20, ry: 15, op: CUT_OP },
    ]);
    const { xml } = buildLbrn2({ design });
    expect(xml).toContain('Type="Ellipse"');
    expect(xml).toContain('Rx="20"');
    expect(xml).toContain('Ry="15"');
    // XForm at center (50, 30)
    expect(xml).toContain("<XForm>1 0 0 1 50 30</XForm>");
  });
});

// ---------------------------------------------------------------------------
// Safety gate — material chemistry is machine-independent, so the LightBurn
// pack must refuse the same materials the kernel refuses.
// ---------------------------------------------------------------------------
describe("prohibited-material gate", () => {
  it("the pack ships no material row naming a prohibited material", () => {
    for (const row of lightburnPack.materials ?? []) {
      expect(prohibitedMaterial(row.material), row.material).toBeNull();
    }
  });

  it("every design-producing tool exposes a material parameter to gate on", () => {
    // If a tool can emit a job, it must be able to refuse an unsafe material.
    const captured: string[] = [];
    const fakeServer = {
      tool: (name: string, _desc: string, schema: Record<string, unknown>) => {
        if (/create_lbrn|svg_to_lbrn|test_grid/.test(name) && "material" in schema) {
          captured.push(name);
        }
      },
      registerTool: () => undefined
    } as unknown as Parameters<NonNullable<typeof lightburnPack.registerTools>>[0];

    lightburnPack.registerTools?.(fakeServer, {
      search: { kind: "keyword", search: async () => [] }
    });
    expect(captured).toContain("lightburn_create_lbrn");
    expect(captured).toContain("lightburn_svg_to_lbrn");
    expect(captured).toContain("lightburn_test_grid");
  });
});
