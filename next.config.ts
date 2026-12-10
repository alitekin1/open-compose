import type { NextConfig } from "next";
import { fileURLToPath } from "node:url";

const config: NextConfig = {
  agentRules: false,
  devIndicators: false,
  turbopack: { root: fileURLToPath(new URL(".", import.meta.url)) },
  experimental: { agentUpgrade: false },
  outputFileTracingIncludes: { "/api/**": ["./vendor/gog"], "/mcp": ["./vendor/gog"] },
  poweredByHeader: false,
  serverExternalPackages: ["teleproto", "imapflow", "nodemailer", "mailparser"],
  async headers() {
    return [{
      source: "/:path*",
      headers: [
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "X-Frame-Options", value: "DENY" },
        { key: "Referrer-Policy", value: "no-referrer" },
      ],
    }];
  },
};
export default config;
