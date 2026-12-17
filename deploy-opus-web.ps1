<#
.SYNOPSIS
    Automates pushing Opus Web (iOS PWA) to the `web` branch on killnbro-ui/Opus
    and deploying it for $0 on Cloudflare Pages.

.EXAMPLE
    .\deploy-opus-web.ps1
    .\deploy-opus-web.ps1 -ZipPath "C:\Users\You\Downloads\Opus_Web_iOS_PWA_v1.0.zip" -DeployNow
#>

param(
    [string]$ZipPath = "",
    [string]$RepoUrl = "https://github.com/killnbro-ui/Opus.git",
    [string]$Branch = "web",
    [string]$ProjectName = "opus-web",
    [switch]$DeployNow
)

$ErrorActionPreference = "Stop"

function Write-Step($msg) {
    Write-Host "`n==> $msg" -ForegroundColor Cyan
}

# 1. Verify Git is installed
if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
    Write-Host "ERROR: Git is not installed or not in PATH. Install Git for Windows first." -ForegroundColor Red
    exit 1
}

# 2. Auto-locate Opus_Web_iOS_PWA_v1.0.zip if not passed
if ([string]::IsNullOrWhiteSpace($ZipPath)) {
    $candidates = @(
        (Join-Path $PWD "Opus_Web_iOS_PWA_v1.0.zip"),
        (Join-Path $env:USERPROFILE "Downloads\Opus_Web_iOS_PWA_v1.0.zip")
    )
    foreach ($c in $candidates) {
        if (Test-Path $c) {
            $ZipPath = $c
            break
        }
    }
}

while ([string]::IsNullOrWhiteSpace($ZipPath) -or -not (Test-Path $ZipPath)) {
    $ZipPath = Read-Host "Enter full path to Opus_Web_iOS_PWA_v1.0.zip"
    $ZipPath = $ZipPath.Trim('"')
}

$ZipPath = (Resolve-Path $ZipPath).Path
Write-Host "Using archive: $ZipPath" -ForegroundColor Green

# 3. Prepare clean temporary workspace (never touches your local main/android folders)
$workDir = Join-Path $env:TEMP ("opus_web_deploy_" + [guid]::NewGuid().ToString("N").Substring(0, 8))
$extractDir = Join-Path $workDir "extracted"
$repoDir = Join-Path $workDir "repo"
New-Item -ItemType Directory -Path $extractDir -Force | Out-Null

try {
    Write-Step "Extracting Opus Web PWA archive..."
    Expand-Archive -Path $ZipPath -DestinationPath $extractDir -Force

    # Handle case where zip has a single wrapper directory
    $topItems = Get-ChildItem -Path $extractDir
    if ($topItems.Count -eq 1 -and $topItems[0].PSIsContainer -and (Test-Path (Join-Path $topItems[0].FullName "public"))) {
        $sourceRoot = $topItems[0].FullName
    } else {
        $sourceRoot = $extractDir
    }

    if (-not (Test-Path (Join-Path $sourceRoot "public\index.html"))) {
        throw "Could not find public\index.html inside the zip archive."
    }

    Write-Step "Cloning $RepoUrl into temporary workspace..."
    git clone --no-checkout $RepoUrl $repoDir
    Push-Location $repoDir

    # 4. Check if remote `web` branch exists; if not, create clean orphan branch
    $remoteExists = git ls-remote --heads origin $Branch
    if ($remoteExists) {
        Write-Step "Checking out existing '$Branch' branch..."
        git fetch origin $Branch
        git checkout -B $Branch "origin/$Branch"
        # Clean existing tracked files except .git
        Get-ChildItem -Force | Where-Object { $_.Name -ne ".git" } | Remove-Item -Recurse -Force
    } else {
        Write-Step "Creating clean orphan '$Branch' branch (keeps main & android untouched)..."
        git checkout --orphan $Branch
        git rm -rf . 2>$null | Out-Null
    }

    # 5. Copy Opus Web files into repo
    Write-Step "Copying Opus Web PWA + Cloudflare Functions into '$Branch' branch..."
    Copy-Item -Path (Join-Path $sourceRoot "*") -Destination $repoDir -Recurse -Force

    # Add .gitignore if missing
    if (-not (Test-Path ".gitignore")) {
        Set-Content -Path ".gitignore" -Value ".wrangler/`nnode_modules/`n.DS_Store`n" -Encoding UTF8
    }

    git add -A
    $changes = git status --porcelain
    if ($changes) {
        Write-Step "Committing and pushing to origin/$Branch..."
        git commit -m "Deploy Opus Web iOS PWA"
        git push -u origin $Branch
        Write-Host "Successfully pushed to $RepoUrl ($Branch branch)!" -ForegroundColor Green
    } else {
        Write-Host "No changes to commit — '$Branch' branch is already up to date." -ForegroundColor Yellow
    }

    # 6. Cloudflare Pages Deploy ($0/month forever)
    $doCliDeploy = $DeployNow.IsPresent
    if (-not $doCliDeploy) {
        Write-Host "`nChoose how to publish live on Cloudflare Pages (`$0/month):" -ForegroundColor Cyan
        Write-Host "  [1] Deploy right now via Wrangler CLI (instant live HTTPS URL)"
        Write-Host "  [2] Open Cloudflare Dashboard to connect GitHub '$Branch' branch (auto-deploys on push)"
        Write-Host "  [3] Exit (already pushed to GitHub)"
        $choice = Read-Host "Select 1, 2, or 3"
        if ($choice -eq "1") { $doCliDeploy = $true }
        elseif ($choice -eq "2") {
            Write-Host "`nIn Cloudflare Pages -> Connect to Git:" -ForegroundColor Yellow
            Write-Host "  Repo:             killnbro-ui/Opus"
            Write-Host "  Branch:           $Branch"
            Write-Host "  Build command:    (leave blank)"
            Write-Host "  Build output dir: public`n"
            Start-Process "https://dash.cloudflare.com"
        }
    }

    if ($doCliDeploy) {
        if (-not (Get-Command npx -ErrorAction SilentlyContinue)) {
            Write-Host "Node.js/npx not found. Install Node.js LTS or use Cloudflare Dashboard -> Connect to Git." -ForegroundColor Yellow
            Start-Process "https://dash.cloudflare.com"
        } else {
            Write-Step "Deploying live to Cloudflare Pages ($ProjectName)..."
            Write-Host "If prompted, sign in to your free Cloudflare account in the browser." -ForegroundColor Yellow
            npx --yes wrangler pages deploy public --project-name $ProjectName --branch $Branch
            Write-Host "`nDone! Open your *.pages.dev URL in iPhone Safari -> Share -> Add to Home Screen." -ForegroundColor Green
        }
    }

    Pop-Location
} finally {
    if (Test-Path $workDir) {
        Remove-Item -Path $workDir -Recurse -Force -ErrorAction SilentlyContinue
    }
}
