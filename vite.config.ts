import { defineConfig } from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "path";
import { componentTagger } from "lovable-tagger";

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => ({
  server: {
    host: "::",
    port: 8080,
  },
  plugins: [react(), mode === "development" && componentTagger()].filter(Boolean),
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  build: {
    rollupOptions: {
      output: {
        // Keep large authoring/export libraries out of the main application chunk.
        // Vite's import-analysis parser fails on the combined minified bundle.
        manualChunks(id) {
          if (!id.includes("/node_modules/")) return;
          if (/\/node_modules\/survey-[^/]+\//.test(id)) return "survey";
          if (id.includes("/node_modules/xlsx/")) return "spreadsheet";
          if (/\/node_modules\/jspdf(?:-autotable)?\//.test(id)) return "pdf";
        },
      },
    },
  },
}));
