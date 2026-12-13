@echo off
title Smokerz Sektion - 10-Site Daily Claimer Suite
cd /d "%~dp0"

if not exist "node_modules" (
    echo [SETUP] Installing Node.js dependencies...
    call npm install
    echo [SETUP] Installing Playwright Chromium browser...
    call npx playwright install chromium
)

if not exist "data\chrome-profile-data" (
    echo [FIRST RUN] Opening Chromium so you can sign into your 10 sites once...
    echo Sign into each account, then close the browser window to start 24/7 automation.
    call npm run login
)

echo [RUNNING] Starting Sync API, 24/7 Playwright Worker, and Discord Bot...
call npm run start:all
pause
