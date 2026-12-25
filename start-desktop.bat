@echo off
chcp 65001 >nul
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo [Motion Lab] 未检测到 Node.js，请先安装 Node.js 20+：https://nodejs.org/
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo [Motion Lab] 首次运行，正在安装依赖...
  call npm install
  if errorlevel 1 (
    echo [Motion Lab] 依赖安装失败，请检查网络连接。
    pause
    exit /b 1
  )
)

if not exist "dist\index.html" (
  echo [Motion Lab] 正在构建前端界面...
  call npm run build
  if errorlevel 1 (
    echo [Motion Lab] 前端构建失败。
    pause
    exit /b 1
  )
)

echo [Motion Lab] 正在启动桌面版（Electron）...
call npm run electron:dev
if errorlevel 1 pause
