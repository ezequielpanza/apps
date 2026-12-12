import os from "node:os";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

let restrictedNetworkInterfaces = false;
try {
  os.networkInterfaces();
} catch (error) {
  if (error?.code !== "ERR_SYSTEM_ERROR") throw error;
  restrictedNetworkInterfaces = true;
}

const require = createRequire(import.meta.url);
const cli = path.resolve(path.dirname(require.resolve("wrangler")), "../bin/wrangler.js");
const env = { ...process.env };
if (restrictedNetworkInterfaces) {
  const preload = pathToFileURL(path.join(path.dirname(fileURLToPath(import.meta.url)), "local-loopback-preload.mjs")).href;
  env.NODE_OPTIONS = `${env.NODE_OPTIONS || ""} --import=${preload}`.trim();
}
const args = process.argv.slice(2);
if (!args.includes("--port")) args.push("--port", env.AS_PREVIEW_PORT || "8788");
const child = spawn(process.execPath, [cli, ...args], { stdio: "inherit", env });
child.on("exit", (code, signal) => { process.exitCode = signal ? 1 : code ?? 0; });
