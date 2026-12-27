@echo off
setlocal
title No One Absent
cd /d "%~dp0"
if not exist "node_modules\vite\bin\vite.js" (
  call npm ci
  if errorlevel 1 goto failed
)
if not exist "dist\index.html" (
  call npm run build
  if errorlevel 1 goto failed
)
call npm run preview -- --host 127.0.0.1 --open
if errorlevel 1 goto failed
exit /b 0
:failed
echo Could not launch No One Absent. Check Node.js and npm above.
pause
exit /b 1
