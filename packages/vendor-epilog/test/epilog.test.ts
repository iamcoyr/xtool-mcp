/**
 * Vitest suite for the vendor-epilog package.
 *
 * Covers:
 * 1. Machine resolution + generator mapping for one model from each of the 4 generators.
 * 2. Processes output has per-process `resolution` and requires `firmware_version`.
 * 3. Fusion output hoists `engrave_resolution`/`engrave_direction` to top level
 *    and includes the three vector booleans.
 * 4. `engrave_process` on `g2` throws.
 * 5. `grayscale_3d` + fiber throws.
 * 6. autofocus boolean coercion for Fusion/Legacy with a warning.
 * 7. Power/speed clamping.
 * 8. `validateEpilogSettings` accepts a freshly built object and rejects:
 *    a) a bad dithering enum
 *    b) missing `processes`
 * 9. `designToEpilogSvg` colours cut/score/engrave distinctly and the returned
 *    colour map matches the emitted SVG.
 */

import { describe, it, expect } from "vitest";
import { getModel, generatorFor, allMachineIds, EPILOG_MODELS } from "../src/machines.js";
import { buildEpilogSettings } from "../src/settings.js";
import { validateEpilogSettings } from "../src/validate.js";
import { designToEpilogSvg, EPILOG_COLORS } from "../src/svg.js";
import type { Design } from "@laser-mcp/kernel/design";

// ---------------------------------------------------------------------------
// Helper: minimal design
// ---------------------------------------------------------------------------

function makeDesign(opType: "cut" | "score" | "engrave"): Design {
  return {
    widthMm: 200,
    heightMm: 100,
    units: "mm",
    shapes: [
      {
        id: "s1",
        kind: "rect",
        x: 10,
        y: 10,
        width: 50,
        height: 30,
        op: { type: opType, power_pct: 80, speed_mm_s: 20, passes: 1 },
      },
    ],
  };
}

function makeMultiOpDesign(): Design {
  return {
    widthMm: 200,
    heightMm: 100,
    units: "mm",
    shapes: [
      {
        id: "cut1",
        kind: "rect",
        x: 0,
        y: 0,
        width: 50,
        height: 50,
        op: { type: "cut", power_pct: 80, speed_mm_s: 20, passes: 1 },
      },
      {
        id: "score1",
        kind: "line",
        x1: 0,
        y1: 25,
        x2: 50,
        y2: 25,
        op: { type: "score", power_pct: 40, speed_mm_s: 30, passes: 1 },
      },
      {
        id: "eng1",
        kind: "ellipse",
        cx: 100,
        cy: 50,
        rx: 20,
        ry: 20,
        op: { type: "engrave", power_pct: 60, speed_mm_s: 70, passes: 1 },
      },
    ],
  };
}

// ---------------------------------------------------------------------------
// 1. Machine resolution + generator mapping
// ---------------------------------------------------------------------------

