@echo off
rem The programs Trio can't do without: Node.js, and FFmpeg. Used by Trio.exe and Open Trio.cmd.
rem
rem   tools.cmd check      ends with 3 when one is missing, and says which
rem   tools.cmd install    gets what is missing, with the installer of Windows
rem
rem Without setlocal: who calls this can use what was just installed.
set "COREPACK_ENABLE_DOWNLOAD_PROMPT=0"
call :look
if not defined missing exit /b 0
rem Installed a moment ago, it is only known to programs that were started after that.
call :paths
call :look
if not defined missing exit /b 0
if /i "%~1"=="install" goto :install
echo Missing: %missing%
exit /b 3

:install
where winget >nul 2>nul
if errorlevel 1 (
  echo This Windows has no winget to install things with. Get %missing% yourself:
  echo https://nodejs.org and https://ffmpeg.org
  exit /b 1
)
set "how=--exact --source winget --accept-source-agreements --accept-package-agreements --disable-interactivity"
if not defined has_node (
  echo Installing Node.js. Windows may ask if that is all right.
  call winget install --id OpenJS.NodeJS.24 %how%
  call :paths
  call :look
)
rem Newer ones come without corepack, which gets the right pnpm.
if defined has_node if not defined has_corepack call npm install --global corepack
if not defined has_ffmpeg (
  echo Installing FFmpeg.
  call winget install --id Gyan.FFmpeg.Essentials %how%
)
call :paths
call :look
if not defined missing exit /b 0
echo Still missing: %missing%
exit /b 1

:look
set "missing="
set "has_node="
set "has_corepack="
set "has_ffmpeg="
for /f "delims=v." %%v in ('node --version 2^>nul') do if %%v geq 22 set "has_node=1"
where corepack >nul 2>nul && set "has_corepack=1"
where ffmpeg >nul 2>nul && where ffprobe >nul 2>nul && set "has_ffmpeg=1"
if not defined has_ffmpeg set "missing=FFmpeg"
if not defined has_corepack set "missing=corepack %missing%"
if not defined has_node set "missing=Node.js"
if not defined has_node if not defined has_ffmpeg set "missing=Node.js and FFmpeg"
exit /b 0

:paths
set "PATH=%PATH%;%APPDATA%\npm"
for %%k in ("HKLM\SYSTEM\CurrentControlSet\Control\Session Manager\Environment" "HKCU\Environment") do (
  for /f "skip=2 tokens=2,*" %%a in ('%SystemRoot%\System32\reg.exe query %%k /v Path 2^>nul') do call :add "%%b"
)
exit /b 0

:add
call set "PATH=%%PATH%%;%~1"
exit /b 0
