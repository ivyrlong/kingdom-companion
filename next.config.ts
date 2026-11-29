import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  // Next.js standalone snapshots the public/ directory contents at
  // process startup, so admin-uploaded images written at runtime are
  // invisible to the static handler until the container restarts. Route
  // every /uploads/* request through our own file-streaming handler so
  // the on-disk directory is the source of truth, not that snapshot.
  async rewrites() {
    return {
      beforeFiles: [
        { source: "/uploads/:path*", destination: "/api/uploads/:path*" },
      ],
      afterFiles: [],
      fallback: [],
    };
  },
};

export default nextConfig;
