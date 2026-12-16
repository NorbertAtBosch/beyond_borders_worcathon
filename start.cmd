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
rem To route the app's outbound traffic through a local proxy, uncomment:
rem set APP_PROXY_URL=http://localhost:3128
rem To search Nuitee Connect, set your own key (never commit it):
rem set NUITEE_API_KEY=
call npm start
