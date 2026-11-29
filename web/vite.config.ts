import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// O site é só o front-end; o Worker (src/worker) é empacotado pelo wrangler, não pelo Vite.
export default defineConfig({
  plugins: [react()],
  build: { outDir: "dist", emptyOutDir: true, sourcemap: false },
});
