import { appRoot, listenOptions } from "./config";
import { createApp } from "./app";
import { createServer } from "vite";
const gatewayPort = Number(process.env.GATEWAY_PORT || "3100");
const gateway = createApp().listen(gatewayPort, "127.0.0.1");
const { host, port } = listenOptions();
try {
  const vite = await createServer({ root: appRoot, server: { host, port, strictPort: true } });
  await vite.listen();
  vite.printUrls();
  const stop = async () => { await vite.close(); gateway.close(); process.exit(); };
  process.once("SIGINT", stop); process.once("SIGTERM", stop);
} catch (error) { gateway.close(); throw error; }
