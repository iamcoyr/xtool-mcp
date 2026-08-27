/**
 * Builds the searchable knowledge corpus from the registered vendor packs.
 *
 * The same function feeds the runtime keyword/vector search AND the build-time
 * embedding script, so the index can never drift from what is searched.
 */
import type { KnowledgeChunk, TroubleshootingItem } from "./types.js";
import type { Registry } from "./registry.js";
import { tokenize } from "./text.js";

export function knowledgeChunks(registry: Registry): KnowledgeChunk[] {
  const chunks: KnowledgeChunk[] = [];

  for (const pack of registry.packs) {
    const c = pack.capabilities;
    chunks.push({
      id: `vendor:${pack.id}`,
      type: "vendor",
      vendor: pack.id,
      title: `${pack.name} — automation capabilities`,
      url: c.docs?.[0] ?? null,
      text:
        `${pack.name}: ${pack.description} Automation tier: ${c.tier}. ${c.summary} ` +
        `Writes: ${c.writes.join(", ") || "none"}. Reads: ${c.reads.join(", ") || "none"}. ` +
        `Job delivery: ${c.jobDelivery}. Vendor-sanctioned: ${c.sanctioned ? "yes" : "no"}.`
    });
  }

  for (const m of registry.machines()) {
    chunks.push({
      id: `machine:${m.vendor}:${m.id}`,
      type: "machine",
      vendor: m.vendor,
      title: m.name,
      url: m.product_url ?? null,
      text:
        `${m.name} — ${m.category} laser. Power options: ${m.laser_power_w.join(", ")}W. ` +
        `${m.work_area_mm ? `Work area ${m.work_area_mm.width}x${m.work_area_mm.height} mm. ` : ""}` +
        `${m.controller ? `Controller: ${m.controller}. ` : ""}` +
        `Software: ${m.supported_software.join(", ")}. ` +
        `Connectivity: ${m.connectivity.join(", ")}. Features: ${m.key_features.join("; ")}.`
    });
  }

  for (const g of registry.guides()) {
    chunks.push({
      id: `guide:${g.vendor}:${g.id}`,
      type: /safety/i.test(g.id) || /safety/i.test(g.title) ? "safety" : "guide",
      vendor: g.vendor,
      title: g.title,
      url: g.url ?? null,
      text: `${g.title}\n${g.summary ?? ""}\n${g.content}`
    });
  }

  for (const t of registry.troubleshooting()) {
    chunks.push({
      id: `troubleshooting:${t.vendor}:${t.id}`,
      type: "troubleshooting",
      vendor: t.vendor,
      title: t.symptom,
      url: t.source_url ?? null,
      text: `${t.symptom}. Causes: ${t.causes.join("; ")}. Fixes: ${t.fixes.join("; ")}.`
    });
  }

  for (const s of registry.materials()) {
    const label = `${s.machine} — ${s.material}${
      s.thickness_mm != null ? ` ${s.thickness_mm}mm` : ""
    } (${s.operation})`;
    chunks.push({
      id: `material:${s.vendor}:${label}`,
      type: "material",
      vendor: s.vendor,
      title: label,
      url: s.source_url ?? null,
      text:
        `${label}: power ${s.power_pct ?? "?"}%, speed ${s.speed_mm_s ?? "?"} mm/s, ` +
        `passes ${s.passes ?? "?"}${s.dpi != null ? `, ${s.dpi} DPI` : ""}. ` +
        `Confidence ${s.confidence}. ${s.notes ?? ""}`
    });
  }

  return chunks;
}

/** Keyword scan over troubleshooting entries, optionally scoped to one vendor. */
export function searchTroubleshooting(
  registry: Registry,
  query: string,
  limit = 5,
  vendor?: string
): TroubleshootingItem[] {
  const pool = registry.troubleshooting(vendor);
  const terms = tokenize(query);
  if (terms.length === 0) return pool.slice(0, limit);
  return pool
    .map((item) => {
      const hay = [item.symptom, ...item.causes, ...item.fixes, ...(item.tags ?? [])]
        .join(" ")
        .toLowerCase();
      let score = 0;
      for (const t of terms) if (hay.includes(t)) score += 1;
      return { item, score };
    })
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((s) => s.item);
}
