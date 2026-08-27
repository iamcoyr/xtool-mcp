/**
 * Generate llms.txt and llms-full.txt at the repo root from the live registry,
 * so the committed files can never drift from the data the server answers with.
 *
 * Run: pnpm build:llms
 */
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { createRegistry, llmsFullTxt, llmsTxt, type VendorPack } from "@laser-mcp/kernel";
import { xtoolPack } from "@laser-mcp/vendor-xtool";
import { lightburnPack } from "@laser-mcp/vendor-lightburn";
import { epilogPack } from "@laser-mcp/vendor-epilog";
import { knowledgePack } from "@laser-mcp/vendor-knowledge";

const ORIGIN = process.env.LASER_MCP_ORIGIN ?? "https://laser-mcp.dblxl.workers.dev";
const PACKS: VendorPack[] = [xtoolPack, lightburnPack, epilogPack, knowledgePack];

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const registry = createRegistry(PACKS);

const short = llmsTxt(registry, ORIGIN);
const full = llmsFullTxt(registry, ORIGIN);

writeFileSync(join(root, "llms.txt"), short);
writeFileSync(join(root, "llms-full.txt"), full);

console.log(`llms.txt      ${(short.length / 1024).toFixed(1)} KB`);
console.log(`llms-full.txt ${(full.length / 1024).toFixed(1)} KB`);
console.log(
  `vendors: ${registry.vendorIds.join(", ")} · machines: ${registry.machines().length} · settings: ${registry.materials().length} · guides: ${registry.guides().length}`
);
