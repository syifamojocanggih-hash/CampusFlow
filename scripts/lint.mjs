#!/usr/bin/env node
import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();

function collectFiles(dir, exts, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === "dist" || entry.name === ".git") continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectFiles(full, exts, out);
    } else if (exts.some((ext) => entry.name.endsWith(ext))) {
      out.push(full);
    }
  }
  return out;
}

const errors = [];

// 1. Cek sintaks script Node (.mjs)
for (const file of collectFiles(path.join(root, "scripts"), [".mjs"])) {
  try {
    execSync(`node --check "${file}"`, { stdio: "pipe" });
  } catch (err) {
    errors.push(`Syntax error on ${path.relative(root, file)}: ${err.message}`);
  }
}

// 2. Cek larangan pola berbahaya (eval / new Function / @ts-nocheck) di kode sumber non-test
const srcDirs = [
  path.join(root, "backend/src"),
  path.join(root, "frontend/src"),
  path.join(root, "shared"),
];

for (const dir of srcDirs) {
  for (const file of collectFiles(dir, [".ts", ".tsx"])) {
    if (file.endsWith(".test.ts") || file.endsWith(".test.tsx")) continue;
    const content = fs.readFileSync(file, "utf8");
    const rel = path.relative(root, file);
    if (/\beval\s*\(/.test(content)) {
      errors.push(`Forbidden eval() usage in ${rel}`);
    }
    if (/\bnew\s+Function\s*\(/.test(content)) {
      errors.push(`Forbidden new Function() usage in ${rel}`);
    }
    if (/@ts-nocheck/.test(content)) {
      errors.push(`Forbidden @ts-nocheck directive in ${rel}`);
    }
  }
}

// 3. Validasi skema Prisma backend menggunakan biner lokal backend/node_modules (tanpa prompt interaktif npx)
try {
  execSync("npm exec -- prisma validate --schema=prisma/schema.prisma", {
    stdio: "pipe",
    cwd: path.join(root, "backend"),
  });
} catch (err) {
  errors.push(`Prisma schema validation failed: ${err.stderr?.toString() || err.message}`);
}

if (errors.length > 0) {
  console.error("[lint] FAILED:");
  for (const e of errors) console.error(` - ${e}`);
  process.exit(1);
}

console.log("[lint] OK — script syntax, static security rules, and Prisma schema passed.");
