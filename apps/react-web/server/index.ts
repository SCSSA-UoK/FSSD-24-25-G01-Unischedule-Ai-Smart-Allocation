import { appRoot, listenOptions } from "./config";
import express from "express";
import path from "node:path";
import { createApp } from "./app";
const app = createApp();
app.use(express.static(path.join(appRoot, "dist"), { index: false }));
app.use((req, res) => {
  if (req.method !== "GET" || path.extname(req.path)) { res.sendStatus(404); return; }
  res.setHeader("Cache-Control", "no-cache");
  res.sendFile(path.join(appRoot, "dist/index.html"));
});
const { port, host } = listenOptions();
app.listen(port, host, () => console.log(`UniSchedule AI: http://${host}:${port}`));
