import { getAddress } from "viem";

/**
 * The exact text a user signs to link a wallet to their account. Shared by
 * the server (verification) and the browser (generated and connected
 * wallets), so the two can never drift apart.
 */
export function buildLinkMessage(params: { email: string; address: string; nonce: string }): string {
  return [
    "pooter.world — link this wallet to your account",
    "",
    `Account: ${params.email}`,
    `Wallet: ${getAddress(params.address)}`,
    `Nonce: ${params.nonce}`,
    "",
    "Signing this proves you control the wallet. It costs nothing and grants",
    "pooter.world no ability to move your funds.",
  ].join("\n");
}
