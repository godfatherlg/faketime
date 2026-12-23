# Close all tabs left in the dedicated faketime test vault.
[CmdletBinding()]
param(
    [int]$Port = 9222,
    [switch]$CloseWindow
)
$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
$helper = Join-Path $repo 'scripts\test-obsidian-cleanup.mjs'
if (-not (Test-Path $helper)) { throw "Cleanup helper not found: $helper" }
& node $helper $Port
if ($LASTEXITCODE -ne 0) { throw "Could not close the test tabs (node exit $LASTEXITCODE)." }
if ($CloseWindow) {
    # Match BOTH the dedicated profile AND the requested CDP port (never kill a sibling test instance).
    $portPattern = '--remote-debugging-port=' + [regex]::Escape([string]$Port) + '\b'
    $procs = Get-CimInstance Win32_Process -Filter "Name='Obsidian.exe'" |
        Where-Object {
            $cmd = $_.CommandLine
            $cmd -and $cmd.Contains('fakecard-test-profile') -and ($cmd -match $portPattern)
        }
    foreach ($proc in $procs) {
        Stop-Process -Id $proc.ProcessId -Force -ErrorAction SilentlyContinue
    }
    Write-Output "Closed the dedicated test window (port $Port)."
}
