# Сторож памяти прогонов корпуса uitest (план wav-memory-map, WMM2.2, решение WMM-D8; F-0138).
#
# Вырос из сторожа артефактов ZAC3.1 (а тот — из SRD3.2/PTB, F-0131). Тот писал свободную память и четыре крупнейших
# процесса МАШИНЫ: рост воркера спектра в прогоне T-05 пришлось выводить по косвенным признакам. Этот в каждом замере
# пишет СОБСТВЕННУЮ память прогона: частную память каждого процесса дерева раннера (node, сервер песочницы, браузер),
# воркер спектра — отдельно, и системные commit и свободную физическую память. Отображённый WAV (WMM1.1) — страницы
# файла, а не частная память: в «private» его не видно, в «free» — видно; поэтому пишутся оба.
#
# Запуск (pwsh 7, из любой папки; раннер — node, как всегда в uitest):
#   pwsh -File uitest\scripts\mem-guard.ps1 -Only T-150
#   pwsh -File uitest\scripts\mem-guard.ps1 -RunProfile full -StopFreeGB 6
# Журнал — <OutDir>\mem-guard.log (по умолчанию uitest\artifacts\mem-guard-<время>), вывод раннера — runner.log /
# runner.err.log там же.
#
# Критерий (F-0142, 2026-12-08): «free» (FreePhysicalMemory = доступная память, standby в ней) ПЛЮС файловые страницы
# дерева прогона — рабочий набор минус частная память процесса, максимум по имени процесса (одни и те же WAV у
# нескольких Gnaural.exe, DLL у процессов браузера не засчитываются дважды). Отображённые WAV анализа держит рабочий
# набор воркера спектра (1076 МБ при частной 61 МБ в пробе F-0142) — их система вытесняет без commit, а голый «free»
# видел в них нехватку и остановил повтор T-05 на 7-й минуте. Оценка снизу: выгруженная частная память уменьшает зачёт.
#
# Остановка — защита машины, а не проверка: эта оценка ниже -StopFreeGB → останавливается ТОЛЬКО
# дерево раннера: процессы, записанные как его потомки (PID + время старта), со сверкой времени старта НЕПОСРЕДСТВЕННО
# перед остановкой (PID переиспользуется: 2026-11-23 устаревший список убил чужой процесс), и слушатель порта
# песочницы — только если он в этом дереве. По имени процессы не останавливаются никогда (открытые владельцем
# программы, его собственный воркер спектра — не наши). Раннер не запустился — выход с кодом 1; раннер вышел —
# итоговая строка и выход с его кодом.
param(
    [string]$Only = '',
    [string]$RunProfile = '',
    [string]$OutDir = '',
    [double]$StopFreeGB = 4.0,
    [int]$IntervalSec = 10,
    # 0 — порт не задан: слушатели, принадлежащие дереву, и так остановятся вместе с ним.
    [int]$SandboxPort = 0,
    # Учение: через столько секунд остановить дерево так же, как при нехватке памяти (проверка остановки без
    # нехватки; корпусный тест, оборванный посередине, откатит пре-ролл следующего прогона). 0 — выключено.
    [int]$StopDrillAfterSec = 0
)
$ErrorActionPreference = 'Continue'
if (($Only -eq '') -eq ($RunProfile -eq '')) { Write-Error 'mem-guard: нужен ровно один из -Only T-xx[,T-yy] или -RunProfile <имя>'; exit 2 }
$uitestDir = Split-Path -Parent $PSScriptRoot
if ($OutDir -eq '') { $OutDir = Join-Path $uitestDir ('artifacts\mem-guard-' + (Get-Date).ToString('yyyy-MM-dd-HH-mm-ss')) }
$null = New-Item -ItemType Directory -Force -Path $OutDir
$memLog = Join-Path $OutDir 'mem-guard.log'
$runOut = Join-Path $OutDir 'runner.log'
$runErr = Join-Path $OutDir 'runner.err.log'
$workerName = 'SpectrumCoreFftwWorkerProbe.exe'

function Write-Mem([string]$aLine) {
    $stamp = (Get-Date).ToString('HH:mm:ss')
    Add-Content -Path $memLog -Value "$stamp $aLine" -Encoding utf8
}
function Get-MB([long]$aBytes) { return [int][math]::Round($aBytes / 1MB) }

