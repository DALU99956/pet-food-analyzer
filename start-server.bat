@echo off
cd /d "%~dp0"
if not exist ".runtime\node\node.exe" (
  echo [ERROR] 未找到便携版 Node：请先安装 Node.js 或用 npm start 启动。
  pause
  exit /b 1
)
echo 启动宠粮分析 Demo：http://localhost:3000/demo
".runtime\node\node.exe" server.js
pause
