import { spawn } from "node:child_process";
import { mkdtemp, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "esbuild";

const data = await mkdtemp(join(tmpdir(), "open-compose-tests-"));
const cacheDir = join(process.cwd(), "node_modules", ".cache");
await mkdir(cacheDir, { recursive: true });
const buildDir = await mkdtemp(join(cacheDir, "open-compose-tests-"));
const suites = ["telegram"];
try {
  await build({
    entryPoints: suites.map(suite => `tests/${suite}.test.ts`), outdir: buildDir, outExtension: { ".js": ".mjs" },
    bundle: true, alias: { "next/server": "next/server.js" }, packages: "external", platform: "node", format: "esm", sourcemap: "inline", logLevel: "warning",
  });
  const env = {
    ...process.env, OPEN_COMPOSE_URL: "http://127.0.0.1:3000", OPEN_COMPOSE_DATA_DIR: data, OPEN_COMPOSE_KEY: "a".repeat(64),
    VERCEL: "", OPEN_COMPOSE_CONVEX_URL: "", OPEN_COMPOSE_CONVEX_SECRET: "",
  };
  const child = spawn(process.execPath, ["--enable-source-maps", "--test", "--test-concurrency=1", ...suites.map(suite => join(buildDir, `${suite}.test.mjs`))], { env, stdio: "inherit" });
  process.exitCode = await new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", code => resolve(code ?? 1));
  });
} finally {
  await Promise.all([rm(data, { recursive: true, force: true }), rm(buildDir, { recursive: true, force: true })]);
}
