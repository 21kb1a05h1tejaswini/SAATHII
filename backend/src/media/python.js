// Runs one job in the Python toolbox (backend/python/tools.py).
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "python");
const PYTHON = path.join(DIR, ".venv", process.platform === "win32" ? "Scripts/python.exe" : "bin/python");

export const pythonReady = () => fs.existsSync(PYTHON);

/** An error whose message can be shown to the user (and to the AI). */
export class ToolError extends Error {}

export function runPython(job, signal) {
  if (!pythonReady()) throw new ToolError("The media tools aren't installed. Run `npm run setup` in the backend folder.");
  return new Promise((resolve, reject) => {
    const child = spawn(PYTHON, [path.join(DIR, "tools.py")], { signal, windowsHide: true });
    let out = "";
    let err = "";
    child.stdout.setEncoding("utf8").on("data", (d) => (out += d));
    child.stderr.setEncoding("utf8").on("data", (d) => (err += d));
    child.on("error", reject); // includes AbortError when the user presses Stop
    child.on("close", () => {
      if (signal?.aborted) return;
      let result;
      try {
        result = JSON.parse(out);
      } catch {
        console.error("Python tool crashed:", err.slice(-2000));
        return reject(new ToolError("The media tool stopped unexpectedly."));
      }
      if (result.ok) return resolve(result);
      if (err) console.error(err.slice(-2000));
      reject(new ToolError(result.error));
    });
    child.stdin.on("error", () => {});
    child.stdin.end(JSON.stringify(job));
  });
}
