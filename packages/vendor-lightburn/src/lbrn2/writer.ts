/**
 * Dependency-free .lbrn2 XML writer.
 *
 * The .lbrn2 format is community-reverse-engineered from nuCarve tooling and
 * LightBurn forum analysis. It is NOT officially documented by LightBurn
 * Software LLC. Always verify generated files in LightBurn's preview pane
 * before running a laser job.
 *
 * Key format facts (all verified):
 *  - CutSetting properties are child elements <name Value="x"/>, NOT attributes.
 *  - speed is always in mm/sec (LightBurn shows mm/min in the UI but stores mm/sec).
 *  - XForm translation positions the CENTER of Rect/Ellipse shapes.
 *  - runBlower has an inverse default: absent = ON; only emit when turning OFF.
 *  - VertList/PrimList encoding is strictly positional; whitespace matters.
 *  - Never put XML comments before <Thumbnail> — it crashes LightBurn.
 */

import type {
  Design,
  Shape,
  RectShape,
  EllipseShape,
  LineShape,
  PolyShape,
  PathShape,
  TextShape,
} from "@laser-mcp/kernel/design";

// ---------------------------------------------------------------------------
// Public API types
// ---------------------------------------------------------------------------

export interface LbrnLayer {
  index: number;
  name: string;
  type: "Cut" | "Scan" | "Offset" | "ScanImage" | "Tool";
  speed_mm_s: number;
  maxPower_pct: number;
  minPower_pct?: number;
  numPasses?: number;
  interval_mm?: number;
  dpi?: number;
  airAssist?: boolean;
  kerf_mm?: number;
  bidir?: boolean;
  angle_deg?: number;
  priority?: number;
}

export interface BuildLbrnOptions {
  design: Design;
  materialHeight_mm?: number;
  notes?: string;
  appVersion?: string;
  /** Whether to emit a placeholder thumbnail (default false — omit is cleaner). */
  thumbnail?: boolean;
}