describe("machine table", () => {
  it("has 29 machines total (15 Processes + 1 G2 + 5 Fusion + 8 Legacy)", () => {
    expect(EPILOG_MODELS).toHaveLength(29);
  });

  it("maps edge12 → Processes generator (default machine in spec)", () => {
    const model = getModel("edge12");
    expect(model).toBeDefined();
    expect(model?.generator).toBe("Processes");
    expect(model?.dualSource).toBe(false);
    expect(generatorFor("edge12")).toBe("Processes");
  });

  it("maps g2 → G2 generator", () => {
    const model = getModel("g2");
    expect(model).toBeDefined();
    expect(model?.generator).toBe("G2");
    expect(model?.galvo).toBe(true);
  });

  it("maps fusion32_m2 → Fusion generator", () => {
    const model = getModel("fusion32_m2");
    expect(model).toBeDefined();
    expect(model?.generator).toBe("Fusion");
    expect(model?.dualSource).toBe(true);
  });

  it("maps fibermark24 → Legacy generator", () => {
    const model = getModel("fibermark24");
    expect(model).toBeDefined();
    expect(model?.generator).toBe("Legacy");
  });

  it("getModel is case-insensitive", () => {
    expect(getModel("EDGE12")).toBeDefined();
    expect(getModel("Edge12")).toBeDefined();
  });

  it("getModel by display name works", () => {
    const m = getModel("Fusion Pro 24");
    expect(m?.id).toBe("pro24");
  });

  it("allMachineIds returns all 29 ids", () => {
    expect(allMachineIds()).toHaveLength(29);
  });

  it("pro24 is dual-source", () => {
    expect(getModel("pro24")?.dualSource).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// 2. Processes generator output shape
// ---------------------------------------------------------------------------

describe("buildEpilogSettings — Processes generator (edge12)", () => {
  const result = buildEpilogSettings({
    machine: "edge12",
    job_name: "test-job",
    copies: 1,
    firmware_version: "1.4.0",
    engrave_resolution_dpi: 300,
    engrave_direction: "down",
    processes: [
      {
        kind: "engrave",
        name: "Engrave",
        filter: { by: "all" },
        speed_pct: 70,
        power_pct: 60,
        resolution_dpi: 400,
        engrave_direction: "up",
      },
    ],
  });

  it("generator is Processes", () => {
    expect(result.generator).toBe("Processes");
  });

  it("settings has firmware_version at top level", () => {
    expect(result.settings["firmware_version"]).toBe("1.4.0");
  });

  it("engrave_process has resolution per-process", () => {
    const procs = result.settings["processes"] as Record<string, unknown>[];
    expect(procs).toHaveLength(1);
    const p = procs[0]!;
    expect(p["_of"]).toBe("engrave_process");
    expect(p["resolution"]).toBe(400);
    expect(p["engrave_direction"]).toBe("up");
  });

  it("resolution is NOT hoisted to top level for Processes", () => {
    expect(result.settings["engrave_resolution"]).toBeUndefined();
    expect(result.settings["engrave_direction"]).toBeUndefined();
  });

  it("warns when firmware_version is absent", () => {
    const r = buildEpilogSettings({
      machine: "edge12",
      job_name: "no-fw",
      processes: [{ kind: "vector", speed_pct: 20, power_pct: 80 }],
    });
    expect(r.warnings.some((w) => w.includes("firmware_version"))).toBe(true);
    // Still emits a placeholder
    expect(r.settings["firmware_version"]).toBeDefined();
  });
});

// ---------------------------------------------------------------------------
// 3. Fusion generator output shape
// ---------------------------------------------------------------------------

describe("buildEpilogSettings — Fusion generator (fusion32)", () => {
  const result = buildEpilogSettings({
    machine: "fusion32",
    job_name: "fusion-job",
    autofocus: true,
    engrave_resolution_dpi: 600,
    engrave_direction: "up",
    processes: [
      {
        kind: "engrave",
        name: "Engrave Fusion",
        filter: { by: "all" },
        speed_pct: 60,
        power_pct: 50,
      },
      {
        kind: "vector",
        name: "Cut Fusion",
        filter: { by: "color", colors: ["#FF0000"] },
        speed_pct: 20,
        power_pct: 80,
      },
    ],
  });

  it("generator is Fusion", () => {
    expect(result.generator).toBe("Fusion");
  });

  it("engrave_resolution is hoisted to top level", () => {
    expect(result.settings["engrave_resolution"]).toBe(600);
    expect(result.settings["engrave_direction"]).toBe("up");
  });

  it("does NOT put resolution inside the engrave_process", () => {
    const procs = result.settings["processes"] as Record<string, unknown>[];
    const engrave = procs.find((p) => p["_of"] === "engrave_process");
    expect(engrave).toBeDefined();
    expect(engrave?.["resolution"]).toBeUndefined();
    expect(engrave?.["engrave_direction"]).toBeUndefined();
  });

  it("includes the three required vector booleans at top level", () => {
    expect(result.settings["vector_grid"]).toBe(false);
    expect(result.settings["vector_speed_half"]).toBe(false);
    expect(result.settings["vector_power_comp"]).toBe(false);
  });

  it("no firmware_version for Fusion", () => {
    expect(result.settings["firmware_version"]).toBeUndefined();
  });

  it("autofocus is boolean true", () => {
    expect(result.settings["autofocus"]).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// 4. engrave_process on G2 throws
// ---------------------------------------------------------------------------

describe("G2 generator — engrave_process not available", () => {
  it("throws when engrave_process is used on g2", () => {
    expect(() =>
      buildEpilogSettings({
        machine: "g2",
        job_name: "g2-bad",
        processes: [
          { kind: "engrave", speed_pct: 50, power_pct: 50 },
        ],
      })
    ).toThrow(/engrave_process.*not available.*G2/i);
  });

  it("does not throw for vector_process on g2", () => {
    expect(() =>
      buildEpilogSettings({
        machine: "g2",
        job_name: "g2-ok",
        processes: [
          { kind: "vector", speed_pct: 50, power_pct: 50 },
        ],
      })
    ).not.toThrow();
  });
});

// ---------------------------------------------------------------------------
// 5. grayscale_3d + fiber throws
// ---------------------------------------------------------------------------

describe("grayscale_3d dithering + fiber laser_type", () => {
  it("throws when grayscale_3d is combined with laser_type fiber", () => {
    expect(() =>
      buildEpilogSettings({
        machine: "pro24", // dual-source machine so fiber is valid
        job_name: "3d-fiber-bad",
        firmware_version: "1.4.0",
        processes: [
          {
            kind: "engrave",
            dithering: "grayscale_3d",
            laser_type: "fiber",
            speed_pct: 50,
            power_pct: 50,
          },
        ],
      })
    ).toThrow(/grayscale_3d.*fiber/i);
  });

  it("does not throw when grayscale_3d is used on co2", () => {
    expect(() =>
      buildEpilogSettings({
        machine: "edge12",
        job_name: "3d-co2-ok",
        firmware_version: "1.4.0",
        processes: [
          {
            kind: "engrave",
            dithering: "grayscale_3d",
            laser_type: "co2",
            speed_pct: 20,
            power_pct: 80,
          },
        ],
      })
    ).not.toThrow();
  });
});

// ---------------------------------------------------------------------------
// 6. autofocus boolean coercion with warning (Fusion/Legacy)
// ---------------------------------------------------------------------------

describe("autofocus coercion", () => {
  it("coerces Processes-style string to boolean on Fusion machine with a warning", () => {
    const result = buildEpilogSettings({
      machine: "fusion32",
      job_name: "af-coerce",
      autofocus: "plunger", // Processes enum on a Fusion machine
      processes: [{ kind: "vector", speed_pct: 30, power_pct: 70 }],
    });
    // autofocus should be coerced to boolean true (plunger != "off")
    expect(typeof result.settings["autofocus"]).toBe("boolean");
    expect(result.settings["autofocus"]).toBe(true);
    expect(result.warnings.some((w) => w.includes("autofocus"))).toBe(true);
  });

  it("coerces boolean to enum string on Processes machine with a warning", () => {
    const result = buildEpilogSettings({
      machine: "edge12",
      job_name: "af-coerce-proc",
      firmware_version: "1.4.0",
      autofocus: true, // boolean on a Processes machine
      processes: [{ kind: "vector", speed_pct: 30, power_pct: 70 }],
    });
    expect(typeof result.settings["autofocus"]).toBe("string");
    expect(result.settings["autofocus"]).toBe("plunger");
    expect(result.warnings.some((w) => w.includes("autofocus"))).toBe(true);
  });

  it("omits autofocus on fibermark24 with a warning when provided", () => {
    const result = buildEpilogSettings({
      machine: "fibermark24",
      job_name: "af-fibermark",
      autofocus: true, // no autofocus hardware
      processes: [{ kind: "vector", speed_pct: 30, power_pct: 70 }],
    });
    expect(result.settings["autofocus"]).toBeUndefined();
    expect(result.warnings.some((w) => w.toLowerCase().includes("autofocus"))).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// 7. Power/speed clamping
// ---------------------------------------------------------------------------

describe("power and speed clamping", () => {
  it("clamps power above 100 with a warning", () => {
    const result = buildEpilogSettings({
      machine: "edge12",
      job_name: "clamp-test",
      firmware_version: "1.4.0",
      processes: [{ kind: "vector", speed_pct: 50, power_pct: 150 }],
    });
    const procs = result.settings["processes"] as Record<string, unknown>[];
    expect(procs[0]?.["power"]).toBe(100);
    expect(result.warnings.some((w) => w.includes("100"))).toBe(true);
  });

  it("clamps speed below 1 with a warning", () => {
    const result = buildEpilogSettings({
      machine: "edge12",
      job_name: "clamp-test-speed",
      firmware_version: "1.4.0",
      processes: [{ kind: "vector", speed_pct: 0, power_pct: 50 }],
    });
    const procs = result.settings["processes"] as Record<string, unknown>[];
    expect(procs[0]?.["speed"]).toBe(1);
    expect(result.warnings.some((w) => w.includes("1%") || w.includes("clamped"))).toBe(true);
  });

  it("clamps copies above 65535", () => {
    const result = buildEpilogSettings({
      machine: "edge12",
      job_name: "copies-clamp",
      firmware_version: "1.4.0",
      copies: 99999,
      processes: [{ kind: "vector", speed_pct: 30, power_pct: 70 }],
    });
    expect(result.settings["copies"]).toBe(65535);
  });
});

// ---------------------------------------------------------------------------
// 8. validateEpilogSettings
// ---------------------------------------------------------------------------

describe("validateEpilogSettings", () => {
  it("accepts a freshly built Processes settings object", () => {
    const { settings } = buildEpilogSettings({
      machine: "edge12",
      job_name: "validate-ok",
      firmware_version: "1.4.0",
      processes: [{ kind: "vector", speed_pct: 30, power_pct: 70 }],
    });
    const result = validateEpilogSettings(settings, "edge12");
    expect(result.valid).toBe(true);
    expect(result.errors).toHaveLength(0);
    expect(result.generator).toBe("Processes");
  });

  it("accepts a freshly built Fusion settings object", () => {
    const { settings } = buildEpilogSettings({
      machine: "fusion32",
      job_name: "validate-fusion",
      engrave_resolution_dpi: 300,
      processes: [{ kind: "vector", speed_pct: 30, power_pct: 70 }],
    });
    const result = validateEpilogSettings(settings, "fusion32");
    expect(result.valid).toBe(true);
    expect(result.generator).toBe("Fusion");
  });

  it("rejects settings with an invalid dithering enum value", () => {
    const { settings } = buildEpilogSettings({
      machine: "edge12",
      job_name: "bad-dithering",
      firmware_version: "1.4.0",
      processes: [{ kind: "engrave", speed_pct: 30, power_pct: 70 }],
    });
    // Inject a bad dithering value directly
    const procs = settings["processes"] as Record<string, unknown>[];
    if (procs[0]) {
      procs[0]["dithering"] = "not_a_real_dithering_value";
    }

    const result = validateEpilogSettings(settings, "edge12");
    expect(result.valid).toBe(false);
    expect(result.errors.some((e) => e.includes("dithering"))).toBe(true);
  });

  it("rejects settings missing the processes array", () => {
    const settings = {
      job_name: "no-processes",
      copies: 1,
      autofocus: "off",
      firmware_version: "1.4.0",
      // no processes key
    };
    const result = validateEpilogSettings(settings, "edge12");
    expect(result.valid).toBe(false);
    expect(result.errors.some((e) => e.includes("processes"))).toBe(true);
  });

  it("rejects settings with an empty processes array", () => {
    const settings = {
      job_name: "empty-processes",
      copies: 1,
      autofocus: "off",
      firmware_version: "1.4.0",
      processes: [],
    };
    const result = validateEpilogSettings(settings, "edge12");
    expect(result.valid).toBe(false);
    expect(result.errors.some((e) => e.includes("processes"))).toBe(true);
  });

  it("rejects Processes settings missing firmware_version", () => {
    const { settings } = buildEpilogSettings({
      machine: "edge12",
      job_name: "no-fw",
      firmware_version: "1.4.0",
      processes: [{ kind: "vector", speed_pct: 30, power_pct: 70 }],
    });
    // Remove firmware_version
    delete (settings as Record<string, unknown>)["firmware_version"];

    const result = validateEpilogSettings(settings, "edge12");
    expect(result.valid).toBe(false);
    expect(result.errors.some((e) => e.includes("firmware_version"))).toBe(true);
  });

  it("rejects Fusion settings missing vector_grid", () => {
    const { settings } = buildEpilogSettings({
      machine: "fusion32",
      job_name: "no-vectorgrid",
      engrave_resolution_dpi: 300,
      processes: [{ kind: "vector", speed_pct: 30, power_pct: 70 }],
    });
    delete (settings as Record<string, unknown>)["vector_grid"];

    const result = validateEpilogSettings(settings, "fusion32");
    expect(result.valid).toBe(false);
    expect(result.errors.some((e) => e.includes("vector_grid"))).toBe(true);
  });

  it("accepts G2 settings with vector_process", () => {
    const { settings } = buildEpilogSettings({
      machine: "g2",
      job_name: "g2-valid",
      processes: [{ kind: "vector", speed_pct: 50, power_pct: 50 }],
    });
    const result = validateEpilogSettings(settings, "g2");
    expect(result.valid).toBe(true);
    expect(result.generator).toBe("G2");
  });

  it("rejects engrave_process on G2 in validation", () => {
    // Build valid settings then manually inject an engrave_process
    const { settings } = buildEpilogSettings({
      machine: "g2",
      job_name: "g2-engrave-inject",
      processes: [{ kind: "vector", speed_pct: 50, power_pct: 50 }],
    });
    const procs = settings["processes"] as Record<string, unknown>[];
    if (procs[0]) {
      procs[0]["_of"] = "engrave_process";
      procs[0]["resolution"] = 300;
      procs[0]["engrave_direction"] = "down";
    }

    const result = validateEpilogSettings(settings, "g2");
    expect(result.valid).toBe(false);
    expect(result.errors.some((e) => e.includes("engrave_process"))).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// 9. designToEpilogSvg colour assignment and colorMap
// ---------------------------------------------------------------------------

describe("designToEpilogSvg", () => {
  it("assigns distinct colours for cut, score, engrave", () => {
    const design = makeMultiOpDesign();
    const { svg, colorMap } = designToEpilogSvg(design);

    expect(colorMap["cut"]).toBe(EPILOG_COLORS.cut);
    expect(colorMap["score"]).toBe(EPILOG_COLORS.score);
    expect(colorMap["engrave"]).toBe(EPILOG_COLORS.engrave);

    // Each colour must appear in the SVG
    expect(svg).toContain(EPILOG_COLORS.cut);
    expect(svg).toContain(EPILOG_COLORS.score);
    expect(svg).toContain(EPILOG_COLORS.engrave);
  });

  it("cut shapes use stroke (no fill)", () => {
    const design = makeDesign("cut");
    const { svg } = designToEpilogSvg(design);
    // Red stroke, no fill for cut
    expect(svg).toContain(`stroke="${EPILOG_COLORS.cut}"`);
    expect(svg).toContain(`fill="none"`);
  });

  it("engrave shapes use fill (no stroke)", () => {
    const design = makeDesign("engrave");
    const { svg } = designToEpilogSvg(design);
    expect(svg).toContain(`fill="${EPILOG_COLORS.engrave}"`);
    expect(svg).toContain(`stroke="none"`);
  });

  it("score shapes use stroke (no fill)", () => {
    const design = makeDesign("score");
    const { svg } = designToEpilogSvg(design);
    expect(svg).toContain(`stroke="${EPILOG_COLORS.score}"`);
    expect(svg).toContain(`fill="none"`);
  });

  it("colorMap keys match colours in SVG exactly", () => {
    const design = makeMultiOpDesign();
    const { svg, colorMap } = designToEpilogSvg(design);
    for (const [_op, color] of Object.entries(colorMap)) {
      expect(svg).toContain(color);
    }
  });

  it("emits valid SVG with proper opening tag", () => {
    const design = makeDesign("cut");
    const { svg } = designToEpilogSvg(design);
    expect(svg).toMatch(/^<svg\b/);
    expect(svg).toContain('xmlns="http://www.w3.org/2000/svg"');
    expect(svg).toContain("</svg>");
  });

  it("only cut colour appears in a cut-only design colorMap", () => {
    const design = makeDesign("cut");
    const { colorMap } = designToEpilogSvg(design);
    expect(Object.keys(colorMap)).toEqual(["cut"]);
  });

  it("colorByOp:false produces a single colour", () => {
    const design = makeMultiOpDesign();
    const { colorMap } = designToEpilogSvg(design, { colorByOp: false });
    expect(Object.keys(colorMap)).toEqual(["all"]);
  });
});

// ---------------------------------------------------------------------------
// 10. Legacy generator — autofocus suppression
// ---------------------------------------------------------------------------

describe("Legacy generator specifics", () => {
  it("zing16 gets engrave_resolution at top level", () => {
    const result = buildEpilogSettings({
      machine: "zing16",
      job_name: "zing-job",
      engrave_resolution_dpi: 300,
      processes: [{ kind: "vector", speed_pct: 25, power_pct: 75 }],
    });
    expect(result.generator).toBe("Legacy");
    expect(result.settings["engrave_resolution"]).toBe(300);
  });

  it("helix24 autofocus is boolean", () => {
    const result = buildEpilogSettings({
      machine: "helix24",
      job_name: "helix-job",
      autofocus: true,
      processes: [{ kind: "vector", speed_pct: 25, power_pct: 75 }],
    });
    expect(typeof result.settings["autofocus"]).toBe("boolean");
    expect(result.settings["autofocus"]).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// 11. Runner command format
// ---------------------------------------------------------------------------

describe("runner commands", () => {
  it("runnerCommand contains the machine id", () => {
    const result = buildEpilogSettings({
      machine: "edge12",
      job_name: "cmd-test",
      firmware_version: "1.4.0",
      processes: [{ kind: "vector", speed_pct: 30, power_pct: 70 }],
    });
    expect(result.runnerCommand).toContain("edge12");
    expect(result.runnerCommand).toContain("epilog-print-api-runner");
  });

  it("wasiCommand contains wasmtime and the machine id", () => {
    const result = buildEpilogSettings({
      machine: "edge12",
      job_name: "wasi-test",
      firmware_version: "1.4.0",
      processes: [{ kind: "vector", speed_pct: 30, power_pct: 70 }],
    });
    expect(result.wasiCommand).toContain("wasmtime");
    expect(result.wasiCommand).toContain("edge12");
    expect(result.wasiCommand).toContain("--dir=.");
  });
});

// ---------------------------------------------------------------------------
// 12. Unknown machine throws
// ---------------------------------------------------------------------------

describe("unknown machine", () => {
  it("throws with a list of valid ids for unknown machine", () => {
    expect(() =>
      buildEpilogSettings({
        machine: "not-a-real-machine",
        job_name: "bad",
        processes: [{ kind: "vector", speed_pct: 30, power_pct: 70 }],
      })
    ).toThrow(/not-a-real-machine/);
  });
});
