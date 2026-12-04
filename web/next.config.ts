import type { NextConfig } from "next";

/**
 * STATIC_EXPORT=1 builds the site as plain files in out/, for Firebase Hosting (Google's free static hosting,
 * no server and no billing). The site needs nothing from a server: the newest release is fetched by the
 * visitor's browser. Without it, the build is the usual one.
 */
const isStaticExport = process.env.STATIC_EXPORT === "1";

const nextConfig: NextConfig = {
  ...(isStaticExport
    ? {
        output: "export",
        // No image server on static hosting: images are served as they are.
        images: { unoptimized: true },
        // Each page as its own folder with an index.html, which static hosts serve without rewrites.
        trailingSlash: true,
      }
    : {
        cacheComponents: true,
        partialPrefetching: true,
      }),
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
