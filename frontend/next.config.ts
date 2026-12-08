import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // react-pdf ships ESM that Next's server compiler needs to transpile.
  transpilePackages: ["react-pdf", "pdfjs-dist"],
};

export default nextConfig;
