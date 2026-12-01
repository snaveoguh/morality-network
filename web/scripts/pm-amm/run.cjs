#!/usr/bin/env node
// Launcher for the TypeScript scripts in this folder.
// Outside Next.js two things need pointing in the right direction:
//   - the pm-AMM SDK's ESM build imports names Node cannot see in Anchor's
//     CommonJS package, so the SDK's own CommonJS build is used instead;
//   - "server-only" throws outside a React Server Component.
// jiti aliases must be absolute paths, hence this file rather than an env var.
/* eslint-disable @typescript-eslint/no-require-imports */
const path = require("node:path");
const { createJiti } = require("jiti");

const web = path.join(__dirname, "..", "..");
const sdk = path.join(web, "node_modules", "@pm-amm", "sdk", "dist");
const jiti = createJiti(__filename, {
  // Loaded by Node itself: jiti's interop would touch Anchor's lazy `workspace`
  // export, which reads an Anchor.toml this project does not have.
  nativeModules: ["@anchor-lang/core"],
  alias: {
    "@pm-amm/sdk/math": path.join(sdk, "math.cjs"),
    "@pm-amm/sdk": path.join(sdk, "index.cjs"),
    "server-only": path.join(web, "scripts", "server-only-shim.cjs"),
  },
});

const script = process.argv[2];
if (!script) {
  console.error("usage: node scripts/pm-amm/run.cjs <script.ts> [args]");
  process.exit(1);
}
process.argv.splice(2, 1);
jiti.import(path.resolve(script)).catch((error) => {
  console.error(error);
  process.exit(1);
});
