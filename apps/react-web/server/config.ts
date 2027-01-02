import dotenv from "dotenv";
import { fileURLToPath } from "node:url";
dotenv.config({ path: process.env.FRONTEND_ENV_FILE || fileURLToPath(new URL("../.env", import.meta.url)), quiet: true });
export const appRoot = fileURLToPath(new URL("../", import.meta.url));
export function listenOptions() {
  const args = process.argv.slice(2);
  const option = (name: string) => { const index = args.indexOf(name); return index >= 0 ? args[index + 1] : undefined; };
  const port = Number(option("--port") || process.env.PORT || "3000");
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid frontend port");
  return { port, host: option("--host") || process.env.HOST || "127.0.0.1" };
}
