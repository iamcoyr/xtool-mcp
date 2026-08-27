/**
 * Epilog-specific SVG serializer.
 *
 * Epilog's colour_filter is the primary mechanism for mapping artwork layers
 * to laser processes — different colours target different processes. This module
 * assigns canonical colours to each operation type and emits an SVG where:
 *   - cut shapes:    stroke #FF0000 (red), no fill
 *   - score shapes:  stroke #0000FF (blue), no fill
 *   - engrave shapes: fill #000000 (black), no stroke
 *
 * The returned colorMap tells callers which colour maps to which operation so
 * the settings builder and SVG always agree — callers use colorMap entries
 * to build color_filter entries for each process.
 *
 * We build on top of the kernel's shapeToPathD for geometry, so our path
 * generation stays consistent with the rest of the toolchain.
 */

import { type Design, type Shape, shapeToPathD } from "@laser-mcp/kernel/design";

// ── Canonical Epilog colour assignments ─────────────────────────────────────
// These match the Epilog convention used in their own documentation and are
// stable — don't change them without updating all color_filter references.

export const EPILOG_COLORS = {
  cut: "#FF0000",
  score: "#0000FF",
  engrave: "#000000",
} as const;

export type EpilogOpColor = (typeof EPILOG_COLORS)[keyof typeof EPILOG_COLORS];

// colorByOp: when true (default), each op type gets a distinct colour.
// The colorMap records which colour was assigned to which operation type.

export interface DesignToEpilogSvgResult {
  svg: string;
  /** Maps operation types to their SVG color, e.g. { cut: "#FF0000", ... } */
  colorMap: Record<string, string>;
}

function escapeXml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Render an individual shape element as an SVG string. */
function renderShape(shape: Shape, color: string, isFill: boolean): string {
  if (shape.kind === "text") {
    // Text elements use fill for colour, regardless of op type
    const fillColor = isFill ? color : "none";
    const strokeColor = isFill ? "none" : color;
    return (
      `<text x="${shape.x}" y="${shape.y}" font-size="${shape.fontSize}"` +
      ` fill="${fillColor}" stroke="${strokeColor}"` +
      ` data-op="${shape.op.type}" data-shape-id="${escapeXml(shape.id)}">` +
      `${escapeXml(shape.text)}</text>`
    );
  }

  const d = shapeToPathD(shape);
  if (!d) return "";

  const style = isFill
    ? `fill="${color}" stroke="none"`
    : `fill="none" stroke="${color}" stroke-width="0.1"`;

  return (
    `<path d="${escapeXml(d)}" ${style}` +
    ` data-op="${shape.op.type}"` +
    ` data-power="${shape.op.power_pct}"` +
    ` data-speed="${shape.op.speed_mm_s}"` +
    ` data-passes="${shape.op.passes}"` +
    `${shape.op.dpi != null ? ` data-dpi="${shape.op.dpi}"` : ""}` +
    ` data-shape-id="${escapeXml(shape.id)}"/>`
  );
}

/**
 * Convert a Design to an Epilog-compatible SVG.
 *
 * Each operation type (cut / score / engrave) is rendered in its canonical
 * colour so Epilog's `color_filter` can target individual process layers.
 * The `colorMap` return value documents the colour ↔ operation mapping and
 * should be used when building the corresponding `color_filter` entries in
 * the settings JSON.
 *
 * @param design - The neutral Design IR.
 * @param opts.colorByOp - When true (default), use the canonical per-op colours.
 *   Pass false to fall back to a single colour (not recommended for multi-process jobs).
 */
export function designToEpilogSvg(
  design: Design,
  opts?: { colorByOp?: boolean }
): DesignToEpilogSvgResult {
  const colorByOp = opts?.colorByOp ?? true;

  // Track which operation types actually appear in the design
  const colorMap: Record<string, string> = {};

  const parts: string[] = [];
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg"` +
    ` width="${design.widthMm}mm"` +
    ` height="${design.heightMm}mm"` +
    ` viewBox="0 0 ${design.widthMm} ${design.heightMm}">`
  );

  if (design.meta?.title) {
    parts.push(`<title>${escapeXml(design.meta.title)}</title>`);
  }

  // Epilog recommends grouping by layer/colour so the colour filter works
  // cleanly. We group by operation type.
  if (colorByOp) {
    const opTypes: Array<"cut" | "score" | "engrave"> = ["cut", "score", "engrave"];

    for (const opType of opTypes) {
      const shapes = design.shapes.filter((s) => s.op.type === opType);
      if (shapes.length === 0) continue;

      const color = EPILOG_COLORS[opType];
      colorMap[opType] = color;

      const isFill = opType === "engrave";
      parts.push(`<g id="layer-${opType}" data-epilog-color="${color}">`);
      for (const shape of shapes) {
        const elem = renderShape(shape, color, isFill);
        if (elem) parts.push(`  ${elem}`);
      }
      parts.push(`</g>`);
    }
  } else {
    // No colour separation — all shapes in one colour (cut red by convention)
    const fallbackColor = EPILOG_COLORS.cut;
    colorMap["all"] = fallbackColor;
    for (const shape of design.shapes) {
      const isFill = shape.op.type === "engrave";
      const elem = renderShape(shape, fallbackColor, isFill);
      if (elem) parts.push(elem);
    }
  }

  parts.push(`</svg>`);

  return {
    svg: parts.join("\n"),
    colorMap,
  };
}