$runnerArgs = @('src/corpus-runner.ts', $(if ($Only -ne '') { "--only=$Only" } else { "--profile=$RunProfile" }))
$runner = $null
$guardStart = Get-Date
try {
    $runner = Start-Process -FilePath 'node' -ArgumentList $runnerArgs -WorkingDirectory $uitestDir -NoNewWindow -PassThru `
        -RedirectStandardOutput $runOut -RedirectStandardError $runErr -ErrorAction Stop
} catch {
    Write-Mem "runner did not start: $($_.Exception.Message) - exit"
    exit 1
}
if ($null -eq $runner) { Write-Mem 'runner did not start - exit'; exit 1 }
$null = $runner.Handle # без кэша дескриптора ExitCode у Start-Process приходит пустым
$runnerId = $runner.Id
# Время старта — из того же источника, с которым потом сравнивается (Win32_Process.CreationDate):
# Get-Process.StartTime точнее, и равенство с CIM не выполняется никогда (2026-11-23: дерево = 1 весь прогон).
$runnerStart = (Get-CimInstance Win32_Process -Filter "ProcessId=$runnerId" -ErrorAction SilentlyContinue).CreationDate
if ($null -eq $runnerStart) {
    $null = $runner.WaitForExit(5000)
    $early = if ($runner.HasExited) { $runner.ExitCode } else { $null }
    Write-Mem "END runner PID $runnerId exited before the first look, exit=$early (see runner.err.log)"
    exit $(if ($null -ne $early -and $early -ne 0) { $early } else { 1 })
}
Write-Mem ("START runner PID {0} at {1}: node {2}; stop below {3} GB free; log every {4} s" -f $runnerId, $runnerStart, ($runnerArgs -join ' '), $StopFreeGB, $IntervalSec)

# PID -> время старта всех когда-либо увиденных потомков раннера (сирота с умершим родителем остаётся в списке).
$tree = @{}
$tree[$runnerId] = $runnerStart
$peakTreeMB = 0
$peakWorkerMB = 0
$minFreeGB = 999.0
$minEffGB = 999.0
$maxCommitGB = 0.0
$stopped = $false

while (-not $runner.HasExited) {
    $all = @(Get-CimInstance Win32_Process)
    $byId = @{}
    foreach ($p in $all) { $byId[[int]$p.ProcessId] = $p }
    # Пополнить дерево: процесс, чей родитель в дереве, ЖИВ и тот самый (то же время старта; иначе его PID мог
    # достаться чужому процессу, и чужие дети попали бы в дерево), и стартовал не раньше родителя.
    $grew = $true
    while ($grew) {
        $grew = $false
        foreach ($p in $all) {
            $procId = [int]$p.ProcessId
            $parentId = [int]$p.ParentProcessId
            $parentLive = $byId[$parentId]
            if (-not $tree.ContainsKey($procId) -and $tree.ContainsKey($parentId) -and $null -ne $parentLive -and
                $parentLive.CreationDate -eq $tree[$parentId] -and $p.CreationDate -ge $tree[$parentId]) {
                $tree[$procId] = $p.CreationDate
                $grew = $true
            }
        }
    }

    # Частная память живых процессов дерева (тот же процесс — сверка времени старта); воркер — отдельной группой.
    $treeParts = @()
    $workerParts = @()
    $treeMB = 0
    $workerMB = 0
    $fileByName = @{}
    foreach ($procId in @($tree.Keys)) {
        $live = $byId[[int]$procId]
        if ($null -eq $live -or $live.CreationDate -ne $tree[$procId]) { continue }
        $gp = Get-Process -Id $procId -ErrorAction SilentlyContinue
        if ($null -eq $gp) { continue }
        $mb = Get-MB $gp.PrivateMemorySize64
        # F-0142: файловые страницы процесса в его рабочем наборе — вытесняемы, не нехватка памяти.
        $fileMB = [math]::Max(0, (Get-MB $gp.WorkingSet64) - $mb)
        if ($fileMB -gt [int]$fileByName[$live.Name]) { $fileByName[$live.Name] = $fileMB }
        if ($live.Name -eq $workerName) {
            $workerMB += $mb
            $workerParts += ('worker({0})={1}MB' -f $procId, $mb)
        } else {
            $treeMB += $mb
            $treeParts += ('{0}({1})={2}MB' -f ($live.Name -replace '\.exe$', ''), $procId, $mb)
        }
    }
    # Воркеры вне дерева (приложение владельца) — только для сведения: не наши, их память не наша.
    $foreign = @()
    foreach ($w in ($all | Where-Object { $_.Name -eq $workerName -and -not $tree.ContainsKey([int]$_.ProcessId) })) {
        $gp = Get-Process -Id $w.ProcessId -ErrorAction SilentlyContinue
        if ($null -ne $gp) { $foreign += ('worker({0})={1}MB' -f $w.ProcessId, (Get-MB $gp.PrivateMemorySize64)) }
    }
    if ($treeMB + $workerMB -gt $peakTreeMB) { $peakTreeMB = $treeMB + $workerMB }
    if ($workerMB -gt $peakWorkerMB) { $peakWorkerMB = $workerMB }

    $os = Get-CimInstance Win32_OperatingSystem
    $freeGB = [math]::Round($os.FreePhysicalMemory / 1MB, 2)
    $fileMB = 0
    foreach ($v in $fileByName.Values) { $fileMB += [int]$v }
    $effGB = [math]::Round($freeGB + $fileMB / 1024, 2)
    if ($effGB -lt $minEffGB) { $minEffGB = $effGB }
    $commitGB = [math]::Round(($os.TotalVirtualMemorySize - $os.FreeVirtualMemory) / 1MB, 2)
    $commitLimitGB = [math]::Round($os.TotalVirtualMemorySize / 1MB, 1)
    if ($freeGB -lt $minFreeGB) { $minFreeGB = $freeGB }
    if ($commitGB -gt $maxCommitGB) { $maxCommitGB = $commitGB }
    $foreignText = if ($foreign.Count -gt 0) { ' | not ours: ' + ($foreign -join ' ') } else { '' }
    $workerText = if ($workerParts.Count -gt 0) { $workerParts -join ' ' } else { 'none' }
    $fileText = ($fileByName.GetEnumerator() | Where-Object { $_.Value -gt 0 } | Sort-Object Value -Descending |
        ForEach-Object { '{0}={1}MB' -f ($_.Key -replace '\.exe$', ''), $_.Value }) -join ' '
    Write-Mem ("free={0}GB filepages={8}MB ({9}) eff={10}GB commit={1}/{2}GB | tree private={3}MB ({4}) | worker private={5}MB ({6}){7}" -f
        $freeGB, $commitGB, $commitLimitGB, $treeMB, ($treeParts -join ' '), $workerMB, $workerText, $foreignText,
        $fileMB, $fileText, $effGB)

    $drill = $StopDrillAfterSec -gt 0 -and ((Get-Date) - $guardStart).TotalSeconds -ge $StopDrillAfterSec
    if ($effGB -lt $StopFreeGB -or $drill) {
        if ($drill) { Write-Mem "GUARD STOP (drill after $StopDrillAfterSec s, free $freeGB GB) - stopping the runner tree only" }
        else { Write-Mem "GUARD STOP: free $freeGB GB + file pages $fileMB MB = $effGB GB < $StopFreeGB GB - stopping the runner tree only" }
        $victims = @()
        foreach ($procId in @($tree.Keys)) {
            $live = $byId[[int]$procId]
            if ($null -ne $live -and $live.CreationDate -eq $tree[$procId]) { $victims += [int]$procId }
        }
        if ($SandboxPort -gt 0) {
            $listener = Get-NetTCPConnection -LocalPort $SandboxPort -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
            if ($null -ne $listener) {
                if ($tree.ContainsKey([int]$listener.OwningProcess)) { $victims += [int]$listener.OwningProcess }
                else { Write-Mem "  port $SandboxPort listener PID $($listener.OwningProcess) is not in the runner tree - left alone" }
            }
        }
        # Дети прежде родителей: свежие (поздний старт) первыми — родитель не успеет породить замену.
        $ordered = $victims | Sort-Object -Unique | Sort-Object -Property { $tree[[int]$_] } -Descending
        foreach ($procId in $ordered) {
            # Сверка — НЕПОСРЕДСТВЕННО перед остановкой: между снимком и этой строкой проходят секунды.
            $now = Get-CimInstance Win32_Process -Filter "ProcessId=$procId" -ErrorAction SilentlyContinue
            if ($null -eq $now) { continue }
            if ($now.CreationDate -ne $tree[[int]$procId]) { Write-Mem "  skip $($now.Name)($procId): PID reused"; continue }
            try { Stop-Process -Id $procId -Force -ErrorAction Stop; Write-Mem "  stopped $($now.Name)($procId)" }
            catch { Write-Mem "  stop $($now.Name)($procId) failed: $($_.Exception.Message)" }
        }
        $stopped = $true
        break
    }
    # Сон кусками: выход раннера замечается за секунду, а не через целый интервал.
    for ($k = 0; $k -lt $IntervalSec -and -not $runner.HasExited; $k++) { Start-Sleep -Seconds 1 }
}

$exitCode = if ($runner.HasExited) { $runner.ExitCode } else { $null }
$exitText = if ($null -ne $exitCode) { $exitCode } else { 'stopped' }
Write-Mem ("END runner exit={0} stopped={1} minFree={2}GB minEff={6}GB maxCommit={3}GB peakTreePrivate={4}MB peakWorkerPrivate={5}MB" -f
    $exitText, $stopped, $minFreeGB, $maxCommitGB, $peakTreeMB, $peakWorkerMB, $minEffGB)
if ($stopped) { exit 3 }
exit $(if ($null -ne $exitCode) { $exitCode } else { 1 })
