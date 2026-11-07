import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  transpilePackages: ["@vijor/ui"],
  poweredByHeader: false,
  reactStrictMode: true,
};

export default nextConfig;
