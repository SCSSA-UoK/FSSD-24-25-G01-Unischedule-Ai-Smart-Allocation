import { appRoot, listenOptions } from "./config";
import express from "express";
import path from "node:path";
import { existsSync } from "node:fs";
import { createApp } from "./app";
const app = createApp();
if (!existsSync(path.join(appRoot, "dist/index.html"))) {
  console.error("The frontend build is missing. Run npm run build --prefix apps/react-web from the repository root, then start the website again.");
  process.exit(1);
}
app.use(express.static(path.join(appRoot, "dist"), { index: false }));
app.use((req, res) => {
  if (req.method !== "GET" || path.extname(req.path)) { res.sendStatus(404); return; }
  res.setHeader("Cache-Control", "no-cache");
  res.sendFile(path.join(appRoot, "dist/index.html"));
});
const { port, host } = listenOptions();
app.listen(port, host, () => console.log(`UniSchedule AI: http://${host}:${port}`)).once("error", error => {
  console.error("code" in error && error.code === "EADDRINUSE"
    ? `Website port ${port} is in use. Choose another port or stop the old UniSchedule terminal.`
    : "The website could not start. Check its host and port settings.");
  process.exitCode = 1;
});
