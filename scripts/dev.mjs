#!/usr/bin/env node
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const isWindows = process.platform === "win32";

function resolveBackendPort() {
  if (process.env.PORT) return Number(process.env.PORT) || 4100;
  try {
    const envPath = path.resolve(process.cwd(), "backend", ".env");
    if (fs.existsSync(envPath)) {
      const match = fs.readFileSync(envPath, "utf8").match(/^PORT\s*=\s*(\d+)/m);
      if (match) return Number(match[1]) || 4100;
    }
  } catch {
    // Fallback ke port default
  }
  return 4100;
}

function spawnNpm(args) {
  if (isWindows) {
    return spawn(process.env.ComSpec || "cmd.exe", ["/d", "/s", "/c", `npm ${args.join(" ")}`], {
      stdio: "inherit",
    });
  }
  return spawn("npm", args, { stdio: "inherit" });
}

console.log("\n=======================================================");
console.log(`🚀 Menjalankan CampusFlow Fullstack (Backend & Frontend) [${process.platform}]`);
console.log("=======================================================\n");

const backendPort = resolveBackendPort();
let backendExited = false;
let shuttingDown = false;
let frontend = null;

const backend = spawnNpm(["--prefix", "backend", "run", "dev"]);

function killChildTree(child) {
  if (!child || child.killed || !child.pid) return;
  try {
    if (isWindows) {
      execFileSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
    } else {
      child.kill("SIGTERM");
    }
  } catch {
    // Abaikan jika proses sudah berhenti
  }
}

function cleanup() {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log("\n🛑 Menghentikan server CampusFlow...");
  killChildTree(backend);
  killChildTree(frontend);
  process.exit(0);
}

process.on("SIGINT", cleanup);
process.on("SIGTERM", cleanup);

backend.on("exit", (code) => {
  backendExited = true;
  if (code !== 0 && code !== null) {
    console.error(`[Backend] berhenti dengan kode ${code}`);
  }
});

async function waitForBackend(port, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  const healthUrl = `http://127.0.0.1:${port}/health`;

  while (!shuttingDown && !backendExited && Date.now() < deadline) {
    try {
      const res = await fetch(healthUrl, { signal: AbortSignal.timeout(500) });
      if (res.ok) return true;
    } catch {
      // Backend masih booting
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  return false;
}

const ready = await waitForBackend(backendPort);
if (!shuttingDown && !backendExited) {
  if (!ready) {
    console.warn(`[CampusFlow Dev] Backend belum merespons di port ${backendPort} setelah 30 detik, tetap menyalakan frontend...`);
  }
  frontend = spawnNpm(["--prefix", "frontend", "run", "dev"]);
  frontend.on("exit", (code) => {
    if (code !== 0 && code !== null) {
      console.error(`[Frontend] berhenti dengan kode ${code}`);
    }
  });
}

