import type { NextConfig } from "next";
import path from "node:path";

const nextConfig: NextConfig = {
  // The directory and seed share the canonical room data at repository root.
  turbopack: { root: path.resolve(__dirname, "../..") },
  async rewrites() {
    return [
      {
        source: "/platform-api/:path*",
        destination: `${process.env.PLATFORM_API_URL || "http://localhost:8081"}/api/:path*`,
      },
    ];
  },
};

export default nextConfig;
