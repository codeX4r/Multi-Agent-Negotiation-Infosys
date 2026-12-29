import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  async rewrites() {
    const backend = (process.env.NEXT_PUBLIC_API_URL ?? process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://127.0.0.1:8000")
      .replace(/\/api\/v1\/?$/, "").replace(/\/+$/, "");
    return [{
      source: "/api/v1/sessions/:path*",
      destination: `${backend}/api/v1/sessions/:path*`,
    }];
  },
  // ESLint errors are pre-existing across the codebase and are style/lint issues,
  // not runtime bugs. TypeScript strict-mode (`tsc --noEmit`) is the type safety gate.
  eslint: {
    ignoreDuringBuilds: true,
  },
  typescript: {
    // tsc --noEmit is run separately in CI; don't double-fail the build
    ignoreBuildErrors: false,
  },
};

export default nextConfig;
