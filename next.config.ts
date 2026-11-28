import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // self-contained server bundle, so the runtime image needs no node_modules
  output: "standalone",
  serverExternalPackages: ["mammoth", "bcryptjs"],
  experimental: {
    serverActions: { bodySizeLimit: "25mb" },
  },
};

export default nextConfig;
