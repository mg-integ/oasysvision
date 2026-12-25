import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  // Customer PO files and brand invoices are uploaded through server actions (4 MB at most).
  experimental: { serverActions: { bodySizeLimit: "5mb" } },
};

export default nextConfig;
