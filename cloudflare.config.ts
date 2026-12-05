import { bindings, defineConfig } from "cf/config";

export default defineConfig({
  worker: {
    name: "hmziq-diff",
    compatibilityDate: "2026-11-01",
    entrypoint: "./src/worker.ts",
    domains: ["diff.hmziq.rs"],
    workersDev: false,
    env: {
      SNAPSHOTS: bindings.r2({ name: "hmziq-diff" }),
    },
  },
});
