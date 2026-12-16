@echo off
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js 20 or newer is required: https://nodejs.org
  exit /b 1
)
if not exist node_modules (
  call npm install
)
where claude >nul 2>nul
if errorlevel 1 (
  echo Warning: the claude CLI was not found on PATH. The agent will not work until it is installed.
)
call npm start
