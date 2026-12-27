import { appRoot, listenOptions } from "./config";
import { createApp } from "./app";
import { createServer, type ViteDevServer } from "vite";
import type { Server } from "node:http";

async function start() {
  const { host, port } = listenOptions();
  const gatewayValue = process.env.GATEWAY_PORT || "3100";
  const gatewayPort = Number(gatewayValue);
  if (!/^\d+$/.test(gatewayValue) || !Number.isInteger(gatewayPort) || gatewayPort < 1 || gatewayPort > 65535 || gatewayPort === port) {
    throw new Error("GATEWAY_PORT must be a valid port different from the website port.");
  }
  let gateway: Server | undefined;
  let vite: ViteDevServer | undefined;
  let closing: Promise<void> | undefined;
  function close() {
    closing ??= (async () => {
      await vite?.close();
      if (gateway?.listening) await new Promise<void>(resolve => gateway!.close(() => resolve()));
    })();
    return closing;
  }
  try {
    // Wait for the gateway before advertising the website. Never reuse an old listener.
    gateway = await new Promise<Server>((resolve, reject) => {
      const facilitiesEditEnabled = process.env.FACILITIES_EDIT_ENABLED === "1" && process.env.NODE_ENV === "development"
        && host === "127.0.0.1";
      const server = createApp({ facilitiesEditEnabled }).listen(gatewayPort, "127.0.0.1");
      server.once("listening", () => resolve(server));
      server.once("error", reject);
    });
    vite = await createServer({ root: appRoot, server: { host, port, strictPort: true } });
    await vite.listen();
    vite.printUrls();
    const stop = () => { void close().then(() => process.exit(0)); };
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
    if (process.connected) process.on("message", message => {
      if (message && typeof message === "object" && "type" in message && message.type === "unischedule:stop") stop();
    });
  } catch (error) {
    await close();
    if (error && typeof error === "object" && "code" in error && error.code === "EADDRINUSE") {
      throw new Error(`Gateway port ${gatewayPort} is in use. Stop the old UniSchedule terminal or choose another GATEWAY_PORT.`);
    }
    throw error;
  }
}

start().catch(error => {
  console.error(error instanceof Error ? error.message : "The website could not start.");
  process.exitCode = 1;
});
