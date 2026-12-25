import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";

const python = resolve(process.platform === "win32" ? ".venv/Scripts/python.exe" : ".venv/bin/python");
if (!existsSync(python)) throw new Error("Create .venv and install shopping-agent.requirements.txt first.");

const args = ["-m", "uvicorn", "shopping_agent.service:app", "--host", "127.0.0.1", "--port", "8090"];
if (existsSync(".env.agent")) args.push("--env-file", ".env.agent");
const child = spawn(python, args, { stdio: "inherit" });
for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => child.kill(signal));
child.on("exit", code => { process.exitCode = code ?? 0; });
