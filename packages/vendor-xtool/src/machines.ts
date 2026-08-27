/**
 * xTool machine catalog.
 *
 * Extends the kernel `Machine` shape with the two xTool-specific fields the
 * `.xcs` writer needs: the internal model code (`extId`) and display name
 * (`extName`) that Studio/XCS uses to target a device.
 */
import { machineKey, type Machine } from "@laser-mcp/kernel";
import machinesData from "./data/machines.json";

export interface XToolMachine extends Machine {
  /** xTool internal model code written to .xcs `extId`, when verified. */
  xcs_ext_id?: string;
  /** xTool model display name written to .xcs `extName`, when verified. */
  xcs_ext_name?: string;
}

export const xtoolMachines = machinesData as unknown as XToolMachine[];

const idKey = (id: string): string =>
  id.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/**
 * Resolve an xTool machine by id or display name.
 *
 * Uses the kernel's normalization so "xTool D1 Pro 20W" and "d1-pro" both land
 * on the same record, and prefers the most specific word-boundary match so
 * "D1 Pro" never resolves to "D1".
 */
export function getXToolMachine(idOrName: string): XToolMachine | undefined {
  const q = machineKey(idOrName);
  if (!q) return undefined;

  const exact = xtoolMachines.find(
    (m) => idKey(m.id) === q || machineKey(m.name) === q
  );
  if (exact) return exact;

  const scored = xtoolMachines
    .map((m) => ({ m, k: idKey(m.id) }))
    .filter(({ k }) => q === k || q.startsWith(`${k} `) || k.startsWith(`${q} `))
    .sort((a, b) => b.k.length - a.k.length);
  if (scored[0]) return scored[0].m;

  return xtoolMachines.find((m) => machineKey(m.name).includes(q));
}
