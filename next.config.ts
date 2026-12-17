import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  // Both load native or WebAssembly code at runtime, which bundling breaks:
  // libpg-query (the Postgres parser) and @resvg/resvg-js (chart PNGs for the self-check).
  serverExternalPackages: ['libpg-query', '@resvg/resvg-js'],
  turbopack: {
    rules: {
      '*.css': { loaders: ['@tailwindcss/turbopack'] },
    },
  },
};

export default nextConfig;
