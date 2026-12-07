#!/usr/bin/env node
// Starts the FastAPI backend (:8000) and the Next.js frontend (:3000) together.
// Uses backend/.venv if it exists, otherwise python3 / python from PATH.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const win = process.platform === "win32";
const venvPython = join(root, "backend", ".venv", win ? "Scripts" : "bin", win ? "python.exe" : "python");
const python = existsSync(venvPython) ? venvPython : win ? "python" : "python3";

const procs = [
  { name: "api", color: "\x1b[36m", cmd: python, args: ["-m", "uvicorn", "main:app", "--reload", "--port", "8000"], cwd: join(root, "backend") },
  { name: "web", color: "\x1b[35m", cmd: win ? "npm.cmd" : "npm", args: ["run", "dev"], cwd: join(root, "frontend") },
];

const children = procs.map(({ name, color, cmd, args, cwd }) => {
  const child = spawn(cmd, args, { cwd, env: process.env, shell: false });
  const tag = `${color}[${name}]\x1b[0m `;
  const pipe = (stream, out) =>
    stream.on("data", (buf) => buf.toString().split(/\r?\n/).filter(Boolean).forEach((l) => out.write(tag + l + "\n")));
  pipe(child.stdout, process.stdout);
  pipe(child.stderr, process.stderr);
  child.on("exit", (code) => {
    process.stdout.write(`${tag}exited with code ${code}\n`);
    shutdown(code ?? 0);
  });
  child.on("error", (err) => {
    process.stderr.write(`${tag}failed to start: ${err.message}\n`);
    shutdown(1);
  });
  return child;
});

let stopping = false;
function shutdown(code) {
  if (stopping) return;
  stopping = true;
  children.forEach((c) => c.exitCode === null && c.kill("SIGINT"));
  setTimeout(() => process.exit(code), 500);
}
process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));

console.log(`\nBlock Island Coastal Explorer\n  API  → http://localhost:8000/docs  (python: ${python})\n  App  → http://localhost:3000\n`);
