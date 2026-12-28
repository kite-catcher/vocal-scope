@echo off
chcp 65001 >nul
set "PATH=D:\code\node24;%PATH%"
cd /d "%~dp0"

if not exist "dist\index.html" (
  echo [声鸢 VocalKite] 首次启动，正在执行资产准备与生产构建...
  call npm.cmd run prepare:assets && call npm.cmd run build
  if errorlevel 1 (
    echo [声鸢 VocalKite] 构建失败，请检查上方错误信息。
    pause
    exit /b 1
  )
)

node.exe scripts/serve.mjs --open
pause
