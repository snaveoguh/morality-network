// Browser stand-in for Node's `fs` (see next.config.ts → turbopack.resolveAlias).
// Anchor's browser build still contains `require("fs")` inside NodeWallet.local(),
// a code path the site never calls.
const empty = {};
export default empty;
