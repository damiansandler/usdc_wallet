import type { NextConfig } from "next";
import { demoIsAdmin } from "./src/lib/demo";

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  env: {
    // Spec 007 / ADR 0016: the browser only learns whether the demo account is an admin (so it doesn't sign in), never the list.
    NEXT_PUBLIC_DEMO_IS_ADMIN: String(demoIsAdmin(process.env.NEXT_PUBLIC_DEMO_EMAIL, process.env.ADMIN_EMAILS)),
  },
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
