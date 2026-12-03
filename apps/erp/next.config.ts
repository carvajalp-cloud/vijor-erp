import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  transpilePackages: ["@vijor/ui"],
  poweredByHeader: false,
  reactStrictMode: true,
  // Gastos: the invoice photo (shrunk by the browser) or a PDF of up to 4 MB goes through a server action
  experimental: { serverActions: { bodySizeLimit: "5mb" } },
};

export default nextConfig;
