# Run from a Windows package. The server owns a single local workspace.
[CmdletBinding()]
param(
  [ValidateSet('Start','Stop','Status')][string]$Action='Status',
  [ValidateRange(1,65535)][int]$Port=3001,
  [string]$Workspace=(Join-Path $PSScriptRoot 'workspace')
)
$ErrorActionPreference='Stop'
$exe=(Get-Item -LiteralPath (Join-Path $PSScriptRoot 'AsuOpt.exe')).FullName
$work=(Get-Item -LiteralPath $Workspace).FullName
$pidFile=Join-Path $work 'server.pid'
$url="http://127.0.0.1:$Port"
function Read-AsuOptRuntime {
  $runtime=Invoke-RestMethod -Uri "$url/api/runtime" -TimeoutSec 3 -UseBasicParsing
  if ($runtime.backend -ne 'go' -or $runtime.schema -ne 11 -or !$runtime.writable) { throw 'Unexpected runtime or mode' }
  $runtime
}
if ($Action -eq 'Start') {
  if (Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction SilentlyContinue) { throw "Port $Port is in use" }
  if (!(Test-Path -LiteralPath (Join-Path $work 'pilot.json'))) { throw 'Initialize or restore a workspace first' }
  $oldPath=$env:PATH
  try {
    $env:PATH=(Join-Path $PSScriptRoot 'python')+';'+$oldPath
    $argsGo=@('--restored',('"{0}"' -f $work),'--web-root','"web"','--pdf-worker','"workers\render_pdf_page.py"','--edit','--port',$Port)
    $process=Start-Process -FilePath $exe -WorkingDirectory $PSScriptRoot -ArgumentList $argsGo -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $work 'server-out.log') -RedirectStandardError (Join-Path $work 'server-err.log')
  } finally { $env:PATH=$oldPath }
  $process.Id | Set-Content -LiteralPath $pidFile -Encoding ascii
  for ($n=0;$n -lt 480;$n++) {
    if ($process.HasExited) { throw "AsuOpt exited. See $work\server-err.log" }
    if (Select-String -LiteralPath (Join-Path $work 'server-out.log') -SimpleMatch "READY $url" -Quiet -ErrorAction SilentlyContinue) {
      break
    }
    Start-Sleep -Milliseconds 250
  }
  if ($n -ge 480) { throw "AsuOpt PID $($process.Id) did not report readiness" }
}
$serverId=[int](Get-Content -LiteralPath $pidFile -Raw)
$process=Get-Process -Id $serverId
if ($process.Path -ne $exe -or !(Get-NetTCPConnection -LocalAddress 127.0.0.1 -LocalPort $Port -State Listen -OwningProcess $serverId -ErrorAction SilentlyContinue)) {
  throw 'PID, executable or port mismatch'
}
if ($Action -eq 'Stop') {
  $marker=Join-Path $work "stop-$serverId"
  [IO.File]::Open($marker,[IO.FileMode]::CreateNew).Dispose()
  if (!$process.WaitForExit(110000)) { throw 'Shutdown pending. Do not copy the workspace yet.' }
  if (Test-Path -LiteralPath $marker) { throw 'Shutdown request was not acknowledged' }
  Write-Output "Stopped AsuOpt PID $serverId"
} else {
  $runtime=Read-AsuOptRuntime
  Write-Output "AsuOpt Go $url PID $serverId schema $($runtime.schema) writable $($runtime.writable)"
}
