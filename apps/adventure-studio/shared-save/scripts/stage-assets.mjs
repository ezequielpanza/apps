import { cp, mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const appDir = path.resolve(scriptDir, "../..");
const outputDir = path.resolve(appDir, "..", "adventure-studio-shared-save-preview-assets");
const sharedClientFiles = new Set(["client.js", "runtime.js", "shared-save.css"]);

await rm(outputDir, { recursive: true, force: true });
await mkdir(outputDir, { recursive: true });
await cp(appDir, outputDir, {
  recursive: true,
  filter(source) {
    const relative = path.relative(appDir, source).split(path.sep);
    if (relative[0] === "shared-save" && relative.length > 1) return relative.length === 2 && sharedClientFiles.has(relative[1]);
    return !relative.some((part) => part === "node_modules" || part === ".wrangler");
  },
});
