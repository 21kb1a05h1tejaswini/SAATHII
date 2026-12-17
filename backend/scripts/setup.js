// Installs the photo, audio and video tools: npm run setup (needed once per computer, safe to run again)
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "python");
const win = process.platform === "win32";
const VENV_PYTHON = path.join(DIR, ".venv", win ? "Scripts/python.exe" : "bin/python");
const run = (cmd, args, opts) => spawnSync(cmd, args, { stdio: "inherit", ...opts }).status === 0;
const fail = (msg) => {
  console.error(`\n${msg}`);
  process.exit(1);
};

if (!fs.existsSync(VENV_PYTHON)) {
  const candidates = [
    ...(win ? ["-3.11", "-3.12", "-3.13"].map((v) => ["py", v]) : []),
    ["python3.11"], ["python3.12"], ["python3.13"], ["python3"], ["python"],
  ];
  const check = "import sys; sys.exit(0 if (3, 10) <= sys.version_info[:2] <= (3, 13) else 1)";
  const python = candidates.find(([cmd, ...args]) => run(cmd, [...args, "-c", check], { stdio: "ignore" }));
  if (!python) fail("Python 3.10 to 3.13 is needed. Install Python 3.12 from https://www.python.org/downloads/ and run this again.");
  console.log("Creating the Python environment…");
  if (!run(python[0], [...python.slice(1), "-m", "venv", path.join(DIR, ".venv")])) fail("Couldn't create the Python environment.");
}

console.log("Installing Python packages (a few minutes the first time)…");
if (!run(VENV_PYTHON, ["-m", "pip", "install", "-q", "--disable-pip-version-check", "-r", path.join(DIR, "requirements.txt")]))
  fail("Couldn't install the Python packages. Check your internet connection and run this again.");

// name: [address, SHA-256 of the expected file]
const MODELS = {
  "silueta.onnx": [
    "https://github.com/danielgatis/rembg/releases/download/v0.0.0/silueta.onnx",
    "75da6c8d2f8096ec743d071951be73b4a8bc7b3e51d9a6625d63644f90ffeedb",
  ],
  "yunet.onnx": [
    "https://github.com/opencv/opencv_zoo/raw/main/models/face_detection_yunet/face_detection_yunet_2023mar.onnx",
    "8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4",
  ],
};
const sha256 = (buf) => crypto.createHash("sha256").update(buf).digest("hex");
fs.mkdirSync(path.join(DIR, "models"), { recursive: true });
for (const [name, [url, hash]] of Object.entries(MODELS)) {
  const file = path.join(DIR, "models", name);
  if (fs.existsSync(file) && sha256(fs.readFileSync(file)) === hash) continue;
  console.log(`Downloading ${name}…`);
  const res = await fetch(url).catch(() => null);
  if (!res?.ok) fail(`Couldn't download ${name}. Check your internet connection and run this again.`);
  const data = Buffer.from(await res.arrayBuffer());
  if (sha256(data) !== hash) fail(`${name} isn't the expected file, so it was not saved.`);
  fs.writeFileSync(file, data);
}
console.log("\nAll tools are ready. Start the backend with: npm start");
