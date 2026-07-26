import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const host = process.env.TAURI_DEV_HOST;

function getManualChunk(id) {
  if (/\/src\/i18n\/(?:en|ja|ko|zh-CN|zh-TW)\.ts$/.test(id)) {
    return "app-locales";
  }

  if (!id.includes("node_modules")) {
    return undefined;
  }

  const packagePath = id.split("node_modules/")[1];
  const packageSegments = packagePath.split("/");
  const packageName =
    packageSegments[0].startsWith("@") ? `${packageSegments[0]}/${packageSegments[1]}` : packageSegments[0];

  if (packageName.startsWith("@tauri-apps/")) {
    return "vendor-tauri";
  }

  if (packageName.startsWith("@radix-ui/")) {
    return "vendor-radix";
  }

  if (["react", "react-dom", "scheduler"].includes(packageName)) {
    return "vendor-react";
  }

  return "vendor";
}

// https://vitejs.dev/config/
export default defineConfig(async () => ({
  plugins: [react()],

  // Vite options tailored for Tauri development and only applied in `tauri dev` or `tauri build`
  // 1. prevent vite from obscuring rust errors
  clearScreen: false,

  // 2. tauri expects a fixed port, fail if that port is not available
  server: {
    port: 1420,
    strictPort: true,
    // HMR over network (TAURI_DEV_HOST) for mobile / LAN development
    host: host || false,
    hmr: host ? { protocol: "ws", host, port: 1421 } : undefined,
    // 3. tell vite to ignore watching `src-tauri`
    watch: { ignored: ["**/src-tauri/**"] },
  },

  // Expose VITE_* and TAURI_* env vars to client code
  envPrefix: ["VITE_", "TAURI_"],

  build: {
    // Platform-specific browser targets
    target: process.env.TAURI_PLATFORM === "windows" ? "chrome105" : "safari13",
    // Skip minification in debug builds for faster iteration
    minify: !process.env.TAURI_DEBUG ? "esbuild" : false,
    // Source maps only in debug builds
    sourcemap: !!process.env.TAURI_DEBUG,
    // Vendor chunk splitting
    rollupOptions: { output: { manualChunks: getManualChunk } },
  },
}));
