/**
 * laser-mcp — remote Cloudflare Worker entry point.
 *
 * Exposes the MCP server over Streamable HTTP (/mcp) and legacy SSE (/sse),
 * plus per-vendor endpoints (/xtool/mcp, /lightburn/mcp, ...) so a client can
 * load only the brand it cares about. Search embeds the query with Workers AI
 * (@cf/baai/bge-large-en-v1.5) and cosine-ranks it against the shipped index,
 * falling back to keyword search when the index is empty or embedding fails.
 *
 * Back-compat: the retired xtool-mcp worker's routes are preserved, so existing
 * clients pointed at /mcp keep working.
 */
import { McpAgent } from "agents/mcp";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  createRegistry,
  createVectorBackend,
  defaultKeywordBackend,
  knowledgeChunks,
  llmsFullTxt,
  llmsTxt,
  registerAll,
  SERVER_INFO,
  type Registry,
  type SearchBackend,
  type VendorPack
} from "@laser-mcp/kernel";
import { xtoolPack } from "@laser-mcp/vendor-xtool";
import { lightburnPack } from "@laser-mcp/vendor-lightburn";
import { epilogPack } from "@laser-mcp/vendor-epilog";
import { knowledgePack } from "@laser-mcp/vendor-knowledge";
import embeddingsData from "./embeddings.json";
import type { EmbeddingIndex } from "@laser-mcp/kernel";

export interface Env {
  AI: {
    run: (model: string, inputs: { text: string | string[] }) => Promise<{ data?: number[][] }>;
  };
}

const EMBED_MODEL = "@cf/baai/bge-large-en-v1.5";
const embeddings = embeddingsData as unknown as EmbeddingIndex;

const ALL_PACKS: VendorPack[] = [xtoolPack, lightburnPack, epilogPack, knowledgePack];

/** Vendor ids that get their own /{vendor}/mcp endpoint. */
const SCOPED_VENDORS = ["xtool", "lightburn", "epilog"] as const;

function buildSearch(env: Env, registry: Registry): SearchBackend {
  const chunks = knowledgeChunks(registry);
  if (embeddings.vectors.length === 0) return defaultKeywordBackend(registry);
  const embed = async (text: string): Promise<number[]> => {
    const res = await env.AI.run(EMBED_MODEL, { text: [text] });
    return res.data?.[0] ?? [];
  };
  return createVectorBackend({ chunks, index: embeddings, embed });
}

/** Base agent: all vendors. */
export class LaserMcpAgent extends McpAgent<Env> {
  server = new McpServer(SERVER_INFO);
  protected packs(): VendorPack[] {
    return ALL_PACKS;
  }
  async init(): Promise<void> {
    const packs = this.packs();
    const registry = createRegistry(packs);
    registerAll(this.server, { packs, search: buildSearch(this.env, registry) });
  }
}

/**
 * Vendor-scoped agents. Each needs its own Durable Object class because the
 * agents SDK binds one class per session namespace.
 */
export class XToolMcpAgent extends LaserMcpAgent {
  protected override packs(): VendorPack[] {
    return [xtoolPack];
  }
}
export class LightBurnMcpAgent extends LaserMcpAgent {
  protected override packs(): VendorPack[] {
    return [lightburnPack];
  }
}
export class EpilogMcpAgent extends LaserMcpAgent {
  protected override packs(): VendorPack[] {
    return [epilogPack];
  }
}

/**
 * Each scoped endpoint needs BOTH its own Durable Object class and an explicit
 * `binding` on serve(). Without the binding, the agents SDK falls back to the
 * default `MCP_OBJECT` namespace and every scoped route is silently served by
 * the all-vendor agent.
 */
const SCOPED_AGENTS = {
  xtool: { agent: XToolMcpAgent, binding: "MCP_OBJECT_XTOOL" },
  lightburn: { agent: LightBurnMcpAgent, binding: "MCP_OBJECT_LIGHTBURN" },
  epilog: { agent: EpilogMcpAgent, binding: "MCP_OBJECT_EPILOG" }
} as const;

const COMMON_HEADERS: Record<string, string> = {
  "access-control-allow-origin": "*",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer"
};

function text(body: string, contentType = "text/plain; charset=utf-8"): Response {
  return new Response(body, { headers: { "content-type": contentType, ...COMMON_HEADERS } });
}

// Registry for the info routes only — cheap, no AI binding needed.
const infoRegistry = createRegistry(ALL_PACKS);

