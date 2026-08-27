import { defineConfig } from "tsup";

export default defineConfig({
  entry: ["src/index.ts"],
  format: ["esm"],
  clean: true,
  sourcemap: true,
  target: "node18",
  banner: { js: "#!/usr/bin/env node" },
  // Bundle the workspace packages so `npx laser-mcp` is self-contained.
  noExternal: [/^@laser-mcp\//],
  external: ["@modelcontextprotocol/sdk", "zod"]
});
