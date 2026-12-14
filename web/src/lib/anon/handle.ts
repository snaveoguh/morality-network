// Per-thread handle key and display name (docs/PRIVACY_SPEC.md §2b).
//
//   threadKey  = keccak256(abi.encode(seed, "pooter.handle.v1", entityHash))
//   handleAddr = address(threadKey)       — the pseudonym onchain
//   display    = words(handleAddr), colour = hash(handleAddr)
//
// Pure and deterministic: the same seed gives the same handle on any device.

import {
  encodeAbiParameters,
  getAddress,
  hexToBytes,
  keccak256,
  pad,
  type Address,
  type Hex,
} from "viem";
import { privateKeyToAddress } from "viem/accounts";

export const HANDLE_KEY_DOMAIN = "pooter.handle.v1";

export function deriveThreadKey(seed: Hex, entityHash: Hex): Hex {
  return keccak256(
    encodeAbiParameters(
      [{ type: "bytes32" }, { type: "string" }, { type: "bytes32" }],
      [seed, HANDLE_KEY_DOMAIN, entityHash],
    ),
  );
}

export function deriveHandleAddress(seed: Hex, entityHash: Hex): Address {
  return privateKeyToAddress(deriveThreadKey(seed, entityHash));
}

/** P1 pseudonym as stored onchain: bytes32(uint160(handleAddr)). */
export function pseudonymOf(handle: Address): Hex {
  return pad(handle.toLowerCase() as Hex, { size: 32 });
}

/** Inverse of pseudonymOf: the low 20 bytes. */
export function handleFromPseudonym(pseudonym: Hex): Address {
  return getAddress(`0x${pseudonym.slice(-40)}`);
}

// 64 × 64 × 100 ≈ 410k names. Collisions are possible and harmless: the
// handle address, not the name, is what the contract checks.
const ADJECTIVES = [
  "amber", "ashen", "azure", "bitter", "blithe", "brave", "brisk", "calm",
  "candid", "cobalt", "copper", "crimson", "dapper", "deft", "dusky", "eager",
  "ember", "fabled", "fallow", "fierce", "frosty", "gentle", "gilded", "glassy",
  "golden", "hazel", "hollow", "humble", "idle", "inky", "jade", "jolly",
  "keen", "lucid", "lunar", "mellow", "misty", "mossy", "nimble", "noble",
  "ochre", "olive", "pale", "plucky", "quiet", "rapid", "rosy", "rustic",
  "sable", "scarlet", "silent", "silver", "solar", "stark", "stormy", "sunny",
  "tawny", "tidal", "umber", "velvet", "vivid", "wary", "wild", "witty",
] as const;

const NOUNS = [
  "badger", "bear", "beetle", "bison", "crane", "crow", "deer", "dove",
  "eagle", "eel", "elk", "falcon", "ferret", "finch", "fox", "frog",
  "gecko", "goose", "hare", "hawk", "heron", "ibis", "jackal", "jay",
  "koala", "lark", "lemur", "lynx", "magpie", "marten", "mink", "mole",
  "moose", "moth", "newt", "otter", "owl", "panda", "pike", "plover",
  "puffin", "quail", "raven", "robin", "salmon", "seal", "shrew", "skunk",
  "sloth", "snail", "sparrow", "stoat", "swan", "tapir", "tern", "toad",
  "trout", "vole", "walrus", "weasel", "whale", "wolf", "wren", "yak",
] as const;

export interface HandleDisplay {
  name: string;
  /** CSS colour for the dot. */
  colour: string;
}

export function handleDisplay(handle: Address): HandleDisplay {
  const h = hexToBytes(keccak256(handle.toLowerCase() as Hex));
  const name = `${ADJECTIVES[h[0] % 64]}-${NOUNS[h[1] % 64]}-${((h[2] << 8) | h[3]) % 100}`;
  const hue = ((h[4] << 8) | h[5]) % 360;
  return { name, colour: `hsl(${hue} 65% 45%)` };
}
