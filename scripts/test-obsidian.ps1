# Launch Obsidian for UI tests with the persistent, pre-trusted profile.
#
# The profile is shared with the fakecard test setup and must never be deleted:
# creating a fresh profile causes the "trust the vault author" prompt every run.
[CmdletBinding()]
param(
    [string]$VaultPath = 'F:\OBtest\test',
    [int]$Port = 9222,
    [string]$ProfileRoot = (Join-Path $env:LOCALAPPDATA 'fakecard-test-profile'),
    [switch]$SkipDeploy
)
$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
$userData = Join-Path $ProfileRoot 'UserData'
$roaming = Join-Path $ProfileRoot 'Roaming'
$pluginDir = Join-Path $VaultPath '.obsidian\plugins\faketime'

if (-not (Test-Path (Join-Path $userData 'obsidian.json'))) {
    throw "Test profile not initialized: $userData"
}
if (-not (Test-Path $pluginDir)) {
    throw "faketime plugin directory not found: $pluginDir"
}
if (-not $SkipDeploy) {
    foreach ($file in @('main.js', 'manifest.json', 'styles.css')) {
        $source = Join-Path $repo $file
        if (-not (Test-Path $source)) { throw "Build output missing: $source. Run npm run build first." }
        Copy-Item $source (Join-Path $pluginDir $file) -Force
    }
    $community = Join-Path $VaultPath '.obsidian\community-plugins.json'
    if (Test-Path $community) {
        $list = New-Object System.Collections.ArrayList
        foreach ($item in (Get-Content $community -Raw -Encoding UTF8 | ConvertFrom-Json)) {
            [void]$list.Add([string]$item)
        }
        # Test the companion plugins together so cross-plugin conflicts show up.
        $companions = @('fakecard', 'fakelink', 'faketime')
        $changed = $false
        foreach ($id in $companions) {
            if (-not (Test-Path (Join-Path $VaultPath ".obsidian\plugins\$id"))) { continue }
            if (-not $list.Contains($id)) {
                [void]$list.Add($id)
                $changed = $true
            }
        }
        if ($changed) {
            $json = ConvertTo-Json -InputObject @($list)
            [System.IO.File]::WriteAllText($community, $json, (New-Object System.Text.UTF8Encoding($false)))
        }
    }
}

$configPath = Join-Path $userData 'obsidian.json'
if (Test-Path $configPath) {
    $config = Get-Content $configPath -Raw -Encoding UTF8 | ConvertFrom-Json
    $wanted = [System.IO.Path]::GetFullPath($VaultPath).TrimEnd('\')
    foreach ($property in $config.vaults.PSObject.Properties) {
        $entry = $property.Value
        $entryPath = [System.IO.Path]::GetFullPath([string]$entry.path).TrimEnd('\')
        $isWanted = $entryPath -ieq $wanted
        $entry | Add-Member -NotePropertyName open -NotePropertyValue $isWanted -Force
    }
    $config | ConvertTo-Json -Depth 8 | Set-Content $configPath -Encoding UTF8
}

$helper = Join-Path $repo 'scripts\test-obsidian-open.mjs'
try {
    $existing = Invoke-RestMethod "http://127.0.0.1:$Port/json/list" -TimeoutSec 1
    if ($existing) {
        Write-Output "Obsidian CDP already available: http://127.0.0.1:$Port"
        if (Test-Path $helper) {
            & node $helper $Port $VaultPath
            if ($LASTEXITCODE -ne 0) { throw "The test vault did not open or faketime did not load (node exit $LASTEXITCODE)." }
        }
        return
    }
} catch { }

$obsidian = 'C:\Program Files\Obsidian\Obsidian.exe'
if (-not (Test-Path $obsidian)) { throw "Obsidian not found: $obsidian" }
$previousAppData = $env:APPDATA
$env:APPDATA = $roaming
try {
    Start-Process $obsidian -ArgumentList "--remote-debugging-port=$Port", "--user-data-dir=$userData" | Out-Null
} finally {
    $env:APPDATA = $previousAppData
}

$ready = $false
for ($attempt = 0; $attempt -lt 40; $attempt++) {
    Start-Sleep -Seconds 1
    try {
        $pages = Invoke-RestMethod "http://127.0.0.1:$Port/json/list" -TimeoutSec 1
        if ($pages) { $ready = $true; break }
    } catch { }
}
if (-not $ready) { throw "Obsidian did not expose CDP on port $Port" }

if (Test-Path $helper) {
    & node $helper $Port $VaultPath
    if ($LASTEXITCODE -ne 0) { throw "The test vault did not open or faketime did not load (node exit $LASTEXITCODE)." }
}
Write-Output "CDP: http://127.0.0.1:$Port"
Write-Output "Vault: $VaultPath"
Write-Output "Profile: $ProfileRoot"
