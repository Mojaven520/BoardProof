@echo off
setlocal
pushd "%~dp0" || exit /b 1
where.exe node.exe >nul 2>nul
if errorlevel 1 (
  echo Please install Node.js 20 or later.
  pause
  exit /b 1
)
node.exe src\checkup\pick.mjs --compare
if errorlevel 1 pause
popd
endlocal
