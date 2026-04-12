/// <reference types="vitest" />
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "path";
import { componentTagger } from "lovable-tagger";

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => ({
  server: {
    host: "::",
    port: 3000,
  },
  plugins: [react(), mode === "development" && componentTagger()].filter(Boolean),
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  // 明确指定入口文件
  root: ".",
  publicDir: "public",
  build: {
    // 确保构建输出目录正确
    outDir: "dist",
    // 确保资源路径正确
    assetsDir: "assets",
    // 生成 source map 用于调试
    sourcemap: false,
    // 优化构建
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
  test: {
    globals: true,
    environment: "jsdom",
    setupFiles: ["./src/tests/setup.ts"],
    css: true,
  },
}));
