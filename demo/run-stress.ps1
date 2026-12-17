param(
  [int]$Count = 24,
  [string]$Path,
  [int]$TimeoutSeconds = 180
)
$ErrorActionPreference = 'Stop'

$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$stress = Join-Path $here 'stress.mjs'

if ($Count -lt 1 -or $Count -gt 500) { throw 'Count must be between 1 and 500' }

$exe = $env:DSH_NODE_EXECUTABLE
if ([string]::IsNullOrWhiteSpace($exe) -or -not (Test-Path -LiteralPath $exe)) {
  $candidate = Join-Path $env:LOCALAPPDATA 'Programs\DeepSeek Harness\DeepSeek Harness.exe'
  if (Test-Path -LiteralPath $candidate) {
    $exe = $candidate
  } else {
    throw 'DeepSeek Harness.exe not found. Run this inside a DSH pwsh session, or set DSH_NODE_EXECUTABLE to the DeepSeek Harness.exe path.'
  }
}

$argList = @('"' + $stress + '"', '--n', [string]$Count, '--timeout', [string]$TimeoutSeconds)
if (-not [string]::IsNullOrWhiteSpace($Path)) {
  $argList += '--path'
  $argList += '"' + $Path + '"'
}

$previous = $env:ELECTRON_RUN_AS_NODE
$env:ELECTRON_RUN_AS_NODE = '1'
try {
  $process = Start-Process -FilePath $exe -ArgumentList ($argList -join ' ') -NoNewWindow -Wait -PassThru
  exit $process.ExitCode
} finally {
  $env:ELECTRON_RUN_AS_NODE = $previous
}
