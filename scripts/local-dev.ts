import { stat } from "node:fs/promises";
import path from "node:path";
import { guessContentType } from "../src/sanitize";
import { handleDiffRequest, type SnapshotStore } from "../src/worker";

const ROOT = path.resolve(import.meta.dir, "../.local-snapshots");
const PORT = Number(process.env.PORT ?? "4333");

const localStore: SnapshotStore = {
  async get(key: string) {
    const cleanKey = key.replace(/^\/+/, "");
    const resolved = path.resolve(ROOT, cleanKey);
    if (!resolved.startsWith(ROOT)) return null;
    try {
      const info = await stat(resolved);
      if (!info.isFile()) return null;
      const file = Bun.file(resolved);
      return {
        body: file.stream(),
        contentType: guessContentType(cleanKey),
      };
    } catch {
      return null;
    }
  },
};

const server = Bun.serve({
  port: PORT,
  fetch(req) {
    return handleDiffRequest(req, localStore, { bypassManifestCache: true });
  },
});

console.log(`diff.hmziq.rs local preview -> http://localhost:${server.port}/`);
console.log(`serving frozen snapshots from ${ROOT}`);
