/**
 * laser-mcp — local stdio entry point.
 *
 * Runs the MCP server over stdio for desktop clients (Claude Desktop, Cursor,
 * Zed, ...). Search uses the bundled keyword backend so nothing is sent to any
 * external service and no network access is required.
 *
 * Vendor packs can be selected with --vendors or LASER_MCP_VENDORS; by default
 * every pack is loaded.
 */
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  createRegistry,
  defaultKeywordBackend,
  registerAll,
  SERVER_INFO,
  type VendorPack
} from "@laser-mcp/kernel";
import { xtoolPack } from "@laser-mcp/vendor-xtool";
import { lightburnPack } from "@laser-mcp/vendor-lightburn";
import { epilogPack } from "@laser-mcp/vendor-epilog";
import { knowledgePack } from "@laser-mcp/vendor-knowledge";

const ALL_PACKS: VendorPack[] = [xtoolPack, lightburnPack, epilogPack, knowledgePack];

function selectPacks(): VendorPack[] {
  const argIdx = process.argv.indexOf("--vendors");
  const raw =
    (argIdx >= 0 ? process.argv[argIdx + 1] : undefined) ?? process.env.LASER_MCP_VENDORS;
  if (!raw) return ALL_PACKS;

  const wanted = raw
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  const picked = ALL_PACKS.filter((p) => wanted.includes(p.id));
  const unknown = wanted.filter((w) => !ALL_PACKS.some((p) => p.id === w));

  if (unknown.length > 0) {
    process.stderr.write(
      `laser-mcp: unknown vendor(s): ${unknown.join(", ")}. ` +
        `Available: ${ALL_PACKS.map((p) => p.id).join(", ")}\n`
    );
  }
  if (picked.length === 0) {
    process.stderr.write("laser-mcp: no valid vendors selected; loading all packs.\n");
    return ALL_PACKS;
  }
  return picked;
}

async function main(): Promise<void> {
  const packs = selectPacks();

  // The keyword backend needs a registry; registerAll builds its own from the
  // same pack list, so both see an identical corpus.
  const search = defaultKeywordBackend(createRegistry(packs));

  const server = new McpServer(SERVER_INFO);
  const { vendors } = registerAll(server, { packs, search });

  await server.connect(new StdioServerTransport());

  // stdout is the MCP transport — diagnostics must go to stderr.
  process.stderr.write(
    `laser-mcp ${SERVER_INFO.version} ready on stdio · vendors: ${vendors.join(", ")}\n`
  );
}

main().catch((err: unknown) => {
  process.stderr.write(`laser-mcp failed to start: ${(err as Error).message}\n`);
  process.exit(1);
});
