$signature = @'
using System;
using System.Runtime.InteropServices;
public static class MCodeWindowApi {
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
}
'@
Add-Type -TypeDefinition $signature -ErrorAction SilentlyContinue

$mcodeProcs = @(Get-Process -Name 'MiniMax Code' -ErrorAction SilentlyContinue)
$processAlive = $mcodeProcs.Count -gt 0

$visibleHost = $mcodeProcs | Where-Object {
  $_.MainWindowHandle -ne 0 -and
  $_.MainWindowTitle -eq 'MiniMax Code' -and
  -not [MCodeWindowApi]::IsIconic($_.MainWindowHandle)
} | Select-Object -First 1

if (-not $visibleHost) {
  $visibleHost = Get-Process | Where-Object {
    $_.MainWindowHandle -ne 0 -and
    $_.MainWindowTitle -eq 'MiniMax Code' -and
    -not [MCodeWindowApi]::IsIconic($_.MainWindowHandle)
  } | Select-Object -First 1
  if ($visibleHost) { $processAlive = $true }
}

if (-not $visibleHost) {
  [pscustomobject]@{
    processAlive = $processAlive
    handle       = 0
  } | ConvertTo-Json -Compress
  exit 0
}

$rect = New-Object MCodeWindowApi+RECT
[void][MCodeWindowApi]::GetWindowRect($visibleHost.MainWindowHandle, [ref]$rect)
[pscustomobject]@{
  processAlive = $true
  handle       = $visibleHost.MainWindowHandle.ToInt64()
  title        = $visibleHost.MainWindowTitle
  x            = $rect.Left
  y            = $rect.Top
  width        = $rect.Right - $rect.Left
  height       = $rect.Bottom - $rect.Top
} | ConvertTo-Json -Compress
