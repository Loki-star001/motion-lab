import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const rootDir = process.cwd();
const pkgPath = path.join(rootDir, "package.json");
const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
const baseBuild = pkg.build || {};
const allExtra = Array.isArray(baseBuild.extraResources) ? baseBuild.extraResources : [];

const includedExtra = [];
const skippedExtra = [];

for (const item of allExtra) {
  const fromPath = typeof item === "string" ? item : item?.from;
  if (!fromPath) continue;
  const abs = path.resolve(rootDir, fromPath);
  if (fs.existsSync(abs)) {
    includedExtra.push(item);
  } else {
    skippedExtra.push(fromPath);
  }
}

if (skippedExtra.length > 0) {
  console.log(
    `[Motion Lab] 可选离线资源未放入，将自动跳过（运行时回退本机环境）：${skippedExtra.join(", ")}`
  );
}

const mergedConfig = {
  ...baseBuild,
  extraResources: includedExtra,
};

const tmpConfigPath = path.join(os.tmpdir(), `motion-lab-eb-${process.pid}-${Date.now()}.json`);
fs.writeFileSync(tmpConfigPath, JSON.stringify(mergedConfig, null, 2), "utf8");

const binName = process.platform === "win32" ? "electron-builder.cmd" : "electron-builder";
const localBin = path.join(rootDir, "node_modules", ".bin", binName);
const command = fs.existsSync(localBin) ? localBin : binName;

try {
  const extraArgs = process.argv.slice(2);
  const args = ["--win", "dir", "--config", tmpConfigPath, ...extraArgs];
  const res = spawnSync(command, args, {
    cwd: rootDir,
    stdio: "inherit",
    shell: process.platform === "win32",
  });
  process.exit(res.status ?? 1);
} finally {
  try {
    fs.unlinkSync(tmpConfigPath);
  } catch {
    // ignore cleanup failure
  }
}
