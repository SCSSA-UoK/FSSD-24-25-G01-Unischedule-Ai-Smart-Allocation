import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, fileURLToPath(new URL(".", import.meta.url)), "");
  const target = `http://127.0.0.1:${process.env.GATEWAY_PORT || env.GATEWAY_PORT || "3100"}`;
  return {
    plugins: [react()],
    resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
    server: { proxy: { "/platform-api": { target }, "/allocation/api": { target }, "/api/facilities": { target } } },
  };
});
