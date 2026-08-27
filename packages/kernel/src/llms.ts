/**
 * llms.txt / llms-full.txt generation.
 *
 * Built from the live registry so the hosted text can never drift from the data
 * the server actually answers with.
 */
import type { Registry } from "./registry.js";
import { SAFETY_REFERENCE } from "./mcp/resources.js";

const TIER_LABEL: Record<string, string> = {
  "official-api": "official vendor API",
  documented: "documented / reverse-engineered format",
  knowledge: "guidance only",
  closed: "cloud-locked, no local automation"
};

export function llmsTxt(registry: Registry, origin = ""): string {
  const lines: string[] = [];
  lines.push("# laser-mcp");
  lines.push("");
  lines.push(
    "> Unofficial, open-source Model Context Protocol server and knowledge base for laser " +
      "cutters and engravers. Machine specs, material settings with provenance, safety rules, " +
      "and native project-file generation across multiple manufacturers."
  );
  lines.push("");
  lines.push(
    "Not affiliated with, endorsed by, or supported by any laser manufacturer. Every material " +
      "setting is a STARTING POINT: test on scrap, run extraction, never leave a laser unattended, " +
      "and never cut PVC/vinyl."
  );
  lines.push("");

  lines.push("## Supported vendors");
  lines.push("");
  for (const p of registry.packs) {
    const c = p.capabilities;
    lines.push(
      `- **${p.name}** (\`${p.id}\`) — ${TIER_LABEL[c.tier] ?? c.tier}. ` +
        `Writes: ${c.writes.join(", ") || "none"}. Job delivery: ${c.jobDelivery}. ` +
        `${(p.machines ?? []).length} machines, ${(p.materials ?? []).length} settings rows. ${c.summary}`
    );
  }
  lines.push("");

  if (origin) {
    lines.push("## Endpoints");
    lines.push("");
    lines.push(`- \`${origin}/mcp\` — MCP over Streamable HTTP`);
    lines.push(`- \`${origin}/sse\` — MCP over legacy SSE`);
    lines.push(`- \`${origin}/llms.txt\` — this file`);
    lines.push(`- \`${origin}/llms-full.txt\` — full knowledge dump`);
    lines.push(`- \`${origin}/health\` — health check`);
    lines.push("");
    lines.push("Local: `npx laser-mcp` (stdio).");
    lines.push("");
  }

  lines.push("## Machines");
  lines.push("");
  const byVendor = new Map<string, string[]>();
  for (const m of registry.machines()) {
    const key = m.vendor ?? "unknown";
    const entry = `${m.name} (\`${key}:${m.id}\`) — ${m.category}${
      m.work_area_mm ? `, ${m.work_area_mm.width}x${m.work_area_mm.height}mm` : ""
    }`;
    const list = byVendor.get(key) ?? [];
    list.push(entry);
    byVendor.set(key, list);
  }
  for (const [vendor, entries] of byVendor) {
    lines.push(`### ${registry.getPack(vendor)?.name ?? vendor}`);
    for (const e of entries) lines.push(`- ${e}`);
    lines.push("");
  }

  lines.push("## Guides");
  lines.push("");
  for (const g of registry.guides()) {
    lines.push(`- ${g.title} (${g.vendor}/${g.software})${g.url ? ` — ${g.url}` : ""}`);
  }
  lines.push("");

  lines.push("## Safety");
  lines.push("");
  lines.push(
    "Never laser: PVC/vinyl, ABS, polycarbonate, PTFE, HDPE, fiberglass, carbon fibre, " +
      "polystyrene foam, galvanized or chrome-plated metal."
  );
  lines.push("");

  return lines.join("\n");
}

export function llmsFullTxt(registry: Registry, origin = ""): string {
  const parts: string[] = [llmsTxt(registry, origin)];

  parts.push("\n---\n\n# Full knowledge base\n");

  parts.push("## Vendor capabilities\n");
  for (const p of registry.packs) {
    const c = p.capabilities;
    parts.push(
      `### ${p.name} (${p.id})\n\n` +
        `${p.description}\n\n` +
        `- Automation tier: ${c.tier} (${TIER_LABEL[c.tier] ?? ""})\n` +
        `- Vendor-sanctioned: ${c.sanctioned ? "yes" : "no"}\n` +
        `- Writes: ${c.writes.join(", ") || "none"}\n` +
        `- Reads: ${c.reads.join(", ") || "none"}\n` +
        `- Job delivery: ${c.jobDelivery}\n` +
        `- ${c.summary}\n` +
        `${c.docs?.length ? `- Docs: ${c.docs.join(", ")}\n` : ""}` +
        `\n> ${p.disclaimer}\n`
    );
  }

  parts.push("\n## Machine specifications\n");
  for (const m of registry.machines()) {
    parts.push(
      `### ${m.name} (${m.vendor}:${m.id})\n\n` +
        `- Category: ${m.category}\n` +
        `- Laser power options: ${m.laser_power_w.length ? `${m.laser_power_w.join(", ")}W` : "unspecified"}\n` +
        `- Work area: ${m.work_area_mm ? `${m.work_area_mm.width} x ${m.work_area_mm.height} mm` : "unspecified"}\n` +
        `- Controller: ${m.controller ?? "unspecified"}\n` +
        `- Software: ${m.supported_software.join(", ")}\n` +
        `- Connectivity: ${m.connectivity.join(", ")}\n` +
        `- Features: ${m.key_features.join("; ")}\n` +
        `${m.notes ? `- Notes: ${m.notes}\n` : ""}` +
        `${m.product_url ? `- ${m.product_url}\n` : ""}`
    );
  }

  parts.push("\n## Material settings\n");
  parts.push(
    "Every row is a starting point with an explicit confidence level. " +
      "Verify on scrap before committing to a real workpiece.\n"
  );
  parts.push("| Vendor | Machine | Material | Thickness | Op | Power | Speed | Passes | DPI | Confidence |");
  parts.push("|---|---|---|---|---|---|---|---|---|---|");
  for (const s of registry.materials()) {
    parts.push(
      `| ${s.vendor} | ${s.machine} | ${s.material} | ${s.thickness_mm ?? "-"} | ${s.operation} | ` +
        `${s.power_pct ?? "-"} | ${s.speed_mm_s ?? "-"} | ${s.passes ?? "-"} | ${s.dpi ?? "-"} | ${s.confidence} |`
    );
  }

  parts.push("\n## Guides\n");
  for (const g of registry.guides()) {
    parts.push(
      `### ${g.title}\n\n` +
        `*${g.vendor} · ${g.software}*${g.url ? ` · ${g.url}` : ""}\n\n` +
        `${g.summary ? `${g.summary}\n\n` : ""}${g.content}\n`
    );
  }

  parts.push("\n## Troubleshooting\n");
  for (const t of registry.troubleshooting()) {
    parts.push(
      `### ${t.symptom}\n\n` +
        `*${t.vendor}*\n\n` +
        `**Causes:**\n${t.causes.map((c) => `- ${c}`).join("\n")}\n\n` +
        `**Fixes:**\n${t.fixes.map((f) => `- ${f}`).join("\n")}\n` +
        `${t.source_url ? `\nSource: ${t.source_url}\n` : ""}`
    );
  }

  parts.push("\n---\n");
  parts.push(SAFETY_REFERENCE);

  return parts.join("\n");
}
