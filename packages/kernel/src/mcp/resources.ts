/**
 * Cross-vendor MCP resources, plus registration of each pack's own resources.
 */
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { Registry } from "../registry.js";

export const SAFETY_REFERENCE = `# Laser safety — non-negotiable rules

These apply to every machine from every manufacturer.

## Never laser these materials
| Material | Why |
|---|---|
| PVC, vinyl, "pleather"/leatherette | Releases chlorine gas — toxic to you, corrosive to the machine |
| ABS | Melts; emits toxic fumes including cyanide compounds |
| Polycarbonate / Lexan | Burns, yellows, fire hazard, does not cut cleanly |
| PTFE / Teflon | Emits fluorine compounds including HF gas |
| HDPE | Melts and catches fire |
| Fiberglass | Glass particulate plus resin fumes |
| Carbon fibre | Conductive dust and epoxy fumes |
| Polystyrene / EPS foam | Ignites almost immediately |
| Galvanized / zinc-plated metal | Zinc fume fever |
| Chrome-plated metal | Can release hexavalent chromium (carcinogen) |

If a user asks for settings for any of these, refuse and explain. Do not offer
to "find settings with a test grid" — the answer is not settings, it is a
different material or a different process.

## Always
- Test on scrap of the same material and thickness before the real job.
- Run extraction/ventilation; vent outside where possible.
- Never leave a running laser unattended. Fire extinguisher within reach.
- Use eye protection rated for your laser's wavelength.
- Confirm focus and, on CO2 machines, air assist before starting.
- Watch the first pass of any new material closely.

## Settings are starting points
Published settings vary with laser wear, lens condition, ambient temperature,
material batch, and moisture content. Every number this server returns carries a
confidence level and provenance for that reason. Treat them as a place to start,
never as a guarantee.
`;

export const DESIGN_MODEL_REFERENCE = `# The laser-mcp design model

All design generation flows through one vendor-neutral intermediate
representation, then each vendor pack serializes it to its own project format.

    SVG / parametric generator
              |
              v
        Design (shapes + per-shape op)
              |
      +-------+--------+---------------+
      v                v               v
   .xcs (xTool)   .lbrn2 (LightBurn)  layered SVG + JSON (Epilog)

## Design
- \`widthMm\`, \`heightMm\` — canvas size in millimetres (mm is the only unit)
- \`shapes[]\` — each shape carries its own operation
- \`meta\` — title, machine, material, notes

## Shape kinds
\`rect\`, \`ellipse\`, \`line\`, \`polyline\`, \`polygon\`, \`path\` (SVG \`d\`), \`text\`

## Operation (per shape)
- \`type\`: \`cut\` | \`score\` | \`engrave\`
- \`power_pct\`: 0-100
- \`speed_mm_s\`: mm/second
- \`passes\`: integer >= 1
- \`dpi\`: raster/fill engraving only

Because the IR is shared, a test grid or box generated once can be emitted for
any supported machine without regenerating the geometry.
`;

export function registerKernelResources(server: McpServer, registry: Registry): void {
  server.registerResource(
    "laser-safety",
    "laser://safety",
    {
      title: "Laser safety reference",
      description: "Prohibited materials and mandatory operating practice for any laser machine.",
      mimeType: "text/markdown"
    },
    async () => ({
      contents: [{ uri: "laser://safety", mimeType: "text/markdown", text: SAFETY_REFERENCE }]
    })
  );

  server.registerResource(
    "design-model",
    "laser://design-model",
    {
      title: "Design model reference",
      description: "The vendor-neutral design IR that every file writer consumes.",
      mimeType: "text/markdown"
    },
    async () => ({
      contents: [
        { uri: "laser://design-model", mimeType: "text/markdown", text: DESIGN_MODEL_REFERENCE }
      ]
    })
  );

  server.registerResource(
    "vendor-capabilities",
    "laser://vendors",
    {
      title: "Vendor capability matrix",
      description:
        "What this server can actually do per brand: files written, job delivery, and whether the path is vendor-sanctioned.",
      mimeType: "application/json"
    },
    async () => ({
      contents: [
        {
          uri: "laser://vendors",
          mimeType: "application/json",
          text: JSON.stringify(
            registry.packs.map((p) => ({
              id: p.id,
              name: p.name,
              description: p.description,
              ...p.capabilities,
              disclaimer: p.disclaimer
            })),
            null,
            2
          )
        }
      ]
    })
  );

  server.registerResource(
    "machine-catalog",
    "laser://machines",
    {
      title: "Machine catalog",
      description: "Every known machine across all vendors, with specs.",
      mimeType: "application/json"
    },
    async () => ({
      contents: [
        {
          uri: "laser://machines",
          mimeType: "application/json",
          text: JSON.stringify(registry.machines(), null, 2)
        }
      ]
    })
  );

  server.registerResource(
    "material-settings",
    "laser://materials",
    {
      title: "Material settings table",
      description:
        "All material settings rows with machine, operation, provenance and confidence. Starting points only.",
      mimeType: "application/json"
    },
    async () => ({
      contents: [
        {
          uri: "laser://materials",
          mimeType: "application/json",
          text: JSON.stringify(registry.materials(), null, 2)
        }
      ]
    })
  );

  // Per-pack resources (file-format references, etc).
  for (const pack of registry.packs) {
    for (const res of pack.resources ?? []) {
      server.registerResource(
        `${pack.id}-${res.name}`,
        res.uri,
        {
          title: res.title ?? res.name,
          ...(res.description ? { description: res.description } : {}),
          mimeType: res.mimeType ?? "text/markdown"
        },
        async () => ({
          contents: [
            {
              uri: res.uri,
              mimeType: res.mimeType ?? "text/markdown",
              text: typeof res.text === "function" ? res.text() : res.text
            }
          ]
        })
      );
    }

    // Every pack's guides are addressable individually.
    for (const guide of pack.guides ?? []) {
      const uri = `laser://${pack.id}/guide/${guide.id}`;
      server.registerResource(
        `${pack.id}-guide-${guide.id}`,
        uri,
        {
          title: guide.title,
          ...(guide.summary ? { description: guide.summary } : {}),
          mimeType: "text/markdown"
        },
        async () => ({
          contents: [
            {
              uri,
              mimeType: "text/markdown",
              text:
                `# ${guide.title}\n\n` +
                `${guide.summary ? `${guide.summary}\n\n` : ""}` +
                `${guide.url ? `Source: ${guide.url}\n\n` : ""}` +
                guide.content
            }
          ]
        })
      );
    }
  }
}
