@echo off
rem Makes ..\Trio.exe out of Trio.cs, with the compiler that comes with Windows.
rem With a path behind it, the program is put there instead.
setlocal
pushd "%~dp0"
set "target=%~1"
if not defined target set "target=..\Trio.exe"
set "net=%SystemRoot%\Microsoft.NET\Framework64\v4.0.30319"
"%net%\csc.exe" /nologo /warnaserror /optimize /codepage:65001 /target:winexe ^
  /win32manifest:Trio.manifest /win32icon:Trio.ico /resource:Trio.ico ^
  /r:System.dll /r:System.Core.dll /r:System.Drawing.dll /r:System.Windows.Forms.dll ^
  "/out:%target%" Trio.cs
popd
