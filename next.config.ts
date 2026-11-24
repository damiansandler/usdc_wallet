import type { NextConfig } from "next";
import { demoIsAdmin } from "./src/lib/demo";

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  env: {
    // Spec 007 / ADR 0016: el navegador solo sabe si la cuenta demo es admin (para no entrar), nunca la lista.
    NEXT_PUBLIC_DEMO_IS_ADMIN: String(demoIsAdmin(process.env.NEXT_PUBLIC_DEMO_EMAIL, process.env.ADMIN_EMAILS)),
  },
  partialPrefetching: true,
  turbopack: {
    // Evita que Next tome ~/Applications (que tiene otro package-lock) como raíz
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
