import type { NextConfig } from "next";
import { demoIsAdmin } from "./src/lib/demo";

/**
 * `frame-ancestors` (and X-Frame-Options, for old browsers): no other site can show the wallet inside its own page.
 * There is no `script-src`: Privy, Coinflow and Transak load their own scripts and domains, and a wrong list breaks
 * sign-in or a payment. It belongs with the move to production.
 */
const securityHeaders = [
  { key: 'Content-Security-Policy', value: "frame-ancestors 'self'; object-src 'none'; base-uri 'self'" },
  { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Strict-Transport-Security', value: 'max-age=31536000' },
];

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  env: {
    // Spec 007 / ADR 0016: the browser only learns whether the demo account is an admin (so it doesn't sign in), never the list.
    NEXT_PUBLIC_DEMO_IS_ADMIN: String(demoIsAdmin(process.env.NEXT_PUBLIC_DEMO_EMAIL, process.env.ADMIN_EMAILS)),
  },
  headers: async () => [{ source: '/:path*', headers: securityHeaders }],
  partialPrefetching: true,
  turbopack: {
    // Keeps Next from taking ~/Applications (which has another package-lock) as the root
    root: __dirname,
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
