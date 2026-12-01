import type { NextConfig } from "next";
import path from "path";

const nextConfig: NextConfig = {
  turbopack: {
    // Pin workspace root to web/ so Turbopack resolves node_modules
    // from here instead of the parent morality.network-master/ dir.
    // @pooter/wallet lives at web/packages/wallet (inside this root) so
    // web-rooted Railway builds see it too.
    root: path.resolve(__dirname),
    // Claim Ledger markets: Anchor's browser build references Node's `fs`
    // in a wallet helper the site never calls. Give the browser an empty
    // module; server code keeps the real one.
    resolveAlias: {
      fs: { browser: "./src/lib/pm-amm/empty-module.ts" },
    },
  },
  // Prerendering pulls RSS, fonts and AI digests over the network; when
  // upstreams are slow the default 60s per page fails the whole build.
  staticPageGenerationTimeout: 180,
};

export default nextConfig;
