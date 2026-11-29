// Testes do Worker em Node puro (só APIs Web padrão: fetch, Request, crypto.subtle). Sem plugins do Vite.
export default {
  test: { include: ["test/**/*.test.ts"], environment: "node" },
};