function infoHtml(origin: string): string {
  const rows = infoRegistry.packs
    .map((p) => {
      const c = p.capabilities;
      return (
        `<tr><td><strong>${p.name}</strong><br><span class="muted mono">${p.id}</span></td>` +
        `<td>${c.tier}</td>` +
        `<td class="mono">${c.writes.join(" ") || "—"}</td>` +
        `<td>${(p.machines ?? []).length}</td>` +
        `<td>${(p.materials ?? []).length}</td></tr>`
      );
    })
    .join("");

  const scoped = SCOPED_VENDORS.map(
    (v) => `<li><code>${origin}/${v}/mcp</code> — ${v} only</li>`
  ).join("");

  return `<!doctype html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>laser-mcp</title>
<style>
  :root{color-scheme:dark}
  body{margin:0;background:#0B0F14;color:#E6EDF3;font:16px/1.6 system-ui,Segoe UI,Inter,sans-serif}
  main{max-width:860px;margin:0 auto;padding:48px 24px}
  h1{font-size:34px;margin:0 0 4px;letter-spacing:-.02em} h2{font-size:20px;margin:32px 0 8px}
  .accent{color:#00D1FF}
  code,.mono{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:14px}
  code{background:#11161C;border:1px solid #1F2933;border-radius:6px;padding:2px 6px}
  a{color:#00D1FF} .muted{color:#9AA4AE}
  .card{background:#11161C;border:1px solid #1F2933;border-radius:12px;padding:16px 20px;margin:16px 0}
  table{width:100%;border-collapse:collapse;font-size:14px}
  th,td{text-align:left;padding:8px 10px;border-bottom:1px solid #1F2933;vertical-align:top}
  th{color:#9AA4AE;font-weight:600}
  ul{padding-left:20px}
  .warn{border-color:#3a2a1a;background:#171208}
</style></head><body><main>
<h1>laser-mcp <span class="accent">·</span> remote MCP</h1>
<p class="muted">Unofficial, open-source MCP server and knowledge base for laser cutters and engravers.
Not affiliated with any manufacturer.</p>

<div class="card">
<p>Add to an MCP client (Streamable HTTP):</p>
<p><code>${origin}/mcp</code> — all vendors</p>
<p class="muted">Per-vendor endpoints:</p>
<ul class="muted">${scoped}</ul>
<p class="muted">Legacy SSE: <code>${origin}/sse</code></p>
</div>

<h2>Vendors</h2>
<div class="card">
<table>
<thead><tr><th>Vendor</th><th>Automation tier</th><th>Writes</th><th>Machines</th><th>Settings</th></tr></thead>
<tbody>${rows}</tbody>
</table>
</div>

<h2>Also available</h2>
<div class="card">
<ul>
<li><a href="/llms.txt">/llms.txt</a> — model-readable index</li>
<li><a href="/llms-full.txt">/llms-full.txt</a> — full knowledge dump</li>
<li><a href="/vendors">/vendors</a> — capability matrix (JSON)</li>
<li><a href="/health">/health</a></li>
</ul>
<p class="muted">Local install: <code>npx laser-mcp</code></p>
</div>

<div class="card warn">
<p><strong>Safety.</strong> Every setting this server returns is a starting point, not a guarantee.
Test on scrap, run extraction, never leave a laser unattended, and never cut PVC or vinyl.</p>
</div>
</main></body></html>`;
}

const INFO_ROUTES = new Set(["/", "/health", "/llms.txt", "/llms-full.txt", "/vendors"]);

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";

    // MCP transports — the agents SDK handles its own CORS/session negotiation.
    if (path === "/mcp") return LaserMcpAgent.serve("/mcp").fetch(request, env, ctx);
    if (path === "/sse" || path === "/sse/message") {
      return LaserMcpAgent.serveSSE("/sse").fetch(request, env, ctx);
    }

    for (const vendor of SCOPED_VENDORS) {
      const { agent: Agent, binding } = SCOPED_AGENTS[vendor];
      if (path === `/${vendor}/mcp`) {
        return Agent.serve(`/${vendor}/mcp`, { binding }).fetch(request, env, ctx);
      }
      if (path === `/${vendor}/sse` || path === `/${vendor}/sse/message`) {
        return Agent.serveSSE(`/${vendor}/sse`, { binding }).fetch(request, env, ctx);
      }
    }

    if (INFO_ROUTES.has(path)) {
      if (request.method === "OPTIONS") {
        return new Response(null, {
          status: 204,
          headers: {
            ...COMMON_HEADERS,
            "access-control-allow-methods": "GET, OPTIONS",
            "access-control-allow-headers": "content-type"
          }
        });
      }
      if (request.method !== "GET") {
        return Response.json(
          { error: "method not allowed" },
          { status: 405, headers: COMMON_HEADERS }
        );
      }
      if (path === "/llms.txt") return text(llmsTxt(infoRegistry, url.origin));
      if (path === "/llms-full.txt") return text(llmsFullTxt(infoRegistry, url.origin));
      if (path === "/vendors") {
        return Response.json(
          infoRegistry.packs.map((p) => ({
            id: p.id,
            name: p.name,
            description: p.description,
            ...p.capabilities,
            machines: (p.machines ?? []).length,
            materials: (p.materials ?? []).length,
            disclaimer: p.disclaimer
          })),
          { headers: COMMON_HEADERS }
        );
      }
      if (path === "/health") {
        return Response.json(
          {
            ok: true,
            name: SERVER_INFO.name,
            version: SERVER_INFO.version,
            vendors: infoRegistry.vendorIds,
            machines: infoRegistry.machines().length,
            materials: infoRegistry.materials().length,
            search: embeddings.vectors.length > 0 ? "vector" : "keyword",
            embedding_vectors: embeddings.vectors.length
          },
          { headers: COMMON_HEADERS }
        );
      }
      return text(infoHtml(url.origin), "text/html; charset=utf-8");
    }

    return Response.json({ error: "not found" }, { status: 404, headers: COMMON_HEADERS });
  }
};
