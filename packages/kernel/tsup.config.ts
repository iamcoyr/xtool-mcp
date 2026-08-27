import { defineConfig } from "tsup";

export default defineConfig({
  entry: { index: "src/index.ts", design: "src/design/index.ts" },
  format: ["esm"],
  dts: true,
  clean: true,
  sourcemap: true,
  target: "node18",
  external: ["@modelcontextprotocol/sdk", "zod"]
});
