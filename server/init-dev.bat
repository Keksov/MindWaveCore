@echo off
setlocal EnableExtensions DisableDelayedExpansion

rem GCY2.1 (plan gnauralcity, GCY-D17): MindWave's installation is the workspace's common host
rem installation, HostKitCore\scripts\init-host.bat, run for this server folder -- bun.exe here, of the
rem version pinned in the workspace's bun-version (own, else a neighbour host's copy, else a download), then bun install in server\ and ..\ui. This file
rem stays as the entry the owner is used to; the bootstrap calls init-host.bat for every host.
rem
rem GCY6.1 (GCY-D38): the dry run is HK_DRY_RUN=1; the old MW_DRY_RUN is no longer read by init-host.bat.
rem Ignored, it would turn the dry run that was asked for into a real install -- so MW_DRY_RUN=1 alone stops
rem here with the new name, and nothing is done.
if /I "%MW_DRY_RUN%"=="1" if not defined HK_DRY_RUN (
    echo [init-dev] MW_DRY_RUN=1 is no longer read -- set HK_DRY_RUN=1 for a dry run ^(GCY-D38^). Nothing done.
    exit /b 2
)

set "INIT_HOST=%~dp0..\..\HostKitCore\scripts\init-host.bat"
if not exist "%INIT_HOST%" (
    echo [init-dev] HostKitCore is missing: %INIT_HOST%
    echo [init-dev] Clone the workspace repositories first: clone-workspace.bat in the workspace root.
    exit /b 1
)

call "%INIT_HOST%" "%~dp0."
exit /b %errorlevel%
