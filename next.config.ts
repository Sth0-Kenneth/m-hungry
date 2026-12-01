import type { NextConfig } from "next";

// Baseline security headers. The CSP below only restricts framing, <base>,
// form targets and plugins; a full script-src policy is not set because
// tesseract.js and Firebase load code from external CDNs.
const securityHeaders = [
  {
    key: "Content-Security-Policy",
    value: "frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'",
  },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(self), microphone=(), geolocation=(), payment=()" },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
];

// Signed-in pages (the (app) route group) must not be stored by the browser,
// so pressing Back after logout cannot show a cached copy of private data.
// no-store also makes most browsers skip the back/forward cache for them.
const privatePageHeaders = [
  { key: "Cache-Control", value: "private, no-store, max-age=0, must-revalidate" },
];
const privatePageSources = [
  "/dashboard",
  "/inventory",
  "/purchases",
  "/recipes",
  "/scan",
  "/settings",
  "/usage",
].flatMap((path) => [path, `${path}/:path*`]);

const nextConfig: NextConfig = {
  // Load the MySQL driver from node_modules at runtime instead of bundling it
  // (it requires charset encodings dynamically).
  serverExternalPackages: ["mysql2"],
  turbopack: {
    root: process.cwd(),
  },
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      ...privatePageSources.map((source) => ({ source, headers: privatePageHeaders })),
    ];
  },
};

export default nextConfig;
