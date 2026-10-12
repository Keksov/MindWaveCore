<#
  AP1.2: sync the AppCore launcher binaries (AppMain.exe + libwebview.dll) into
  this server folder, next to app.cfg, so AppMain.exe auto-loads app.cfg and
  launches MindWave via AppCore.

  GCY2.1 (plan gnauralcity, GCY-D17): a thin wrapper - the sync is the workspace's
  common one, HostKitCore/scripts/sync-appcore-launcher.ps1, run for this server
  folder (copies AppMain.exe + libwebview.dll, stamps this folder's AppCore.ico).

  Binaries are SYNC-ONLY (AP-D7a): they are gitignored here; re-run this after
  (re)building AppCore. Default source is the sibling Games/AppCore prebuilt bin.
#>
[CmdletBinding()]
param(
  [string]$AppCoreBin
)

$ErrorActionPreference = 'Stop'
$sync = Join-Path $PSScriptRoot '..\..\HostKitCore\scripts\sync-appcore-launcher.ps1'
$params = @{ ServerDir = $PSScriptRoot }
if ($AppCoreBin) { $params.AppCoreBin = $AppCoreBin }
& $sync @params
