/**
 * agent-cloid.ts — recognisable client order IDs.
 *
 * Hyperliquid cloids are 16 bytes. Ours are:
 *   "poot" (4 bytes) | version (1) | owner (1) | role (1) | random (9)
 *
 * The tag is how the agent tells its own orders from ones a person placed on
 * the same account: untagged orders are never cancelled or replaced by the
 * stop reconciler. Later phases (a human opening trades, the agent managing
 * exits) rely on the same distinction.
 */

const PREFIX = "706f6f74"; // "poot"
const VERSION = "01";

const OWNERS = { engine: "01", scalper: "02", scout: "03", operator: "04" } as const;
const ROLES = { entry: "01", exit: "02", stop: "03", kill: "04" } as const;

export type CloidOwner = keyof typeof OWNERS;
export type CloidRole = keyof typeof ROLES;
export type Cloid = `0x${string}`;

export interface CloidTag {
  owner: CloidOwner;
  role: CloidRole;
}

export function newAgentCloid(owner: CloidOwner, role: CloidRole): Cloid {
  const random = new Uint8Array(9);
  crypto.getRandomValues(random);
  const tail = Array.from(random, (b) => b.toString(16).padStart(2, "0")).join("");
  return `0x${PREFIX}${VERSION}${OWNERS[owner]}${ROLES[role]}${tail}`;
}

function keyFor<T extends string>(table: Record<T, string>, code: string): T | null {
  return (Object.keys(table) as T[]).find((key) => table[key] === code) ?? null;
}

/** Decode a cloid; null when it is missing or was not created by the agent. */
export function parseAgentCloid(cloid: string | null | undefined): CloidTag | null {
  const hex = cloid?.toLowerCase();
  if (!hex || !/^0x[0-9a-f]{32}$/.test(hex)) return null;
  if (hex.slice(2, 10) !== PREFIX || hex.slice(10, 12) !== VERSION) return null;
  const owner = keyFor(OWNERS, hex.slice(12, 14));
  const role = keyFor(ROLES, hex.slice(14, 16));
  return owner && role ? { owner, role } : null;
}
