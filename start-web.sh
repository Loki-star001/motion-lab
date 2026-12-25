#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"

if ! command -v node >/dev/null 2>&1; then
  echo "[Motion Lab] Node.js 20+ is required: https://nodejs.org/"
  exit 1
fi

if [ ! -d "node_modules" ]; then
  echo "[Motion Lab] Installing dependencies..."
  npm install
fi

if [ ! -f "dist/index.html" ]; then
  echo "[Motion Lab] Building web UI..."
  npm run build
fi

echo "[Motion Lab] Starting Web version..."
exec node server/index.mjs --open
