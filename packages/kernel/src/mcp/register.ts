/**
 * Wires a set of vendor packs onto an McpServer.
 *
 * Both entry points (stdio, Cloudflare Worker) call `registerAll` with the same
 * pack list; only the search backend differs.
 */
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { SearchBackend, VendorPack } from "../types.js";
import { createRegistry, type Registry } from "../registry.js";
import { registerKernelTools } from "./tools.js";
import { registerKernelResources } from "./resources.js";
import { registerKernelPrompts } from "./prompts.js";

export const SERVER_INFO = { name: "laser-mcp", version: "0.2.0" } as const;

export interface ServerDeps {
  packs: VendorPack[];
  /** Search backend: keyword (stdio default) or vector (Workers AI). */
  search: SearchBackend;
}

export interface RegisterResult {
  registry: Registry;
  vendors: string[];
}

/** Register the cross-vendor surface plus every pack's own tools and resources. */
export function registerAll(server: McpServer, deps: ServerDeps): RegisterResult {
  const registry = createRegistry(deps.packs);

  registerKernelTools(server, { registry, search: deps.search });
  registerKernelResources(server, registry);
  registerKernelPrompts(server, registry);

  for (const pack of registry.packs) {
    pack.registerTools?.(server, { search: deps.search });
  }

  return { registry, vendors: registry.vendorIds };
}