export interface BuildLbrnResult {
  xml: string;
  filename: string;
  layers: LbrnLayer[];
  warnings: string[];
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

/** Round to 4 decimal places and avoid -0. */
function r4(v: number): string {
  const rounded = Math.round(v * 10000) / 10000;
  if (Object.is(rounded, -0)) return "0";
  // Trim trailing zeros but keep at least one decimal for floats that need it
  const s = rounded.toFixed(4);
  return s.replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
}

/** Minimal XML escaping for attribute and element text values. */
function escXml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/** Emit a CutSetting child element: <name Value="val"/> */
function prop(name: string, value: string | number | boolean): string {
  const v = typeof value === "boolean" ? (value ? "1" : "0") : String(value);
  return `    <${name} Value="${escXml(v)}"/>`;
}

// ---------------------------------------------------------------------------
// Layer / op grouping
// ---------------------------------------------------------------------------

/** Stable op signature used to group identical ops into one layer. */
function opKey(op: Shape["op"]): string {
  return JSON.stringify({
    type: op.type,
    power_pct: op.power_pct,
    speed_mm_s: op.speed_mm_s,
    passes: op.passes,
    dpi: op.dpi ?? null,
  });
}

interface LayerGroup {
  key: string;
  op: Shape["op"];
  shapes: Shape[];
}

/** Group shapes by identical op params, respecting the 30-layer limit. */
function groupByOp(shapes: Shape[], warnings: string[]): LayerGroup[] {
  const map = new Map<string, LayerGroup>();
  const order: string[] = [];

  for (const shape of shapes) {
    const key = opKey(shape.op);
    let group = map.get(key);
    if (!group) {
      group = { key, op: shape.op, shapes: [] };
      map.set(key, group);
      order.push(key);
    }
    group.shapes.push(shape);
  }

  const groups = order.map((k) => map.get(k)!);

  // LightBurn enforces a 30-layer limit
  if (groups.length > 30) {
    warnings.push(
      `Design has ${groups.length} distinct op signatures but LightBurn supports at most 30 layers. ` +
        `Excess layers (indices 30+) were merged into layer 29.`
    );
    const excess = groups.splice(30);
    const last = groups[29]!;
    for (const g of excess) {
      last.shapes.push(...g.shapes);
    }
  }

  return groups;
}

/** Map OpType to LightBurn CutSetting type. */
function lbType(opType: Shape["op"]["type"]): LbrnLayer["type"] {
  return opType === "engrave" ? "Scan" : "Cut";
}

// ---------------------------------------------------------------------------
// CutSetting XML
// ---------------------------------------------------------------------------

function buildCutSetting(layer: LbrnLayer): string {
  const lines: string[] = [];
  lines.push(`  <CutSetting type="${layer.type}">`);
  lines.push(prop("index", layer.index));
  lines.push(prop("name", layer.name));
  lines.push(prop("priority", layer.priority ?? 0));
  lines.push(prop("speed", r4(layer.speed_mm_s)));
  lines.push(prop("maxPower", r4(layer.maxPower_pct)));
  lines.push(prop("minPower", r4(layer.minPower_pct ?? layer.maxPower_pct)));
  lines.push(prop("numPasses", layer.numPasses ?? 1));

  if (layer.kerf_mm !== undefined) {
    lines.push(prop("kerf", r4(layer.kerf_mm)));
  }

  // runBlower quirk: absent means ON; only emit when explicitly turning OFF.
  if (layer.airAssist === false) {
    lines.push(prop("runBlower", "0"));
  }

  if (layer.type === "Scan") {
    // DPI → interval: interval = 25.4 / DPI
    const interval =
      layer.interval_mm !== undefined
        ? layer.interval_mm
        : layer.dpi !== undefined
          ? 25.4 / layer.dpi
          : 0.1; // default 254 DPI
    lines.push(prop("interval", r4(interval)));
    lines.push(prop("bidir", (layer.bidir ?? true) ? 1 : 0));
    if (layer.angle_deg !== undefined) {
      lines.push(prop("angle", r4(layer.angle_deg)));
    }
  }

  lines.push(`  </CutSetting>`);
  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// XForm
// ---------------------------------------------------------------------------

/**
 * Affine matrix format: "a b c d e f" representing [[a c e],[b d f],[0 0 1]].
 * Identity: "1 0 0 1 0 0".
 * Pure translation: "1 0 0 1 tx ty".
 */
function xform(tx: number, ty: number): string {
  return `1 0 0 1 ${r4(tx)} ${r4(ty)}`;
}

// ---------------------------------------------------------------------------
// VertList / PrimList encoding
// ---------------------------------------------------------------------------

/**
 * A vertex in the VertList encoding.
 * c0 = entry/left handle (cubic bezier arriving at this point).
 * c1 = exit/right handle (cubic bezier leaving this point).
 * smooth = smooth node flag ("S" suffix).
 */
interface Vertex {
  x: number;
  y: number;
  c0x?: number;
  c0y?: number;
  c1x?: number;
  c1y?: number;
  smooth?: boolean;
}

interface Primitive {
  type: "L" | "B";
  start: number;
  end: number;
}

/**
 * Encode a vertex to the compact VertList format.
 *
 * Grammar: V{x} {y}{ctrl}
 * - Exactly ONE space between x and y.
 * - No space between y and ctrl tokens.
 * - Straight-line vertex convention: c0x{f}c1x{f} (y omitted when zero).
 * - Bezier vertex: c0x{f}c0y{f}c1x{f}c1y{f} with optional S suffix.
 */
function encodeVertex(v: Vertex): string {
  let s = `V${r4(v.x)} ${r4(v.y)}`;

  if (v.c0x !== undefined || v.c1x !== undefined) {
    const c0x = v.c0x ?? 0;
    const c0y = v.c0y ?? 0;
    const c1x = v.c1x ?? 0;
    const c1y = v.c1y ?? 0;

    const isBezier = v.c0y !== undefined || v.c1y !== undefined;

    if (isBezier) {
      // Full bezier handles
      s += `c0x${r4(c0x)}c0y${r4(c0y)}c1x${r4(c1x)}c1y${r4(c1y)}`;
    } else {
      // Straight-line convention: only x components needed (y=0 is implicit)
      s += `c0x${r4(c0x)}c1x${r4(c1x)}`;
    }
  }

  if (v.smooth) s += "S";
  return s;
}

function buildVertList(verts: Vertex[]): string {
  return verts.map(encodeVertex).join("");
}

function buildPrimList(prims: Primitive[]): string {
  return prims.map((p) => `${p.type}${p.start} ${p.end}`).join("");
}

// ---------------------------------------------------------------------------
// Straight-line path vertex helpers
// ---------------------------------------------------------------------------

/** Straight-line vertex (the c0x0c1x0 convention for non-bezier points). */
function lineVertex(x: number, y: number): Vertex {
  return { x, y, c0x: 0, c1x: 0 };
}

/** Build vertices + primitives for a closed straight-line polygon. */
function closedPolyVertsPrims(
  points: Array<[number, number]>
): { verts: Vertex[]; prims: Primitive[] } {
  const verts: Vertex[] = points.map(([x, y]) => lineVertex(x, y));
  const prims: Primitive[] = [];
  for (let i = 0; i < verts.length; i++) {
    prims.push({ type: "L", start: i, end: (i + 1) % verts.length });
  }
  return { verts, prims };
}

/** Build vertices + primitives for an open polyline. */
function openPolyVertsPrims(
  points: Array<[number, number]>
): { verts: Vertex[]; prims: Primitive[] } {
  const verts: Vertex[] = points.map(([x, y]) => lineVertex(x, y));
  const prims: Primitive[] = [];
  for (let i = 0; i + 1 < verts.length; i++) {
    prims.push({ type: "L", start: i, end: i + 1 });
  }
  return { verts, prims };
}

// ---------------------------------------------------------------------------
// SVG path parser → VertList/PrimList
// ---------------------------------------------------------------------------

/**
 * Parse an SVG path `d` string into vertices and primitives.
 * Supports: M/m L/l H/h V/v C/c S/s Q/q Z/z
 * Q is converted to cubic via midpoint formula.
 * S reflects the previous C handle (as per SVG spec).
 * A/a (elliptical arc) is approximated as a sequence of line segments
 * and a warning is added.
 */
function parseSvgPath(
  d: string,
  warnings: string[]
): { verts: Vertex[]; prims: Primitive[]; closed: boolean } {
  // Tokenise: split on command letters, keeping the letter
  const tokens = d.trim().match(/[MLHVCSQTAZmlhvcsqtaz]|[+-]?\d*\.?\d+(?:e[+-]?\d+)?/gi) ?? [];

  const verts: Vertex[] = [];
  const prims: Primitive[] = [];
  let closed = false;

  // Current pen position
  let cx = 0;
  let cy = 0;
  // Start-of-subpath position (for Z)
  let sx = 0;
  let sy = 0;
  // Last control point for S/T reflection
  let lastCp: { x: number; y: number } | null = null;
  let lastCmd = "";

  let i = 0;

  function nextNum(): number {
    while (i < tokens.length && !/^[+-]?\d/.test(tokens[i]!)) i++;
    const v = parseFloat(tokens[i++]!);
    return isNaN(v) ? 0 : v;
  }

  function peekIsNum(): boolean {
    return i < tokens.length && /^[+-]?\d/.test(tokens[i]!);
  }

  function addLineVertex(x: number, y: number): number {
    verts.push(lineVertex(x, y));
    return verts.length - 1;
  }

  function ensureCurrentVertex(): number {
    if (verts.length === 0) {
      return addLineVertex(cx, cy);
    }
    // Check if last vertex matches current position
    const last = verts[verts.length - 1]!;
    if (Math.abs(last.x - cx) < 1e-6 && Math.abs(last.y - cy) < 1e-6) {
      return verts.length - 1;
    }
    return addLineVertex(cx, cy);
  }

  while (i < tokens.length) {
    const cmd = tokens[i++]!;
    if (!/[a-zA-Z]/.test(cmd)) {
      // Bare number — implicit command (L or M repeat)
      i--;
    }
    const abs = cmd === cmd.toUpperCase();
    const letter = cmd.toUpperCase();

    do {
      switch (letter) {
        case "M": {
          const nx = abs ? nextNum() : cx + nextNum();
          const ny = abs ? nextNum() : cy + nextNum();
          cx = nx; cy = ny; sx = cx; sy = cy;
          // M moves pen; add vertex only if not the very first or if there are prims
          if (verts.length === 0) {
            addLineVertex(cx, cy);
          } else {
            addLineVertex(cx, cy);
          }
          lastCmd = "M";
          lastCp = null;
          break;
        }
        case "L": {
          const fromIdx = ensureCurrentVertex();
          const nx = abs ? nextNum() : cx + nextNum();
          const ny = abs ? nextNum() : cy + nextNum();
          cx = nx; cy = ny;
          const toIdx = addLineVertex(cx, cy);
          prims.push({ type: "L", start: fromIdx, end: toIdx });
          lastCmd = "L";
          lastCp = null;
          break;
        }
        case "H": {
          const fromIdx = ensureCurrentVertex();
          const nx = abs ? nextNum() : cx + nextNum();
          // cy unchanged for horizontal line
          cx = nx;
          const toIdx = addLineVertex(cx, cy);
          prims.push({ type: "L", start: fromIdx, end: toIdx });
          lastCmd = "H";
          lastCp = null;
          break;
        }
        case "V": {
          const fromIdx = ensureCurrentVertex();
          const ny = abs ? nextNum() : cy + nextNum();
          cy = ny;
          const toIdx = addLineVertex(cx, cy);
          prims.push({ type: "L", start: fromIdx, end: toIdx });
          lastCmd = "V";
          lastCp = null;
          break;
        }
        case "C": {
          // Cubic bezier: C cp1x cp1y cp2x cp2y x y
          const cp1x = abs ? nextNum() : cx + nextNum();
          const cp1y = abs ? nextNum() : cy + nextNum();
          const cp2x = abs ? nextNum() : cx + nextNum();
          const cp2y = abs ? nextNum() : cy + nextNum();
          const nx = abs ? nextNum() : cx + nextNum();
          const ny = abs ? nextNum() : cy + nextNum();

          const fromIdx = ensureCurrentVertex();
          const fromVert = verts[fromIdx]!;
          // c1 of start vertex = exit handle (cp1)
          fromVert.c1x = cp1x;
          fromVert.c1y = cp1y;
          // c0 of end vertex = entry handle (cp2)
          cx = nx; cy = ny;
          verts.push({ x: cx, y: cy, c0x: cp2x, c0y: cp2y });
          const toIdx = verts.length - 1;
          prims.push({ type: "B", start: fromIdx, end: toIdx });
          lastCp = { x: cp2x, y: cp2y };
          lastCmd = "C";
          break;
        }
        case "S": {
          // Smooth cubic: reflect last C's cp2 to get cp1
          let cp1x: number, cp1y: number;
          if (lastCmd === "C" || lastCmd === "S") {
            // Reflect last control point through current point
            cp1x = 2 * cx - (lastCp?.x ?? cx);
            cp1y = 2 * cy - (lastCp?.y ?? cy);
          } else {
            cp1x = cx; cp1y = cy;
          }
          const cp2x = abs ? nextNum() : cx + nextNum();
          const cp2y = abs ? nextNum() : cy + nextNum();
          const nx = abs ? nextNum() : cx + nextNum();
          const ny = abs ? nextNum() : cy + nextNum();

          const fromIdx = ensureCurrentVertex();
          const fromVert = verts[fromIdx]!;
          fromVert.c1x = cp1x;
          fromVert.c1y = cp1y;
          cx = nx; cy = ny;
          verts.push({ x: cx, y: cy, c0x: cp2x, c0y: cp2y });
          const toIdx = verts.length - 1;
          prims.push({ type: "B", start: fromIdx, end: toIdx });
          lastCp = { x: cp2x, y: cp2y };
          lastCmd = "S";
          break;
        }
        case "Q": {
          // Quadratic → cubic: P1 = start + 2/3*(Q_cp - start), P2 = end + 2/3*(Q_cp - end)
          const qcpx = abs ? nextNum() : cx + nextNum();
          const qcpy = abs ? nextNum() : cy + nextNum();
          const nx = abs ? nextNum() : cx + nextNum();
          const ny = abs ? nextNum() : cy + nextNum();

          const cp1x = cx + (2 / 3) * (qcpx - cx);
          const cp1y = cy + (2 / 3) * (qcpy - cy);
          const cp2x = nx + (2 / 3) * (qcpx - nx);
          const cp2y = ny + (2 / 3) * (qcpy - ny);

          const fromIdx = ensureCurrentVertex();
          const fromVert = verts[fromIdx]!;
          fromVert.c1x = cp1x;
          fromVert.c1y = cp1y;
          cx = nx; cy = ny;
          verts.push({ x: cx, y: cy, c0x: cp2x, c0y: cp2y });
          const toIdx = verts.length - 1;
          prims.push({ type: "B", start: fromIdx, end: toIdx });
          lastCp = { x: qcpx, y: qcpy };
          lastCmd = "Q";
          break;
        }
        case "T": {
          // Smooth quadratic — reflect Q control point
          let qcpx: number, qcpy: number;
          if (lastCmd === "Q" || lastCmd === "T") {
            qcpx = 2 * cx - (lastCp?.x ?? cx);
            qcpy = 2 * cy - (lastCp?.y ?? cy);
          } else {
            qcpx = cx; qcpy = cy;
          }
          const nx = abs ? nextNum() : cx + nextNum();
          const ny = abs ? nextNum() : cy + nextNum();

          const cp1x = cx + (2 / 3) * (qcpx - cx);
          const cp1y = cy + (2 / 3) * (qcpy - cy);
          const cp2x = nx + (2 / 3) * (qcpx - nx);
          const cp2y = ny + (2 / 3) * (qcpy - ny);

          const fromIdx = ensureCurrentVertex();
          const fromVert = verts[fromIdx]!;
          fromVert.c1x = cp1x;
          fromVert.c1y = cp1y;
          cx = nx; cy = ny;
          verts.push({ x: cx, y: cy, c0x: cp2x, c0y: cp2y });
          const toIdx = verts.length - 1;
          prims.push({ type: "B", start: fromIdx, end: toIdx });
          lastCp = { x: qcpx, y: qcpy };
          lastCmd = "T";
          break;
        }
        case "A": {
          // Elliptical arc — approximate with line segments (4 subdivisions per arc)
          const rx = Math.abs(nextNum());
          const ry = Math.abs(nextNum());
          const xRot = nextNum();
          const largeArc = nextNum() !== 0;
          const sweep = nextNum() !== 0;
          const nx = abs ? nextNum() : cx + nextNum();
          const ny = abs ? nextNum() : cy + nextNum();

          warnings.push(
            `SVG arc (A) command approximated as line segments. For precise output, convert arcs to cubic beziers in your SVG source.`
          );
          const segs = arcToLines(cx, cy, rx, ry, xRot, largeArc, sweep, nx, ny);
          for (const [px, py] of segs) {
            const fromIdx = ensureCurrentVertex();
            cx = px; cy = py;
            const toIdx = addLineVertex(cx, cy);
            prims.push({ type: "L", start: fromIdx, end: toIdx });
          }
          lastCmd = "A";
          lastCp = null;
          break;
        }
        case "Z": {
          // Close path back to subpath start
          if (verts.length > 0) {
            const lastVert = verts[verts.length - 1]!;
            if (Math.abs(lastVert.x - sx) > 1e-6 || Math.abs(lastVert.y - sy) > 1e-6) {
              const fromIdx = verts.length - 1;
              const toIdx = (() => {
                // Find the M vertex at subpath start
                for (let j = 0; j < verts.length; j++) {
                  const v = verts[j]!;
                  if (Math.abs(v.x - sx) < 1e-6 && Math.abs(v.y - sy) < 1e-6) return j;
                }
                return 0;
              })();
              prims.push({ type: "L", start: fromIdx, end: toIdx });
            } else {
              // Already at start; connect last prim to index 0 (or subpath M)
              const fromIdx = verts.length - 1;
              prims.push({ type: "L", start: fromIdx, end: 0 });
            }
          }
          cx = sx; cy = sy;
          closed = true;
          lastCmd = "Z";
          lastCp = null;
          break;
        }
        default:
          // Unknown command — skip
          break;
      }
    } while (peekIsNum() && letter !== "Z" && letter !== "M");
  }

  return { verts, prims, closed };
}

/**
 * Approximate an SVG elliptical arc with line segment endpoints.
 * Returns points to visit (not including start).
 */
function arcToLines(
  x1: number, y1: number,
  rx: number, ry: number,
  xRotDeg: number,
  largeArc: boolean,
  sweep: boolean,
  x2: number, y2: number
): Array<[number, number]> {
  const points: Array<[number, number]> = [];
  const SEGS = 8;

  if (rx === 0 || ry === 0) {
    points.push([x2, y2]);
    return points;
  }

  // Endpoint to center parameterization (SVG spec F.6.5)
  const phi = (xRotDeg * Math.PI) / 180;
  const cosPhi = Math.cos(phi);
  const sinPhi = Math.sin(phi);

  const dx2 = (x1 - x2) / 2;
  const dy2 = (y1 - y2) / 2;
  const x1p = cosPhi * dx2 + sinPhi * dy2;
  const y1p = -sinPhi * dx2 + cosPhi * dy2;

  let rx2 = rx * rx;
  let ry2 = ry * ry;
  const x1p2 = x1p * x1p;
  const y1p2 = y1p * y1p;

  // Ensure radii are large enough
  const lambda = x1p2 / rx2 + y1p2 / ry2;
  if (lambda > 1) {
    const sqrtLambda = Math.sqrt(lambda);
    rx *= sqrtLambda; ry *= sqrtLambda;
    rx2 = rx * rx; ry2 = ry * ry;
  }

  const sign = largeArc !== sweep ? 1 : -1;
  const sq = Math.max(
    0,
    (rx2 * ry2 - rx2 * y1p2 - ry2 * x1p2) / (rx2 * y1p2 + ry2 * x1p2)
  );
  const coef = sign * Math.sqrt(sq);

  const cxp = coef * (rx * y1p) / ry;
  const cyp = coef * -(ry * x1p) / rx;

  const cx = cosPhi * cxp - sinPhi * cyp + (x1 + x2) / 2;
  const cy = sinPhi * cxp + cosPhi * cyp + (y1 + y2) / 2;

  const ux = (x1p - cxp) / rx;
  const uy = (y1p - cyp) / ry;
  const vx = (-x1p - cxp) / rx;
  const vy = (-y1p - cyp) / ry;

  const startAngle = Math.atan2(uy, ux);
  let dAngle = Math.atan2(vy, vx) - startAngle;

  if (!sweep && dAngle > 0) dAngle -= 2 * Math.PI;
  if (sweep && dAngle < 0) dAngle += 2 * Math.PI;

  for (let seg = 1; seg <= SEGS; seg++) {
    const t = startAngle + (seg / SEGS) * dAngle;
    const px = cosPhi * rx * Math.cos(t) - sinPhi * ry * Math.sin(t) + cx;
    const py = sinPhi * rx * Math.cos(t) + cosPhi * ry * Math.sin(t) + cy;
    points.push([px, py]);
  }

  return points;
}

// ---------------------------------------------------------------------------
// Shape serializers
// ---------------------------------------------------------------------------

function serializeRect(shape: RectShape, layerIdx: number): string {
  const { x, y, width, height } = shape;
  // XForm translation is the CENTER of the rectangle
  const centerX = x + width / 2;
  const centerY = y + height / 2;
  const cr = shape.rx !== undefined ? r4(shape.rx) : "0";
  const lines: string[] = [];
  lines.push(
    `  <Shape Type="Rect" CutIndex="${layerIdx}" W="${r4(width)}" H="${r4(height)}" Cr="${cr}">`
  );
  lines.push(`    <XForm>${xform(centerX, centerY)}</XForm>`);
  lines.push(`  </Shape>`);
  return lines.join("\n");
}

function serializeEllipse(shape: EllipseShape, layerIdx: number): string {
  // XForm translation = center of ellipse
  const lines: string[] = [];
  lines.push(
    `  <Shape Type="Ellipse" CutIndex="${layerIdx}" Rx="${r4(shape.rx)}" Ry="${r4(shape.ry)}">`
  );
  lines.push(`    <XForm>${xform(shape.cx, shape.cy)}</XForm>`);
  lines.push(`  </Shape>`);
  return lines.join("\n");
}

function serializePath(
  verts: Vertex[],
  prims: Primitive[],
  layerIdx: number,
  offsetX = 0,
  offsetY = 0
): string {
  const vertList = buildVertList(verts);
  const primList = buildPrimList(prims);
  const lines: string[] = [];
  lines.push(
    `  <Shape Type="Path" CutIndex="${layerIdx}" VertID="${verts.length}" PrimID="${prims.length}">`
  );
  lines.push(`    <XForm>${xform(offsetX, offsetY)}</XForm>`);
  lines.push(`    <VertList>${vertList}</VertList>`);
  lines.push(`    <PrimList>${primList}</PrimList>`);
  lines.push(`  </Shape>`);
  return lines.join("\n");
}

function serializeLine(shape: LineShape, layerIdx: number): string {
  const verts: Vertex[] = [
    lineVertex(shape.x1, shape.y1),
    lineVertex(shape.x2, shape.y2),
  ];
  const prims: Primitive[] = [{ type: "L", start: 0, end: 1 }];
  return serializePath(verts, prims, layerIdx);
}

function serializePoly(
  shape: PolyShape,
  layerIdx: number,
  warnings: string[]
): string {
  if (shape.points.length === 0) return "";
  const isClosed = shape.kind === "polygon";
  if (isClosed) {
    const { verts, prims } = closedPolyVertsPrims(shape.points);
    return serializePath(verts, prims, layerIdx);
  } else {
    const { verts, prims } = openPolyVertsPrims(shape.points);
    return serializePath(verts, prims, layerIdx);
  }
}

function serializePathShape(
  shape: PathShape,
  layerIdx: number,
  layerType: LbrnLayer["type"],
  warnings: string[]
): string {
  const { verts, prims, closed } = parseSvgPath(shape.d, warnings);

  // Warn if a fill/Scan layer has an unclosed path (LightBurn silently drops it)
  if (layerType === "Scan" && !closed) {
    warnings.push(
      `Shape "${shape.id}" is assigned to a Scan (fill) layer but its path is not closed. ` +
        `LightBurn will silently drop this shape. Close the path or change it to a Cut layer.`
    );
  }

  if (verts.length === 0) return "";
  return serializePath(verts, prims, layerIdx);
}

function serializeText(shape: TextShape, layerIdx: number): string {
  const lines: string[] = [];
  // HasBackupPath="0" is mandatory since we do not emit font outlines.
  // Without it LightBurn expects an embedded path backup and may display garbage.
  lines.push(
    `  <Shape Type="Text" CutIndex="${layerIdx}" Font="Arial" Str="${escXml(shape.text)}" ` +
      `H="${r4(shape.fontSize)}" Bold="0" Italic="0" HasBackupPath="0">`
  );
  // XForm positions the baseline start (x, y)
  lines.push(`    <XForm>${xform(shape.x, shape.y)}</XForm>`);
  lines.push(`  </Shape>`);
  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// Main serializer
// ---------------------------------------------------------------------------

/**
 * Serialize a shape to .lbrn2 XML.
 * Returns empty string if the shape produces no output (e.g. empty path).
 */
function serializeShape(
  shape: Shape,
  layerIdx: number,
  layerType: LbrnLayer["type"],
  warnings: string[]
): string {
  switch (shape.kind) {
    case "rect":
      return serializeRect(shape, layerIdx);
    case "ellipse":
      return serializeEllipse(shape, layerIdx);
    case "line":
      return serializeLine(shape, layerIdx);
    case "polyline":
    case "polygon":
      return serializePoly(shape, layerIdx, warnings);
    case "path":
      return serializePathShape(shape, layerIdx, layerType, warnings);
    case "text":
      return serializeText(shape, layerIdx);
  }
}

// ---------------------------------------------------------------------------
// Tiny 1x1 transparent PNG as placeholder thumbnail (base64, no data: prefix)
// ---------------------------------------------------------------------------
// This is a minimal valid 1x1 transparent PNG (68 bytes).
// We use it rather than a generated 250x250 because we have no image dep.
const PLACEHOLDER_PNG_B64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

// ---------------------------------------------------------------------------
// buildLbrn2
// ---------------------------------------------------------------------------

export function buildLbrn2(options: BuildLbrnOptions): BuildLbrnResult {
  const { design, materialHeight_mm = 0, notes, appVersion = "1.7.03", thumbnail = false } = options;
  const warnings: string[] = [];

  // Group shapes into layers
  const groups = groupByOp(design.shapes, warnings);

  // Build layer descriptors
  const layers: LbrnLayer[] = groups.map((g, idx) => {
    const lt = lbType(g.op.type);
    const layer: LbrnLayer = {
      index: idx,
      name: `${g.op.type} L${idx}`,
      type: lt,
      speed_mm_s: Math.max(0.1, g.op.speed_mm_s),
      maxPower_pct: Math.min(100, Math.max(0, g.op.power_pct)),
      minPower_pct: Math.min(100, Math.max(0, g.op.power_pct)),
      numPasses: Math.max(1, Math.round(g.op.passes)),
      priority: idx,
    };
    if (lt === "Scan") {
      layer.dpi = g.op.dpi ?? 254;
      layer.interval_mm = 25.4 / (layer.dpi);
      layer.bidir = true;
    }
    return layer;
  });

  // Validate: warn on unclosed paths on Scan layers early
  // (the per-shape serializer also warns; this is a pre-flight check)
  // Actual shape-level warning is emitted in serializePathShape.

  // Serialize shapes grouped by layer
  const shapeXmlByLayer: Map<number, string[]> = new Map();
  for (const layer of layers) {
    shapeXmlByLayer.set(layer.index, []);
  }
  for (const [groupIdx, group] of groups.entries()) {
    const layer = layers[groupIdx]!;
    const shapeList = shapeXmlByLayer.get(groupIdx)!;
    for (const shape of group.shapes) {
      const xml = serializeShape(shape, groupIdx, layer.type, warnings);
      if (xml) shapeList.push(xml);
    }
  }

  // Build XML
  const lines: string[] = [];
  lines.push(`<?xml version="1.0" encoding="UTF-8"?>`);
  // Root element — MirrorX/MirrorY=False so origin is top-left; no mirror math needed
  lines.push(
    `<LightBurnProject AppVersion="${escXml(appVersion)}" FormatVersion="1" ` +
      `MaterialHeight="${r4(materialHeight_mm)}" MirrorX="False" MirrorY="False">`
  );

  // CutSettings
  for (const layer of layers) {
    lines.push(buildCutSetting(layer));
  }

  // All shapes (flat list — no grouping wrapper needed for flat designs)
  for (const [, shapeList] of shapeXmlByLayer) {
    for (const s of shapeList) {
      lines.push(s);
    }
  }

  // Thumbnail MUST come before any XML comment (LightBurn bug: comment before thumbnail crashes)
  if (thumbnail) {
    lines.push(`  <Thumbnail Source="${PLACEHOLDER_PNG_B64}"/>`);
  }

  // Notes (after thumbnail to avoid the crash)
  if (notes) {
    lines.push(`  <Notes ShowOnLoad="0" Notes="${escXml(notes)}"/>`);
  }

  lines.push(`</LightBurnProject>`);

  const xml = lines.join("\n");

  // Derive filename from design meta or fallback
  const title = design.meta?.title ?? "design";
  const safeName = title.replace(/[^\w\-. ]/g, "_").replace(/\s+/g, "_").slice(0, 60);
  const filename = `${safeName}.lbrn2`;

  return { xml, filename, layers, warnings };
}
