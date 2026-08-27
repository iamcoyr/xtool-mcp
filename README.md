# laser-mcp

**Unofficial, open-source [Model Context Protocol](https://modelcontextprotocol.io) server for laser cutters and engravers.**

Machine specs, material settings with provenance, safety rules, and native project-file generation — across multiple manufacturers, from one server.

> Not affiliated with, endorsed by, or supported by any laser manufacturer.
> Every material setting is a **starting point**, not a guarantee. Test on scrap, run extraction, never leave a laser unattended, and never cut PVC or vinyl.

---

## Install

**Remote (nothing to install):**

```
https://laser-mcp.dblxl.workers.dev/mcp
```

**Local (stdio):**

```bash
npx laser-mcp
```

<details>
<summary>Claude Desktop / Cursor config</summary>

```json
{
  "mcpServers": {
    "laser-mcp": {
      "command": "npx",
      "args": ["-y", "laser-mcp"]
    }
  }
}
```

Load only the vendors you care about:

```json
{ "command": "npx", "args": ["-y", "laser-mcp", "--vendors", "xtool,lightburn"] }
```

</details>

---

## What it actually does, per vendor

This is the important table. Laser automation is wildly uneven between brands — some publish a real API, some have a reverse-engineered file format, and some are cloud-locked with no local control at all. The server tells you which you're dealing with instead of pretending they're the same.

| Vendor | Automation tier | We can write | Job delivery | Vendor-sanctioned |
|---|---|---|---|---|
| **LightBurn** | official API | `.lbrn2` | UDP automation on your machine | ✅ yes |
| **Epilog** | official API | settings JSON + layered SVG | you run Epilog's own runner | ✅ yes |
| **xTool** | reverse-engineered format | `.xcs` | opens in XCS/Studio | ❌ no API exists |
| **Other platforms** | knowledge only | — | — | — |

**LightBurn** is the highest-leverage target by far: one adapter covers Thunder, Boss, OMTech, Monport, Aeon, Gweike, and every GRBL diode machine (Ortur, Atomstack, Sculpfun, Creality Falcon, Longer, TwoTrees…). LightBurn's [UDP automation interface](https://docs.lightburnsoftware.com/latest/Guides/AutomationWithUDP/) is officially documented, so we generate a `.lbrn2` and hand you a ready-to-run script that loads it.

**Epilog** publishes a genuinely sanctioned [PrintAPI](https://github.com/EpilogLaserCorp/epilog-print-api-release). It is proprietary-licensed with no derivative-works rights, so **we do not redistribute any Epilog binary**. We generate validated settings JSON, a colour-layered SVG, and the exact command to run against your own copy.

**Glowforge** is cloud-locked. There is no official API and no local project file to write. We say so plainly rather than pointing you at a fragile unofficial emulator.

---

## Tools

**Cross-vendor**

| Tool | What it's for |
|---|---|
| `list_vendors` | Start here. What's supported and what's actually possible for each brand. |
| `list_machines` / `get_machine_specs` | 79 machines across all vendors. |
| `recommend_settings` | Power/speed/passes/DPI with provenance, confidence, and caveats. |
| `check_material_safety` | Is this safe to put in a laser at all? |
| `search_knowledge` | Semantic search over specs, guides, troubleshooting, safety, settings. |
| `troubleshoot` | Causes and fixes for a symptom. |
| `generate_test_grid` / `create_box` | Parametric geometry as SVG. |

**Vendor-specific** — `xtool_create_xcs`, `xtool_test_grid`, `xtool_create_box`, `xtool_validate_xcs`, `lightburn_create_lbrn`, `lightburn_svg_to_lbrn`, `lightburn_test_grid`, `lightburn_inspect_lbrn`, `lightburn_plan_udp_run`, `epilog_build_settings`, `epilog_validate_settings`, `epilog_design_to_svg`, `epilog_job_from_design`, `epilog_explain_generator`, `epilog_list_machines`, `knowledge_platform_capabilities`, `knowledge_compare_platforms`.

**Prompts** — `identify-my-setup`, `dial-in-settings`, `plan-a-project`, `convert-artwork`, `troubleshoot-a-job`, `material-safety-check`.

**Resources** — `laser://safety`, `laser://vendors`, `laser://machines`, `laser://materials`, `laser://design-model`, plus per-vendor format references and every guide individually addressable.

---

## Safety posture

This is a tool that points a class-4 laser at flammable material, so the safety layer is not decorative.

- **Prohibited materials are a hard refusal**, not a warning. PVC/vinyl/HTV, ABS, polycarbonate, PTFE, HDPE, fiberglass, carbon fibre, polystyrene foam, galvanized and chrome-plated metal. The server will not produce settings *or* a test grid for them, and the refusal is enforced in every job-producing tool, in every pack.
- Material chemistry is machine-independent, so these rules live in the kernel — a refusal on xTool is a refusal on Epilog.
- Vinyl and HTV are refused for **lasering** even where a polyurethane variant might be safe: retail labelling is unreliable and the failure mode is chlorine gas. Blade-cut rows (laser off) for those materials are legitimate and unaffected.
- Every settings row carries a **confidence level** (`high` / `medium` / `low` / `community`) and a source URL.
- When the closest data belongs to a *different manufacturer*, the result says so and tells you not to copy the numbers — power scales aren't comparable across brands.
- When there's no usable data, the answer is "run a test grid", with the grid generated for you.

---

## Architecture

```
        SVG / parametric generator
                   │
                   ▼
            Design IR  (shapes + per-shape operation)
                   │
     ┌─────────────┼──────────────────┐
     ▼             ▼                  ▼
  .xcs         .lbrn2        layered SVG + settings JSON
 (xTool)     (LightBurn)             (Epilog)
```

One vendor-neutral intermediate representation, many serializers. Geometry is generated once; each pack renders it into its own format. That's why a test grid or finger-joint box works identically on every supported machine.

```
packages/
  kernel/            vendor pack contract, registry, safety, recommendation
                     engine, design IR, search, MCP registrar
  vendor-xtool/      .xcs writer + machines + materials
  vendor-lightburn/  .lbrn2 writer + UDP automation planner
  vendor-epilog/     PrintAPI settings builder + validator
  vendor-knowledge/  closed/cloud platforms — guidance and routing only
  stdio/             npx entry point
  worker/            Cloudflare Worker (Streamable HTTP + SSE)
```

The kernel contains **no brand-specific logic**. Adding a laser brand means writing one `VendorPack` — see [docs/adding-a-vendor.md](docs/adding-a-vendor.md).

---

## Endpoints

| Route | Purpose |
|---|---|
| `/mcp` | MCP over Streamable HTTP, all vendors |
| `/xtool/mcp`, `/lightburn/mcp`, `/epilog/mcp` | Single-vendor endpoints |
| `/sse` | Legacy SSE transport |
| `/llms.txt`, `/llms-full.txt` | Model-readable knowledge index |
| `/vendors` | Capability matrix as JSON |
| `/health` | Health + corpus counts |

---

## Development

```bash
pnpm install
pnpm build            # kernel → vendor packs → worker → stdio
pnpm typecheck
pnpm test             # 167 tests
pnpm build:llms       # regenerate llms.txt from the registry
pnpm build:embeddings # rebuild the Workers AI vector index (needs CF creds)
pnpm dev:worker
```

Search uses a dependency-free BM25-lite keyword backend locally, and Workers AI (`@cf/baai/bge-large-en-v1.5`, 1024-dim, 303 vectors) for semantic search on the remote deployment, with automatic keyword fallback.

---

## Credit where it's due

This project stands on a lot of community reverse-engineering:

- [**meerk40t**](https://github.com/meerk40t/meerk40t) (MIT) — the most complete multi-vendor open-source laser stack: K40/M2-Nano, GRBL, Ruida, JCZ galvo, Newly, Moshi.
- [**LibLaserCut**](https://github.com/t-oster/LibLaserCut) / [VisiCut](https://visicut.org) (LGPL-3.0) — Epilog, GRBL, LAOS, K40 drivers.
- [**nuCarve LaserPost**](https://github.com/nuCarve/laserpost) (MIT) and nuCarve's [format write-up](https://nucarve.com/lightburn-file-format-whats-in-a-shape/) — the clearest public documentation of the LightBurn format.
- [`jlucaso1/lbrn2-to-svg`](https://github.com/jlucaso1/lbrn2-to-svg), [`tscircuit/lbrnts`](https://github.com/tscircuit/lbrnts) (MIT) — `.lbrn2` parsing in TypeScript.
- [`kkaempf/ruida`](https://github.com/kkaempf/ruida) (Apache-2.0), [K40Nano](https://github.com/K40Nano/K40Nano) (MIT), [K40 Whisperer](https://www.scorchworks.com/K40whisperer/k40whisperer.html).
- [`whodafloater/xtool_xcs`](https://github.com/whodafloater/xtool_xcs) and `jonzkys/xtool-color-testing` — `.xcs` format prior art.
- [Snapmaker Luban](https://github.com/Snapmaker/Luban) — open-source laser toolpath generation.

---

## Roadmap

- **Trotec Ruby REST API** — Ruby 2.9+ ships a real, sanctioned REST API with PAT auth, Swagger docs, and ERP/MES job creation. Highest-value next pack.
- **Ruida `.rd` writer** — direct file generation for Thunder/Boss/OMTech/Monport/Aeon without requiring LightBurn.
- **K40 / M2-Nano** — large install base, fully reverse-engineered Lhymicro-GL protocol, not covered by LightBurn.
- Vectorize-backed search as the knowledge base grows past what's sensible to ship inline.

---

## License

MIT. See [LICENSE](LICENSE) and [DISCLAIMER.md](DISCLAIMER.md).

All trademarks belong to their respective owners. Every vendor pack carries its own affiliation notice, surfaced through the MCP `list_vendors` tool and the `laser://vendors` resource.
