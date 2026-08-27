/**
 * Vendor pack registry.
 *
 * Holds the registered packs and provides vendor-aware lookups across all of
 * them. Every machine / setting / guide it returns is stamped with the id of the
 * pack it came from, so callers can always attribute a fact to a vendor.
 */
import type {
  Guide,
  Machine,
  MaterialSetting,
  TroubleshootingItem,
  VendorPack
} from "./types.js";

export interface Registry {
  packs: VendorPack[];
  vendorIds: string[];
  getPack(vendorId: string): VendorPack | undefined;
  machines(vendorId?: string): Machine[];
  materials(vendorId?: string): MaterialSetting[];
  guides(vendorId?: string): Guide[];
  troubleshooting(vendorId?: string): TroubleshootingItem[];
  /** Resolve a machine by id, `vendor:id`, or display name. */
  getMachine(idOrName: string, vendorId?: string): Machine | undefined;
  getGuide(id: string): Guide | undefined;
}

export function createRegistry(packs: VendorPack[]): Registry {
  const seen = new Set<string>();
  for (const p of packs) {
    if (seen.has(p.id)) throw new Error(`Duplicate vendor pack id: "${p.id}"`);
    seen.add(p.id);
  }

  // Stamp vendor ownership once, up front.
  const allMachines: Machine[] = [];
  const allMaterials: MaterialSetting[] = [];
  const allGuides: Guide[] = [];
  const allTrouble: TroubleshootingItem[] = [];

  for (const pack of packs) {
    for (const m of pack.machines ?? []) allMachines.push({ ...m, vendor: pack.id });
    for (const s of pack.materials ?? []) allMaterials.push({ ...s, vendor: pack.id });
    for (const g of pack.guides ?? []) allGuides.push({ ...g, vendor: pack.id });
    for (const t of pack.troubleshooting ?? []) allTrouble.push({ ...t, vendor: pack.id });
  }

  const byVendor = <T extends { vendor?: string }>(rows: T[], vendorId?: string): T[] =>
    vendorId ? rows.filter((r) => r.vendor === vendorId) : rows;

  return {
    packs,
    vendorIds: packs.map((p) => p.id),
    getPack: (id) => packs.find((p) => p.id === id.trim().toLowerCase()),
    machines: (v) => byVendor(allMachines, v),
    materials: (v) => byVendor(allMaterials, v),
    guides: (v) => byVendor(allGuides, v),
    troubleshooting: (v) => byVendor(allTrouble, v),
    getMachine: (idOrName, vendorId) => resolveMachine(allMachines, idOrName, vendorId),
    getGuide: (id) => {
      const q = id.trim().toLowerCase();
      return allGuides.find((g) => g.id.toLowerCase() === q || `${g.vendor}:${g.id}` === q);
    }
  };
}

// ---------------------------------------------------------------------------
// Machine resolution
// ---------------------------------------------------------------------------

/**
 * Normalize a machine label to a comparable key: drop vendor words, wattage
 * tokens, and punctuation. "xTool D1 Pro 20W" -> "d1 pro".
 */
export function machineKey(s: string): string {
  return s
    .toLowerCase()
    .replace(/\bxtool\b/g, " ")
    .replace(/\bepilog\b/g, " ")
    .replace(/\bglowforge\b/g, " ")
    .replace(/\btrotec\b/g, " ")
    .replace(/\b\d+(?:\.\d+)?\s*w\b/g, " ") // wattage tokens: 20W, 5.5w
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function idKey(id: string): string {
  return id
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function resolveMachine(
  machines: Machine[],
  idOrName: string,
  vendorId?: string
): Machine | undefined {
  const raw = idOrName.trim().toLowerCase();
  let pool = vendorId ? machines.filter((m) => m.vendor === vendorId) : machines;

  // Fully-qualified "vendor:id" always wins and also scopes the pool.
  const colon = raw.indexOf(":");
  if (colon > 0) {
    const v = raw.slice(0, colon);
    const rest = raw.slice(colon + 1);
    const scoped = machines.filter((m) => m.vendor === v);
    if (scoped.length > 0) {
      pool = scoped;
      const direct = scoped.find((m) => m.id.toLowerCase() === rest);
      if (direct) return direct;
      return resolveMachine(scoped, rest);
    }
  }

  const q = machineKey(idOrName);
  if (!q) return undefined;

  // 1) Exact match on the normalized id or display name.
  const exact = pool.find((m) => idKey(m.id) === q || machineKey(m.name) === q);
  if (exact) return exact;

  // 2) Most-specific word-boundary match, so "D1 Pro" never resolves to "D1".
  const scored = pool
    .map((m) => ({ m, k: idKey(m.id) }))
    .filter(({ k }) => q === k || q.startsWith(`${k} `) || k.startsWith(`${q} `))
    .sort((a, b) => b.k.length - a.k.length);
  if (scored[0]) return scored[0].m;

  // 3) Loose containment on the display name.
  return pool.find((m) => machineKey(m.name).includes(q));
}

/**
 * Does a settings row's `machine` field refer to this machine?
 * Rows are often labelled with a module wattage ("D1 Pro 20W"), so compare on
 * the wattage-stripped key against both the machine id and its display name.
 * Vendor must match too — a P2 setting is not an Epilog setting.
 */
export function settingMatchesMachine(setting: MaterialSetting, machine: Machine): boolean {
  if (setting.vendor && machine.vendor && setting.vendor !== machine.vendor) return false;
  const sk = machineKey(setting.machine);
  return sk === idKey(machine.id) || sk === machineKey(machine.name);
}
