# One-command release for the faketime Obsidian plugin.
#
#   .\release.ps1                 # patch bump, publish, deploy into the default vault
#   .\release.ps1 -Bump minor
#   .\release.ps1 -SkipVault
#
# The release itself is done by GitHub Actions (.github/workflows/release.yml),
# triggered by a tag push. The workflow builds the plugin and publishes
# RELEASE_NOTES.md as the release body with main.js / manifest.json / styles.css
# as assets. Do not create the release by hand; that conflicts with the workflow.
[CmdletBinding()]
param(
    [ValidateSet('patch', 'minor', 'major')] [string] $Bump = 'patch',
    [string] $Repo   = 'godfatherlg/faketime',
    [string] $Branch = 'master',
    [string] $Vault  = 'J:\OB\.obsidian\plugins\faketime',
    [string] $TestVault = 'F:\OBtest\test\.obsidian\plugins\faketime',
    [int]    $TimeoutSeconds = 300,
    [switch] $SkipVault
)
$ErrorActionPreference = 'Continue'
Set-Location -LiteralPath $PSScriptRoot

# Mark the START of this release so scripts/check-news.mjs reports only
# activity (messages, issues, PRs, merges) that happened during this run.
$checkStateDir = 'C:\Users\Administrator\AppData\Local\faketime-community-check-profile'
New-Item -ItemType Directory -Force -Path $checkStateDir | Out-Null
[System.IO.File]::WriteAllText(
    (Join-Path $checkStateDir 'release-start.json'),
    ('{"startedAt":"' + (Get-Date).ToUniversalTime().ToString('o') + '"}'),
    (New-Object System.Text.UTF8Encoding($false))
)

function Step($msg) { Write-Host "`n=== $msg ===" -ForegroundColor Cyan }
function Fail($msg) { Write-Host "ABORT: $msg" -ForegroundColor Red; exit 1 }
function Assert-Ok($what) { if ($LASTEXITCODE -ne 0) { Fail "$what failed (exit code $LASTEXITCODE)" } }

Step 'Checking the working tree'
$dirty = git status --porcelain
Assert-Ok 'git status'
if ($dirty) { Fail "the working tree is not clean - commit or stash first:`n$dirty" }
$current = (Get-Content manifest.json -Raw -Encoding UTF8 | ConvertFrom-Json).version
if (-not $current) { Fail 'could not read the version from manifest.json' }

$p = $current.Split('.')
$major = [int]$p[0]; $minor = [int]$p[1]; $patch = [int]$p[2]
switch ($Bump) {
    'major' { $major++; $minor = 0; $patch = 0 }
    'minor' { $minor++; $patch = 0 }
    default { $patch++ }
}
$next = "$major.$minor.$patch"
Write-Host "version: $current -> $next ($Bump)"

Step 'Checking RELEASE_NOTES.md'
foreach ($notesFile in @('RELEASE_NOTES.md', 'RELEASE_NOTES.zh-CN.md')) {
    if (-not (Test-Path -LiteralPath $notesFile)) {
        if ($notesFile -eq 'RELEASE_NOTES.md') { Fail 'RELEASE_NOTES.md is missing - the release body comes from it' }
        continue
    }
    $firstLine = (Get-Content $notesFile -TotalCount 1 -Encoding UTF8).Trim()
    if ($firstLine -ne "# $next") {
        Fail "$notesFile starts with '$firstLine' but the next version is $next - update it first (first line must be '# $next')."
    }
}
if (git tag -l $next) { Fail "tag $next already exists" }

Step 'Running full check before release'
npm run check
Assert-Ok 'npm run check'

Step "Bumping to $next"
npm version $Bump --no-git-tag-version
Assert-Ok 'npm version'

Step 'Verifying synced version metadata'
node scripts/verify-release.mjs $next
Assert-Ok 'verify-release'

Step 'Committing'
git add -A
git commit -m "chore: release $next"
Assert-Ok 'git commit'

Step 'Tagging and pushing'
git tag $next
Assert-Ok 'git tag'
git push origin $Branch
Assert-Ok "git push $Branch"
git push origin $next
Assert-Ok "git push $next"

Step "Waiting for the Release workflow on tag $next"
$deadline = (Get-Date).AddSeconds($TimeoutSeconds)
$run = $null
while ((Get-Date) -lt $deadline) {
    Start-Sleep -Seconds 10
    $runs = (gh run list --repo $Repo --workflow release.yml --limit 10 --json databaseId,status,conclusion,headBranch) | ConvertFrom-Json
    $run = $runs | Where-Object { $_.headBranch -eq $next } | Select-Object -First 1
    if ($run -and $run.status -eq 'completed') { break }
}
if (-not $run) { Fail "no workflow run appeared for tag $next - check https://github.com/$Repo/actions" }
if ($run.conclusion -ne 'success') { Fail "the workflow finished as '$($run.conclusion)' - check https://github.com/$Repo/actions/runs/$($run.databaseId)" }

Step 'Verifying the published release'
$rel = (gh release view $next --repo $Repo --json author,isDraft,isPrerelease,assets,url) | ConvertFrom-Json
if ($rel.isDraft) { Fail 'the release is still a draft' }
if ($rel.assets.Count -lt 3) { Fail "the release has $($rel.assets.Count) asset(s) - expected main.js, manifest.json, styles.css" }
Write-Host "url     : $($rel.url)"
Write-Host "author  : $($rel.author.login)  (github-actions[bot] = published by the workflow)"
Write-Host "assets  : $(($rel.assets | ForEach-Object { $_.name }) -join ', ')"

if (-not $SkipVault) {
    Step "Deploying the published assets into $Vault"
    if (-not (Test-Path -LiteralPath $Vault)) {
        Write-Host "vault folder not found, skipping: $Vault" -ForegroundColor Yellow
    } else {
        gh release download $next --repo $Repo --pattern main.js --pattern manifest.json --pattern styles.css --dir $Vault --clobber
        Assert-Ok 'gh release download'
        Write-Host "deployed - reload the plugin in Obsidian to pick up $next"
    }

    Step "Deploying into the test vault ($TestVault)"
    if (Test-Path -LiteralPath $TestVault) {
        gh release download $next --repo $Repo --pattern main.js --pattern manifest.json --pattern styles.css --dir $TestVault --clobber
        Assert-Ok 'gh release download (test vault)'
        Write-Host "installed into the test vault." -ForegroundColor Yellow
    } else {
        Write-Host "test vault folder not found, skipping: $TestVault" -ForegroundColor Yellow
    }
}

Write-Host "`nDone: $next" -ForegroundColor Green
