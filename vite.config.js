import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { readFileSync } from "node:fs";

export default defineConfig({
  plugins: [
    react(),
    {
      name: "dependency-licenses",
      generateBundle() {
        const packages = ["react", "react-dom", "scheduler", "lucide-react"];
        const source = packages
          .map(
            (name) =>
              name +
              "\n\n" +
              readFileSync("node_modules/" + name + "/LICENSE", "utf8"),
          )
          .join("\n\n");
        this.emitFile({
          type: "asset",
          fileName: "THIRD_PARTY_LICENSES.txt",
          source,
        });
      },
    },
  ],
  build: { minify: "terser", terserOptions: { format: { comments: false } } },
  server: {
    host: "0.0.0.0",
    allowedHosts: [".e2b.app", "localhost", "127.0.0.1"],
    proxy: {
      "/api": "http://127.0.0.1:3000",
      "/hooks": "http://127.0.0.1:3000",
      "/health": "http://127.0.0.1:3000",
    },
  },
});
