import { defineConfig } from "vitest/config";
import { resolve } from "path";
import os from "node:os";
import { fileURLToPath } from "url";
import * as vite from "vite";

const __dirname = fileURLToPath(new URL(".", import.meta.url));

// The dashboard components are JSX inside .js files (Next.js compiles them that
// way). Only the few render tests import them, so only that folder is parsed as
// JSX. Vite 8 compiles with oxc, Vite 7 and older with esbuild.
const DASHBOARD_JS = /src\/app\/\(dashboard\)\/.*\.js$/;
const jsxInDashboard = vite.rolldownVersion
  ? { oxc: { include: DASHBOARD_JS, exclude: /node_modules/, lang: "jsx", jsx: { runtime: "automatic" } } }
  : { esbuild: { include: DASHBOARD_JS, exclude: /node_modules/, loader: "jsx", jsx: "automatic" } };

export default defineConfig({
  ...jsxInDashboard,
  test: {
    environment: "node",
    globals: true,
    // Tests must never touch the real user DB (~/.9router): point DATA_DIR at a
    // throwaway directory for the whole run, otherwise fixtures write rows into
    // the live database (seeded keys/connections leak into production).
    env: {
      DATA_DIR: resolve(os.tmpdir(), "9router-test-data-" + process.pid),
    },
    include: ["**/*.test.js"],
    // Don't scan into git worktrees nested under .claude/ - they carry their
    // own copies of the test files but lack an installed node_modules (open-sse,
    // etc.), which makes provider imports fail during collection.
    exclude: ["**/node_modules/**", "**/.claude/**", "**/dist/**"],
    // Allow many it.concurrent cases (real provider smoke runs ~50 providers in parallel)
    maxConcurrency: 60,
    // Suppress noisy console output from handlers under test
    silent: false,
  },
  resolve: {
    // Use array form so subpath aliases (e.g. "@/lib/db/index.js") resolve correctly.
    alias: [
      { find: /^open-sse\//, replacement: resolve(__dirname, "../open-sse") + "/" },
      { find: "open-sse", replacement: resolve(__dirname, "../open-sse") },
      { find: /^@\//, replacement: resolve(__dirname, "../src") + "/" },
    ],
  },
});
