param(
  [int]$IntervalMs = 2500
)

$createdNew = $false
$mutex = New-Object System.Threading.Mutex($true, "Local\MCodeCompanionWatcherMutex", [ref]$createdNew)
if (-not $createdNew) {
  exit 0
}

$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$appDir = Split-Path -Parent $scriptDir
$electronExe = Join-Path $appDir "node_modules\electron\dist\electron.exe"
$userDataDir = Join-Path $env:APPDATA "mcode-companion"
$pidFile = Join-Path $userDataDir "watcher.pid"

New-Item -ItemType Directory -Force -Path $userDataDir | Out-Null
[System.IO.File]::WriteAllText($pidFile, [string]$PID)

function Test-PetRunning {
  $escaped = [Regex]::Escape($appDir)
  $running = Get-CimInstance Win32_Process -Filter "Name = 'electron.exe'" -ErrorAction SilentlyContinue | Where-Object {
    $_.CommandLine -and ($_.CommandLine -match $escaped)
  }
  return ($null -ne $running)
}

$lastTriggeredPid = $null

try {
  while ($true) {
    $mcodeProcs = @(Get-Process -Name 'MiniMax Code' -ErrorAction SilentlyContinue)
    $mainHost = $mcodeProcs | Where-Object {
      $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -eq 'MiniMax Code'
    } | Select-Object -First 1

    if ($mainHost) {
      if ($lastTriggeredPid -ne $mainHost.Id) {
        if (-not (Test-PetRunning) -and (Test-Path -LiteralPath $electronExe)) {
          $env:ELECTRON_RUN_AS_NODE = $null
          Start-Process -FilePath $electronExe -ArgumentList "." -WorkingDirectory $appDir -WindowStyle Hidden
        }
        $lastTriggeredPid = $mainHost.Id
      }
    } elseif ($mcodeProcs.Count -eq 0) {
      $lastTriggeredPid = $null
    }

    Start-Sleep -Milliseconds $IntervalMs
  }
} finally {
  Remove-Item -LiteralPath $pidFile -Force -ErrorAction SilentlyContinue
  $mutex.ReleaseMutex()
  $mutex.Dispose()
}
