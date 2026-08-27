/**
 * Light read-only inspector for .lbrn2 files.
 *
 * Uses simple string scanning / regex rather than a full XML parser, which
 * keeps this dependency-free and Worker-safe. Sufficient for reading back
 * layer settings and shape counts; not intended for full round-trip fidelity.
 */

import type { LbrnLayer } from "./writer.js";

export interface ParseLbrn2Result {
  layers: LbrnLayer[];
  shapeCount: number;
  widthMm: number | null;
  heightMm: number | null;
  warnings: string[];
}

/** Read a <Name Value="x"/> child element value from a CutSetting block. */
function readProp(block: string, name: string): string | undefined {
  const re = new RegExp(`<${name}\\s+Value="([^"]*)"`, "i");
  const m = re.exec(block);
  return m?.[1];
}

function readNum(block: string, name: string): number | undefined {
  const v = readProp(block, name);
  if (v === undefined) return undefined;
  const n = parseFloat(v);
  return isNaN(n) ? undefined : n;
}

function readInt(block: string, name: string): number | undefined {
  const v = readNum(block, name);
  return v !== undefined ? Math.round(v) : undefined;
}

/**
 * Split XML into CutSetting blocks.
 * Each block is the content between <CutSetting ...> and </CutSetting>.
 */
function extractCutSettings(xml: string): Array<{ type: string; content: string }> {
  const results: Array<{ type: string; content: string }> = [];
  const openRe = /<CutSetting\s+type="([^"]+)"/g;
  let m: RegExpExecArray | null;
  while ((m = openRe.exec(xml)) !== null) {
    const type = m[1] ?? "Cut";
    const start = m.index + m[0].length;
    const closeTag = "</CutSetting>";
    const end = xml.indexOf(closeTag, start);
    if (end === -1) continue;
    results.push({ type, content: xml.slice(start, end) });
  }
  return results;
}

/** Count all <Shape ...> elements in the XML. */
function countShapes(xml: string): number {
  const re = /<Shape\s/g;
  let count = 0;
  while (re.exec(xml) !== null) count++;
  return count;
}

/**
 * Attempt to infer canvas dimensions from shape XForms and W/H attributes.
 * This is best-effort; LightBurn doesn't store canvas size in .lbrn2.
 */
function inferDimensions(xml: string): { widthMm: number | null; heightMm: number | null } {
  let maxX = 0;
  let maxY = 0;
  let found = false;

  // Rect shapes: <Shape Type="Rect" ... W="..." H="..."> + <XForm>1 0 0 1 cx cy</XForm>
  const rectRe = /<Shape\s[^>]*Type="Rect"[^>]*W="([^"]+)"[^>]*H="([^"]+)"[^>]*>[\s\S]*?<XForm>([^<]+)<\/XForm>/g;
  let m: RegExpExecArray | null;
  while ((m = rectRe.exec(xml)) !== null) {
    const w = parseFloat(m[1] ?? "0");
    const h = parseFloat(m[2] ?? "0");
    const xfParts = (m[3] ?? "").trim().split(/\s+/);
    const cx = parseFloat(xfParts[4] ?? "0");
    const cy = parseFloat(xfParts[5] ?? "0");
    // center ± half-size
    maxX = Math.max(maxX, cx + w / 2);
    maxY = Math.max(maxY, cy + h / 2);
    found = true;
  }

  // Ellipse shapes
  const ellRe = /<Shape\s[^>]*Type="Ellipse"[^>]*Rx="([^"]+)"[^>]*Ry="([^"]+)"[^>]*>[\s\S]*?<XForm>([^<]+)<\/XForm>/g;
  while ((m = ellRe.exec(xml)) !== null) {
    const rx = parseFloat(m[1] ?? "0");
    const ry = parseFloat(m[2] ?? "0");
    const xfParts = (m[3] ?? "").trim().split(/\s+/);
    const cx = parseFloat(xfParts[4] ?? "0");
    const cy = parseFloat(xfParts[5] ?? "0");
    maxX = Math.max(maxX, cx + rx);
    maxY = Math.max(maxY, cy + ry);
    found = true;
  }

  if (!found) return { widthMm: null, heightMm: null };
  return {
    widthMm: maxX > 0 ? Math.round(maxX * 100) / 100 : null,
    heightMm: maxY > 0 ? Math.round(maxY * 100) / 100 : null,
  };
}

export function parseLbrn2(xml: string): ParseLbrn2Result {
  const warnings: string[] = [];
  const layers: LbrnLayer[] = [];

  const settings = extractCutSettings(xml);

  for (const { type, content } of settings) {
    const lbType = type as LbrnLayer["type"];
    const validTypes: LbrnLayer["type"][] = ["Cut", "Scan", "Offset", "ScanImage", "Tool"];
    if (!validTypes.includes(lbType)) {
      warnings.push(`Unknown CutSetting type "${type}" — skipped.`);
      continue;
    }

    const index = readInt(content, "index") ?? layers.length;
    const name = readProp(content, "name") ?? `Layer ${index}`;
    const speed_mm_s = readNum(content, "speed") ?? 0;
    const maxPower_pct = readNum(content, "maxPower") ?? 0;
    const minPower_pct = readNum(content, "minPower");
    const numPasses = readInt(content, "numPasses");
    const priority = readInt(content, "priority");
    const kerf_mm = readNum(content, "kerf");

    // runBlower: if <runBlower Value="0"/> is present, air assist is OFF.
    // Absent = ON (the inverse default quirk).
    const runBlowerVal = readProp(content, "runBlower");
    let airAssist: boolean | undefined;
    if (runBlowerVal === "0") {
      airAssist = false;
    } else if (runBlowerVal === "1") {
      airAssist = true;
    }
    // else absent → undefined (default ON, but we don't surface it explicitly)

    const layer: LbrnLayer = {
      index,
      name,
      type: lbType,
      speed_mm_s,
      maxPower_pct,
    };
    if (minPower_pct !== undefined) layer.minPower_pct = minPower_pct;
    if (numPasses !== undefined) layer.numPasses = numPasses;
    if (priority !== undefined) layer.priority = priority;
    if (kerf_mm !== undefined) layer.kerf_mm = kerf_mm;
    if (airAssist !== undefined) layer.airAssist = airAssist;

    if (lbType === "Scan") {
      const interval_mm = readNum(content, "interval");
      if (interval_mm !== undefined) {
        layer.interval_mm = interval_mm;
        layer.dpi = Math.round(25.4 / interval_mm);
      }
      const bidir = readProp(content, "bidir");
      if (bidir !== undefined) layer.bidir = bidir !== "0";
      const angle = readNum(content, "angle");
      if (angle !== undefined) layer.angle_deg = angle;
    }

    layers.push(layer);
  }

  // Sort by index for consistent output
  layers.sort((a, b) => a.index - b.index);

  const shapeCount = countShapes(xml);
  const { widthMm, heightMm } = inferDimensions(xml);

  return { layers, shapeCount, widthMm, heightMm, warnings };
}
