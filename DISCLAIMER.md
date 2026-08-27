# Disclaimer

**laser-mcp is an unofficial, community-built project. It is not affiliated with,
endorsed by, sponsored by, or supported by any laser manufacturer.**

Manufacturer and product names — including but not limited to xTool, xTool Creative
Space, xTool Studio, LightBurn, Epilog Laser, PrintAPI, Glowforge, Trotec, Ruby,
Universal Laser Systems, Kern, Thunder Laser, Boss Laser, OMTech, Monport, Aeon,
Gweike, Ortur, Atomstack, Sculpfun, Creality, Snapmaker, WeCreat, Longer and
TwoTrees — are trademarks of their respective owners and are used here only to
describe compatibility.

Each vendor pack carries its own affiliation notice, surfaced through the
`list_vendors` MCP tool and the `laser://vendors` resource.

## Safety

Laser cutters and engravers are dangerous tools. Everything this project produces —
material settings, generated project files, designs, troubleshooting steps — is
**guidance, not a guarantee**.

- **Always run a test cut/engrave on scrap** before committing to a real job.
- **Never laser PVC, vinyl, HTV, or any chlorine-containing material.** It releases
  chlorine gas that is toxic to you and corrosive to your machine. Use a mechanical
  blade instead.
- **Never laser** ABS, polycarbonate, PTFE/Teflon, HDPE, fiberglass, carbon fibre,
  polystyrene foam, or galvanized/chrome-plated metal.
- **Never run a laser unattended.** Keep a fire extinguisher within reach.
- **Use proper ventilation / fume extraction**, and eye protection rated for your
  laser's wavelength.
- Follow the safety instructions in your machine's official documentation. **When
  this project and your manufacturer's official guidance disagree, follow the
  manufacturer.**

Material settings vary by machine revision, laser module, lens condition, material
batch, ambient conditions, and firmware. Numbers surfaced by this project are
starting points sourced from public documentation and the community, each carrying a
confidence level and provenance. **You are responsible for safe operation.**

## Reverse-engineered formats

Some file formats supported here are not publicly documented and are implemented
from community reverse-engineering — notably xTool's `.xcs` and LightBurn's
`.lbrn2`. A generated file may not match every version of the vendor's software.
**Always open a generated file in the vendor's own software and verify the canvas,
layer assignments, and parameters before running a job.**

## Third-party software

This project does not redistribute any manufacturer's software, binaries, SDKs, or
schema files.

Where a vendor publishes an official automation interface, we generate only our own
input files and tell you how to run the vendor's own tooling. **Epilog's PrintAPI is
the notable case:** it is Epilog's official, sanctioned interface, but it is
proprietary-licensed without derivative-works or redistribution rights. This project
generates the settings JSON, artwork SVG, and the command line — you download and run
Epilog's runner yourself from
<https://github.com/EpilogLaserCorp/epilog-print-api-release> under Epilog's licence.

## Machine control

This project does not drive laser hardware directly. It generates design and job
files, and — where a vendor documents an automation interface — plans the commands
you run on your own machine. Any command that would start a physical laser job is
never executed by this server and is never enabled by default.

## No warranty

Provided "as is", without warranty of any kind. See [LICENSE](LICENSE). The authors
accept no liability for damage to property, injury, or loss arising from use of this
software or the guidance it produces.
