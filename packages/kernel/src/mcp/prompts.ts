/**
 * Prompt library.
 *
 * Prompts are written to be evocative rather than prescriptive: they tell the
 * model what the job IS and what matters, and let it reason. Every prompt that
 * touches settings insists on the safety posture.
 */
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { Registry } from "../registry.js";

const user = (text: string) => ({
  messages: [{ role: "user" as const, content: { type: "text" as const, text } }]
});

export function registerKernelPrompts(server: McpServer, registry: Registry): void {
  const vendors = registry.vendorIds.join(", ");

  server.registerPrompt(
    "identify-my-setup",
    {
      title: "Identify my machine and software",
      description:
        "Start here when the machine or software is unknown. Establishes what automation is actually possible before promising anything.",
      argsSchema: {
        description: z.string().describe("Whatever the user knows about their laser.")
      }
    },
    ({ description }) =>
      user(
        `A user described their laser setup as: "${description}"\n\n` +
          `Work out which vendor and machine this is, and what we can actually do for it.\n` +
          `Call \`list_vendors\` to see supported brands (${vendors}) and what each path allows, then ` +
          `\`list_machines\` / \`get_machine_specs\` to pin down the model.\n\n` +
          `Be honest about the ceiling. Some brands have a sanctioned automation path, some only a ` +
          `reverse-engineered file format, and some are cloud-locked with no local control at all. ` +
          `If the user's machine is in that last group, say so plainly rather than implying we can drive it.\n\n` +
          `Ask at most two clarifying questions, and only if the answer genuinely changes what you'd do. ` +
          `The laser module wattage and the software they use are usually the two that matter.`
      )
  );

  server.registerPrompt(
    "dial-in-settings",
    {
      title: "Dial in settings for a material",
      description:
        "Find safe starting settings for a material, or design the test grid that finds them.",
      argsSchema: {
        machine: z.string().describe("Machine name or id."),
        material: z.string().describe("Material, including thickness if known."),
        goal: z.string().optional().describe("What they want: cut through, deep engrave, light mark...")
      }
    },
    ({ machine, material, goal }) =>
      user(
        `The user wants to ${goal ?? "process"} ${material} on a ${machine}.\n\n` +
          `First call \`check_material_safety\` on the material. If it comes back prohibited, stop there and ` +
          `explain why — do not offer settings or a test grid.\n\n` +
          `Otherwise call \`recommend_settings\`. When you report the result:\n` +
          `- Lead with the numbers, but never present them as guaranteed.\n` +
          `- State the confidence level and where the data came from.\n` +
          `- If the match was inexact or came from another manufacturer, say so explicitly and explain why ` +
          `  the numbers don't transfer cleanly.\n` +
          `- Give the adjustment direction: what to change, and in which increments, if the first attempt is wrong.\n\n` +
          `If there is no usable data, design a test grid instead — pick sensible power and speed ranges for ` +
          `this machine class rather than a generic 10-100% sweep, and explain how to read the result.`
      )
  );

  server.registerPrompt(
    "plan-a-project",
    {
      title: "Plan a laser project end to end",
      description: "Take a project idea from concept to a cut-ready file for the user's machine.",
      argsSchema: {
        idea: z.string().describe("What they want to make."),
        machine: z.string().optional(),
        material: z.string().optional()
      }
    },
    ({ idea, machine, material }) =>
      user(
        `Project: ${idea}\n` +
          `${machine ? `Machine: ${machine}\n` : "Machine: unknown — establish it first.\n"}` +
          `${material ? `Material: ${material}\n` : "Material: unknown — propose options.\n"}\n` +
          `Take this from idea to a file they can actually run:\n` +
          `1. Confirm machine and material, and check the material is safe to laser.\n` +
          `2. Decide what is cut, what is scored, and what is engraved — the operation split is the ` +
          `   design decision that matters most, and beginners usually get it wrong.\n` +
          `3. Get settings for each operation, with provenance.\n` +
          `4. Generate the geometry. Use a parametric generator if one fits (box/tray, test grid); ` +
          `   otherwise build the design or convert supplied SVG.\n` +
          `5. Emit a native project file using the vendor's own tool so it opens directly in their software.\n` +
          `6. Close with the pre-flight check: material on the bed, focus set, extraction on, ` +
          `   test on scrap, stay with the machine.\n\n` +
          `Call out anything about the design that will bite them — unclosed paths on a fill layer, ` +
          `text too small to engrave legibly, joints that need kerf compensation.`
      )
  );

  server.registerPrompt(
    "convert-artwork",
    {
      title: "Convert artwork into a cut-ready project",
      description: "Turn an SVG or design description into a native project file with sane operations.",
      argsSchema: {
        machine: z.string().describe("Target machine."),
        artwork: z.string().describe("SVG source, or a description of the artwork."),
        intent: z.string().optional().describe("What should be cut vs engraved.")
      }
    },
    ({ machine, artwork, intent }) =>
      user(
        `Convert this artwork into a cut-ready project for a ${machine}.\n\n` +
          `Artwork: ${artwork}\n` +
          `${intent ? `Intent: ${intent}\n` : ""}\n` +
          `Assign an operation to every element deliberately — outlines cut, detail lines score, ` +
          `filled areas engrave — and explain the assignment so the user can correct you.\n\n` +
          `Then emit the native project file for their machine's software. Flag any geometry that will ` +
          `misbehave: open paths that were meant to be filled, overlapping duplicate lines that would ` +
          `get cut twice, hairline strokes, or units that look wrong. Report the physical size in mm and ` +
          `confirm it fits the machine's work area.`
      )
  );

  server.registerPrompt(
    "troubleshoot-a-job",
    {
      title: "Troubleshoot a job that went wrong",
      description: "Diagnose a bad cut, weak engrave, or a machine that won't run.",
      argsSchema: {
        symptom: z.string().describe("What went wrong."),
        machine: z.string().optional(),
        material: z.string().optional(),
        settings: z.string().optional().describe("Settings used, if known.")
      }
    },
    ({ symptom, machine, material, settings }) =>
      user(
        `Something went wrong with a laser job.\n\n` +
          `Symptom: ${symptom}\n` +
          `${machine ? `Machine: ${machine}\n` : ""}` +
          `${material ? `Material: ${material}\n` : ""}` +
          `${settings ? `Settings used: ${settings}\n` : ""}\n` +
          `Call \`troubleshoot\` and \`search_knowledge\`, then work from most-likely to least-likely cause. ` +
          `Check the boring physical causes before the exotic ones — focus, dirty or cracked lens, material ` +
          `not flat, air assist off, belt tension, exhaust blocked — because they are what it usually is.\n\n` +
          `Give one specific change to try next, not a list of ten things at once. If the fix involves ` +
          `re-running settings, say exactly what to change and by how much.`
      )
  );

  server.registerPrompt(
    "material-safety-check",
    {
      title: "Material safety check",
      description: "Decide whether something is safe to put in a laser at all.",
      argsSchema: { material: z.string().describe("Material, coating, or object.") }
    },
    ({ material }) =>
      user(
        `Is it safe to laser: ${material}?\n\n` +
          `Call \`check_material_safety\` and read the \`laser://safety\` resource.\n\n` +
          `Pay attention to what the material might really be — "leatherette", "faux leather" and much ` +
          `flexible sheet stock are PVC; some plywood uses formaldehyde or chlorinated adhesives; painted, ` +
          `plated and coated metals behave completely differently from bare metal.\n\n` +
          `If it is prohibited, refuse clearly, explain the specific hazard, and offer a genuine alternative ` +
          `(different material, or a different process such as a blade cutter or CNC router). If you cannot ` +
          `identify the composition with confidence, say that, and tell them how to find out — an SDS from ` +
          `the supplier is the reliable answer.`
      )
  );
}
