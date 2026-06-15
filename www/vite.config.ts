/// <reference types="vitest" />
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "path";
import { componentTagger } from "lovable-tagger";

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => ({
  server: { host: "::", port: 3000 },
  plugins: [react(), mode === "development" && componentTagger()].filter(Boolean),
  resolve: { alias: { "@": path.resolve(__dirname, "./src") } },
  // Explicitly specify entry file
  root: ".",
  publicDir: "public",
  build: {
    // Ensure build output directory is correct
    outDir: "dist",
    // Ensure asset paths are correct
    assetsDir: "assets",
    // Generate source map for debugging
    sourcemap: false,
    // Optimize build
    rollupOptions: {
      input: {
        main: path.resolve(__dirname, "index.html"),
        download: path.resolve(__dirname, "download/index.html"),
        alternative: path.resolve(__dirname, "text-expander-alternative/index.html"),
        supportTeams: path.resolve(__dirname, "text-expander-for-support-teams/index.html"),
        salesTeams: path.resolve(__dirname, "text-expander-for-sales-teams/index.html"),
        devTeams: path.resolve(__dirname, "text-expander-for-dev-teams/index.html"),
      },
      output: {
        manualChunks: (id) => {
          if (id.includes("node_modules")) {
            if (id.includes("react") || id.includes("react-dom")) {
              return "vendor";
            }
            if (id.includes("react-router")) {
              return "router";
            }
            if (id.includes("@radix-ui")) {
              return "ui";
            }
            return "vendor";
          }
        },
      },
    },
  },
  test: { globals: true, environment: "jsdom", setupFiles: ["./src/tests/setup.ts"], css: true },
}));
