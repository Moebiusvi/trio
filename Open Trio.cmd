@echo off
title Trio
pushd "%~dp0"

call tray\tools.cmd check
if not errorlevel 3 goto :ready
echo Trio needs these to work, and can install them for you.
choice /c YN /m "Install them now"
if errorlevel 2 goto :without
call tray\tools.cmd install || goto :failed
goto :ready

:without
rem Without FFmpeg it runs, but knows less about your videos.
if not defined has_corepack goto :failed

:ready
echo Getting Trio ready. The first time this takes a few minutes.
call corepack pnpm install --frozen-lockfile --config.confirmModulesPurge=false || goto :failed
rem From here on this window is Trio: closing it ends it.
call corepack pnpm start --open || pause
exit /b

:failed
echo.
echo That didn't work. Trio needs Node.js 22 or 24, and the internet the first time.
pause
exit /b 1
