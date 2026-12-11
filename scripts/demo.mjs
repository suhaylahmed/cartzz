import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

const port = Number(process.argv[2] ?? "3000");
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid local port.");
const path = resolve(".demo-data");
await mkdir(path, { recursive: true });
const secretPath = resolve(path, "session-secret");
try { await writeFile(secretPath, randomBytes(32).toString("hex"), { flag: "wx", mode: 0o600 }); }
catch (error) { if (error.code !== "EEXIST") throw error; }
const child = spawn(process.execPath, ["node_modules/next/dist/bin/next", "dev", "--hostname", "127.0.0.1", "--port", String(port)], {
  stdio: "inherit",
  env: {
    ...process.env, NEXT_TELEMETRY_DISABLED: "1", NEXT_PUBLIC_APP_ORIGIN: "http://127.0.0.1:" + port,
    CARTFOLIO_DEMO: "1", CARTFOLIO_DEMO_DATA: resolve(path, "postgres"),
    CARTFOLIO_DEMO_SECRET: (await readFile(secretPath, "utf8")).trim()
  }
});
child.on("exit", code => { process.exitCode = code ?? 0; });
