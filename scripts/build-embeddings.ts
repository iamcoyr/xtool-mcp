/**
 * Precompute the knowledge-base embedding index via Cloudflare Workers AI
 * (@cf/baai/bge-large-en-v1.5, 1024-dim) and write it to
 * packages/worker/src/embeddings.json.
 *
 * The index lives in the WORKER package, not the shared kernel: only the remote
 * deployment does vector search, so shipping it in the kernel would force the
 * npm stdio package to carry an index it never reads.
 *
 * Requires env CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN (a token with the
 * "Workers AI: Read" permission). Safe no-op when they are missing — the server
 * falls back to keyword search.
 *
 * Run: pnpm build:embeddings   (after building the kernel + vendor packs)
 */
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { createRegistry, knowledgeChunks, type VendorPack } from "@laser-mcp/kernel";
import { xtoolPack } from "@laser-mcp/vendor-xtool";
import { lightburnPack } from "@laser-mcp/vendor-lightburn";
import { epilogPack } from "@laser-mcp/vendor-epilog";
import { knowledgePack } from "@laser-mcp/vendor-knowledge";

const MODEL = process.env.LASER_MCP_EMBEDDING_MODEL ?? "@cf/baai/bge-large-en-v1.5";
const account = process.env.CLOUDFLARE_ACCOUNT_ID;
const token = process.env.CLOUDFLARE_API_TOKEN;

const PACKS: VendorPack[] = [xtoolPack, lightburnPack, epilogPack, knowledgePack];

const outPath = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "packages",
  "worker",
  "src",
  "embeddings.json"
);

async function embedBatch(texts: string[]): Promise<number[][]> {
  const res = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${account}/ai/run/${MODEL}`,
    {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ text: texts })
    }
  );
  if (!res.ok) throw new Error(`Workers AI ${res.status}: ${await res.text()}`);
  const json = (await res.json()) as { result?: { data?: number[][] }; success?: boolean };
  if (!json.success || !json.result?.data) {
    throw new Error(`Unexpected response: ${JSON.stringify(json).slice(0, 200)}`);
  }
  return json.result.data;
}

async function main(): Promise<void> {
  const registry = createRegistry(PACKS);
  const chunks = knowledgeChunks(registry);

  if (!account || !token) {
    console.warn(
      "CLOUDFLARE_ACCOUNT_ID / CLOUDFLARE_API_TOKEN not set — skipping embedding build. " +
        `The server will use keyword search until an index is generated. ` +
        `(${chunks.length} chunks would be embedded.)`
    );
    return;
  }

  const vectors: Array<{ id: string; vector: number[] }> = [];
  const batchSize = 50;
  let dims = 1024;

  for (let i = 0; i < chunks.length; i += batchSize) {
    const batch = chunks.slice(i, i + batchSize);
    const embeddings = await embedBatch(batch.map((c) => `${c.title}\n${c.text}`.slice(0, 2000)));
    embeddings.forEach((vector, j) => {
      const chunk = batch[j];
      if (!chunk) return;
      dims = vector.length || dims;
      // Round to 6 dp — plenty for cosine ranking, keeps the shipped index small.
      vectors.push({ id: chunk.id, vector: vector.map((x) => Math.round(x * 1e6) / 1e6) });
    });
    console.log(`Embedded ${Math.min(i + batchSize, chunks.length)}/${chunks.length}`);
  }

  writeFileSync(outPath, JSON.stringify({ model: MODEL, dims, vectors }) + "\n");
  const bytes = JSON.stringify({ model: MODEL, dims, vectors }).length;
  console.log(
    `Wrote ${vectors.length} vectors (${dims}-dim, ${(bytes / 1024 / 1024).toFixed(2)} MB) to packages/worker/src/embeddings.json`
  );
  const byVendor = new Map<string, number>();
  for (const c of chunks) byVendor.set(c.vendor ?? "?", (byVendor.get(c.vendor ?? "?") ?? 0) + 1);
  console.log("Chunks by vendor:", Object.fromEntries(byVendor));
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
