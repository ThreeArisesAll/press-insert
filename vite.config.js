import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

function getManualChunk(id) {
  if (!id.includes("node_modules")) {
    return undefined;
  }

  const packagePath = id.split("node_modules/")[1];
  const packageSegments = packagePath.split("/");
  const packageName = packageSegments[0].startsWith("@")
    ? `${packageSegments[0]}/${packageSegments[1]}`
    : packageSegments[0];

  if (packageName.startsWith("@dnd-kit/")) {
    return "vendor-dnd";
  }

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
  //
  // 1. prevent vite from obscuring rust errors
  clearScreen: false,
  // 2. tauri expects a fixed port, fail if that port is not available
  server: {
    port: 1420,
    strictPort: true,
    watch: {
      // 3. tell vite to ignore watching `src-tauri`
      ignored: ["**/src-tauri/**"],
    },
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks: getManualChunk,
      },
    },
  },
}));
