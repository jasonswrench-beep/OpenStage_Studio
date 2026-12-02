@echo off
title Make OpenStage Studio's update key
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js is not installed. Get it from nodejs.org, then run this again. & pause & exit /b 1)
if not exist node_modules (call npm.cmd install || (pause & exit /b 1))
echo Makes the key that signs Studio's updates, once (docs\updates.md). It asks for a password, twice, that you choose.
echo The key goes in OpenStageStudio-update-key in your profile folder, outside the repository; back that folder up and keep
echo the password safe. Without both, installed Studios can never be updated by the button again. Its public half is put
echo into src-tauri\src\updates.rs, to be committed.
echo.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0tools\make-update-key.ps1" || (echo. & echo The key was not made. Send the text above to the AI assistant. & pause & exit /b 1)
pause
