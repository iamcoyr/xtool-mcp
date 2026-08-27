# Adding a laser vendor

Adding support for a laser brand means writing one `VendorPack`. The kernel has no brand-specific logic, so you never need to modify it.

## 1. Be honest about the automation tier first

Before writing code, establish what is actually possible. This determines everything else, and getting it wrong makes the server lie to users.

| Tier | Meaning | Example |
|---|---|---|
| `official-api` | Vendor publishes a supported programmatic interface | LightBurn UDP, Epilog PrintAPI, Trotec Ruby REST |
| `documented` | Format/protocol is documented or solidly reverse-engineered | xTool `.xcs`, Ruida `.rd` |
| `knowledge` | No automation surface; we can only advise | Universal Laser Systems, Kern |
| `closed` | Actively cloud-locked; local automation impossible | Glowforge |

Evidence required. "The vendor probably has an API" is not a tier. If you cannot find documentation, the tier is `knowledge`.

## 2. Scaffold

```
packages/vendor-<name>/
  package.json        @laser-mcp/vendor-<name>, deps: @laser-mcp/kernel, @modelcontextprotocol/sdk, zod
  tsconfig.json       extends ../../tsconfig.base.json
  tsup.config.ts      esm, dts, external the three deps
  vitest.config.ts
  src/
    data/
      machines.json         Machine[]
      materials.json        MaterialSetting[]
      guides.json           Guide[]
      troubleshooting.json  TroubleshootingItem[]
    pack.ts           the VendorPack export
    index.ts          re-exports
  test/<name>.test.ts
```

Copy `packages/vendor-xtool` as a template.

## 3. Data rules

**Accuracy over completeness.** A `null` spec is better than a guessed one. If you don't know a machine's work area, use `null` and explain in `notes`.

**Every material row needs honest provenance:**

```jsonc
{
  "machine": "Alpha 1 20W",       // as labelled at the source
  "material": "Basswood Plywood",
  "thickness_mm": 3,
  "operation": "cut",             // cut | engrave | score
  "power_pct": 90,                // 0-100
  "speed_mm_s": 8,                // mm/SECOND, always
  "passes": 1,
  "dpi": null,                    // engrave/fill only
  "confidence": "high",           // high | medium | low | community
  "source_url": "https://..."     // null if unattributed
}
```

- `confidence: "high"` requires a citable vendor source. Community consensus is `"medium"` at best. Unverified is `"community"`.
- Speed is **mm/s**. If your source publishes mm/min, divide by 60. If it publishes a percentage (Epilog does), set `speed_mm_s: null` and record the percentage in `notes` so it can never be misread.
- **Never add a row for a prohibited material with the laser on.** Run the test in step 6.

## 4. Declare capabilities truthfully

```ts
capabilities: {
  tier: "documented",
  writes: [".myformat"],
  reads: [".myformat"],
  jobDelivery: "open-in-software", // none | open-in-software | local-agent | network
  sanctioned: false,               // is this path vendor-approved?
  summary:
    "We generate .myformat files that open in MyVendor Studio. There is no published API, " +
    "so we cannot start, stop, or monitor a job.",
  docs: ["https://..."]
}
```

The `summary` is shown to users verbatim. State the ceiling, not the aspiration.

## 5. Tools

Optional — a data-only pack is perfectly valid. If you do add tools:

- **Namespace every tool with the vendor id**: `myvendor_create_file`, never `create_file`.
- **Gate on prohibited materials** in every tool that can emit a job:

  ```ts
  import { prohibitedMaterial } from "@laser-mcp/kernel";

  const banned = prohibitedMaterial(args.material);
  if (banned) return err(`Refusing to generate a job for ${args.material}: ${banned.reason}.`);
  ```

- **Consume the Design IR** rather than inventing a geometry model:

  ```ts
  import { svgToDesign, generateTestGrid, generateBox, type Design } from "@laser-mcp/kernel/design";
  ```

  You get SVG import, test grids, and finger-joint boxes for free, and your format gains them automatically.

- Enforce input limits (SVG ≤500 KB / ≤5000 shapes, test grid ≤400 cells, box ≤1500 mm) and clamp out-of-range parameters. Reject with an explanation rather than silently truncating.
- No Node built-ins — packs must run in a Cloudflare Worker.

## 6. Required tests

```ts
it("declares capabilities honestly", () => {
  expect(myPack.capabilities.tier).toBe("documented");
  expect(myPack.capabilities.sanctioned).toBe(false);
});

it("carries an affiliation disclaimer", () => {
  expect(myPack.disclaimer).toMatch(/not affiliated/i);
});

it("ships no material row naming a prohibited material", () => {
  for (const row of myPack.materials ?? []) {
    // Exception: hybrid machines may list blade-cut rows with power_pct === 0.
    expect(prohibitedMaterial(row.material), row.material).toBeNull();
  }
});

it("registers in a kernel registry", () => {
  const reg = createRegistry([myPack]);
  expect(reg.machines()).toHaveLength(myPack.machines?.length ?? 0);
});
```

Plus real coverage of your format writer. For a binary or string-encoded format, assert the **exact** expected bytes for a known-good simple shape — that's what catches encoding regressions.

## 7. Wire it up

Register the pack in three places:

- `packages/stdio/src/index.ts` → `ALL_PACKS`
- `packages/worker/src/index.ts` → `ALL_PACKS` (add a scoped Durable Object class + a `wrangler.toml` binding and migration entry if it warrants its own endpoint)
- `scripts/build-embeddings.ts` and `scripts/build-llms-txt.ts` → `PACKS`

Then:

```bash
pnpm build && pnpm typecheck && pnpm test
pnpm build:llms
pnpm build:embeddings   # needs Cloudflare credentials
```

## 8. Legal

- Every pack needs a `disclaimer` naming the manufacturer and stating non-affiliation.
- **Never vendor, bundle, or download a manufacturer's binary, SDK, or schema files** unless its licence clearly permits redistribution. Epilog's PrintAPI is the worked example: sanctioned to *use*, but no derivative works and no redistribution, so we generate only our own input files and tell the user to fetch the runner themselves.
- Don't reproduce a vendor's material-settings table verbatim without attribution. Cite `source_url` per row.
- If a format is reverse-engineered, say so in the disclaimer and tell users to verify a generated file before running it.
