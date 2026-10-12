@echo off
setlocal EnableExtensions DisableDelayedExpansion

rem GCY2.1 (plan gnauralcity, GCY-D17): MindWave's installation is the workspace's common host
rem installation, HostKitCore\scripts\init-host.bat, run for this server folder -- bun.exe here (own,
rem else a neighbour host's copy, else a download), then bun install in server\ and ..\ui. This file
rem stays as the entry the owner is used to; the bootstrap calls init-host.bat for every host.

set "INIT_HOST=%~dp0..\..\HostKitCore\scripts\init-host.bat"
if not exist "%INIT_HOST%" (
    echo [init-dev] HostKitCore is missing: %INIT_HOST%
    echo [init-dev] Clone the workspace repositories first: clone-workspace.bat in the workspace root.
    exit /b 1
)

call "%INIT_HOST%" "%~dp0."
exit /b %errorlevel%
