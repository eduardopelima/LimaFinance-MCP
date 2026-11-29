import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { mockApi } from "./mock/plugin";

// O site é só o front-end; o Worker (src/worker) é empacotado pelo wrangler, não pelo Vite.
// `vite --mode mock` (npm run mock): dados fictícios para navegar localmente, sem login nem Workers.
// O plugin só existe no servidor de desenvolvimento (apply: "serve"): nada de mock entra no build.
export default defineConfig(({ mode }) => ({
  plugins: [react(), ...(mode === "mock" ? [mockApi()] : [])],
  server: { port: 5173, strictPort: false },
  build: { outDir: "dist", emptyOutDir: true, sourcemap: false },
}));
