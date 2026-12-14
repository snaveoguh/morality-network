// AnonComments ABI (docs/PRIVACY_SPEC.md §2d). The contract is built on
// `feat/anon-comments-contract`; this file must match its interface exactly.
// Phase 1 surface only: postProven (Phase 2) is added with the circuit.

export const ANON_COMMENTS_ABI = [
  {
    type: "function",
    name: "postSigned",
    stateMutability: "nonpayable",
    inputs: [
      { name: "entityHash", type: "bytes32" },
      { name: "content", type: "string" },
      { name: "parentId", type: "uint256" },
      { name: "handle", type: "address" },
      { name: "nonce", type: "uint256" },
      { name: "deadline", type: "uint256" },
      { name: "sig", type: "bytes" },
    ],
    outputs: [{ name: "id", type: "uint256" }],
  },
  {
    type: "function",
    name: "getEntityComments",
    stateMutability: "view",
    inputs: [
      { name: "entityHash", type: "bytes32" },
      { name: "offset", type: "uint256" },
      { name: "limit", type: "uint256" },
    ],
    outputs: [{ name: "", type: "uint256[]" }],
  },
  {
    type: "function",
    name: "getEntityCommentCount",
    stateMutability: "view",
    inputs: [{ name: "entityHash", type: "bytes32" }],
    outputs: [{ name: "", type: "uint256" }],
  },
  {
    type: "function",
    name: "getComment",
    stateMutability: "view",
    inputs: [{ name: "id", type: "uint256" }],
    outputs: [
      {
        name: "",
        type: "tuple",
        components: [
          { name: "entityHash", type: "bytes32" },
          { name: "pseudonym", type: "bytes32" },
          { name: "parentId", type: "uint256" },
          { name: "content", type: "string" },
          { name: "timestamp", type: "uint64" },
          { name: "mode", type: "uint8" },
          { name: "postIndex", type: "uint8" },
          { name: "exists", type: "bool" },
        ],
      },
    ],
  },
  {
    type: "function",
    name: "usedNonce",
    stateMutability: "view",
    inputs: [
      { name: "", type: "address" },
      { name: "", type: "uint256" },
    ],
    outputs: [{ name: "", type: "bool" }],
  },
  {
    type: "event",
    name: "AnonCommentCreated",
    inputs: [
      { name: "id", type: "uint256", indexed: true },
      { name: "entityHash", type: "bytes32", indexed: true },
      { name: "pseudonym", type: "bytes32", indexed: true },
      { name: "parentId", type: "uint256", indexed: false },
      { name: "mode", type: "uint8", indexed: false },
    ],
  },
] as const;
