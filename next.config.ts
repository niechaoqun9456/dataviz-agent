import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  // libpg-query loads a WebAssembly build of the Postgres parser at runtime; bundling breaks that.
  serverExternalPackages: ['libpg-query'],
  turbopack: {
    rules: {
      '*.css': { loaders: ['@tailwindcss/turbopack'] },
    },
  },
};

export default nextConfig;
