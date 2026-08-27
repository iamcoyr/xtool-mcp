/**
 * Vendor-neutral laser safety layer.
 *
 * Material chemistry does not care what brand of laser is pointed at it. These
 * rules therefore live in the kernel and apply identically to every vendor
 * pack — a hard refusal on xTool is a hard refusal on Epilog.
 *
 * The prohibited list is a HARD REFUSAL: callers must not "find settings" for
 * these materials, and must not suggest a test grid to discover them.
 */

const norm = (s: string): string => s.trim().toLowerCase();

export interface ProhibitedMaterial {
  /** Why it must never be lasered. Written to be quoted directly to a user. */
  reason: string;
  /** A safe alternative approach, when one exists. */
  alt?: string;
}

/**
 * Materials that must never be lasered on any machine.
 *
 * Matching is on padded word boundaries so "abs" does not fire on "absolute"
 * and "pc" does not fire on arbitrary substrings.
 */
export function prohibitedMaterial(material: string): ProhibitedMaterial | null {
  const padded = ` ${norm(material).replace(/[^a-z0-9]+/g, " ").trim()} `;
  const has = (...terms: string[]): boolean => terms.some((t) => padded.includes(` ${t} `));

  // "Vinyl" stays a blanket refusal for LASERING, deliberately.
  //
  // Polyurethane (PU) heat-transfer vinyl contains no chlorine and is arguably
  // laser-safe, but rolls are routinely mislabelled, "vinyl" and "HTV" are used
  // interchangeably for both polymers at retail, and xTool's own material tables
  // say never to laser HTV even on machines that could. Getting this wrong
  // releases chlorine gas, so the conservative rule is the correct one: refuse
  // the laser and route the user to a blade.
  //
  // Note this refusal is about lasering only — blade-cut settings rows for these
  // materials (power 0, laser off) are legitimate and are not affected.
  if (has("pvc", "vinyl", "htv", "polyvinyl", "pleather", "faux leather", "leatherette")) {
    return {
      reason:
        "it contains or is commonly PVC/chlorine, which releases toxic chlorine gas and corrodes the machine",
      alt:
        "Cut vinyl/HTV with a mechanical blade instead — on a hybrid machine (e.g. xTool M1/M1 Ultra) " +
        "use Blade Cut mode with the laser off, or use a dedicated craft cutter."
    };
  }
  if (has("polycarbonate", "lexan")) {
    return {
      reason: "polycarbonate burns and yellows, is a fire hazard, and does not cut cleanly"
    };
  }
  if (has("abs")) {
    return { reason: "ABS melts and emits toxic fumes (including cyanide compounds) when lasered" };
  }
  if (has("ptfe", "teflon")) {
    return {
      reason: "PTFE/Teflon emits toxic fluorine compounds (including HF gas) when lasered"
    };
  }
  if (has("fiberglass", "fibreglass")) {
    return { reason: "fiberglass emits fine glass particles and resin fumes when lasered" };
  }
  if (has("hdpe")) {
    return { reason: "HDPE melts and can catch fire when lasered" };
  }
  if (has("styrofoam", "polystyrene foam", "eps foam")) {
    return { reason: "polystyrene foam catches fire extremely easily when lasered" };
  }
  if (has("carbon fiber", "carbon fibre")) {
    return {
      reason:
        "carbon fibre releases conductive dust and toxic epoxy fumes; it also does not cut cleanly",
      alt: "Use a mechanical CNC router with dust extraction instead."
    };
  }
  if (has("galvanized", "galvanised", "zinc plated")) {
    return {
      reason:
        "galvanized coatings vaporize zinc, which causes metal fume fever — dangerous even with extraction"
    };
  }
  if (has("beryllium")) {
    return { reason: "beryllium and its oxides are acutely toxic when vaporized" };
  }
  if (has("chrome plated", "chromium plated")) {
    return {
      reason: "chrome plating can release hexavalent chromium, a known carcinogen, when lasered"
    };
  }
  return null;
}

/** Baseline safety notes plus any material-specific additions. */
export function safetyNotesFor(material: string): string[] {
  const notes = [
    "Always run a test cut/engrave on scrap of the same material before a real job.",
    "Never cut PVC, vinyl, or chlorine-containing materials — toxic gas and machine damage.",
    "Never run the laser unattended; keep a fire extinguisher within reach.",
    "Use adequate ventilation / fume extraction and manufacturer-approved eye protection."
  ];
  const m = norm(material);
  if (m.includes("acrylic")) {
    notes.push("Use cast acrylic for clean engraving; extruded acrylic cuts but engraves poorly.");
  }
  if (m.includes("leather") || m.includes("pleather") || m.includes("faux")) {
    notes.push("Only genuine leather — faux/'pleather' is often PVC and must not be lasered.");
  }
  if (m.includes("vinyl") || m.includes("htv")) {
    notes.push(
      "Vinyl and HTV must be BLADE cut, never lasered — retail 'vinyl' is usually PVC and the labelling " +
        "is unreliable. On a hybrid machine use Blade Cut mode with the laser off."
    );
  }
  if (m.includes("mdf")) {
    notes.push("MDF produces heavy smoke and can flare; ensure strong extraction.");
  }
  if (m.includes("metal") || m.includes("steel") || m.includes("aluminum") || m.includes("brass")) {
    notes.push(
      "Bare metal marking needs a fiber/MOPA source or a marking spray; a diode/CO2 laser will not mark it directly."
    );
  }
  if (m.includes("foam") || m.includes("felt") || m.includes("cork")) {
    notes.push("Highly flammable and fast-igniting — watch the job continuously.");
  }
  return notes;
}

/** Fixed guidance appended to any generated design/job output. */
export const OUTPUT_SAFETY_FOOTER =
  "Settings are STARTING POINTS, not guarantees. Verify on scrap of the same material, " +
  "confirm focus and air assist, ensure extraction is running, and never leave the machine unattended.";
