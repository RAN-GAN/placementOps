# PlacementOps All-in-One Installer for Windows (PowerShell)
# - Clones PlacementOps into %USERPROFILE%\placementOps if run standalone (irm | iex)
# - Installs/starts Docker Desktop if missing or stopped
# - Installs/verifies Antigravity CLI (agy) and guides one-time login
# - Extracts native Windows placement.exe from Docker (zero Go/Node on host)
# - Selects first available port (80 -> 8080 -> 1708) and starts container
# - Registers always-on Windows Task Scheduler logon task (PlacementOpsBridge)

$ErrorActionPreference = "Stop"

$RepoUrl = if ($env:PLACEMENT_REPO_URL) { $env:PLACEMENT_REPO_URL } else { "https://github.com/RAN-GAN/placementOps.git" }
$DefaultInstallDir = if ($env:PLACEMENT_INSTALL_DIR) { $env:PLACEMENT_INSTALL_DIR } else { Join-Path $env:USERPROFILE "placementOps" }
$RepoDir = $null

function Write-Step([string]$Message) {
    Write-Host ""
    Write-Host "==> $Message" -ForegroundColor Cyan
}

function Write-Info([string]$Message) {
    Write-Host "    $Message"
}

function Write-Warn([string]$Message) {
    Write-Host "[warn] $Message" -ForegroundColor Yellow
}

function Invoke-NativeQuiet([scriptblock]$Command) {
    $prev = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    try {
        $output = & $Command 2>&1
        $code = $LASTEXITCODE
    } finally {
        $ErrorActionPreference = $prev
    }
    return @{
        ExitCode = $code
        Output   = $output
    }
}

function Invoke-NativeStream([scriptblock]$Command) {
    $prev = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    try {
        $global:LASTEXITCODE = 0
        & $Command | Out-Host
        return [int]$LASTEXITCODE
    } finally {
        $ErrorActionPreference = $prev
    }
}

function Stop-PlacementBridgeProcess([string]$PlacementExe) {
    try {
        $task = Get-ScheduledTask -TaskName "PlacementOpsBridge" -ErrorAction SilentlyContinue
        if ($task -and $task.State -eq "Running") {
            Stop-ScheduledTask -TaskName "PlacementOpsBridge" -ErrorAction SilentlyContinue
        }
    } catch {}
    Get-Process -Name "placement" -ErrorAction SilentlyContinue |
        Where-Object { -not $PlacementExe -or $_.Path -eq $PlacementExe } |
        Stop-Process -Force -ErrorAction SilentlyContinue
}

function Ensure-Git {
    if (Get-Command git -ErrorAction SilentlyContinue) { return }
    Write-Step "Installing Git..."
    $winget = Get-Command winget -ErrorAction SilentlyContinue
    if (-not $winget) {
        throw "git is required to clone PlacementOps. Install Git for Windows from https://git-scm.com/ and re-run."
    }
    winget install -e --id Git.Git --accept-package-agreements --accept-source-agreements
    if ($LASTEXITCODE -ne 0) {
        throw "Git installation failed (exit code $LASTEXITCODE). Install Git manually and re-run."
    }
    $env:Path = [Environment]::GetEnvironmentVariable("Path", "Machine") + ";" + [Environment]::GetEnvironmentVariable("Path", "User")
}

function Resolve-Repo {
    $scriptPath = $MyInvocation.ScriptName
    if (-not $scriptPath) { $scriptPath = $PSCommandPath }
    if ($scriptPath -and (Test-Path $scriptPath)) {
        $candidate = (Resolve-Path (Join-Path (Split-Path -Parent $scriptPath) "..")).Path
        if ((Test-Path (Join-Path $candidate "docker-compose.yml")) -and (Test-Path (Join-Path $candidate "Dockerfile"))) {
            $script:RepoDir = $candidate
            Set-Location $script:RepoDir
            return
        }
    }

    $cwd = (Get-Location).Path
    if ((Test-Path (Join-Path $cwd "docker-compose.yml")) -and (Test-Path (Join-Path $cwd "Dockerfile"))) {
        $script:RepoDir = $cwd
        Set-Location $script:RepoDir
        return
    }

    Ensure-Git
    $script:RepoDir = $DefaultInstallDir
    if (Test-Path (Join-Path $script:RepoDir ".git")) {
        Write-Step "Updating existing checkout in $script:RepoDir..."
        $dirtyRes = Invoke-NativeQuiet { git -C $script:RepoDir status --porcelain }
        if (-not $dirtyRes.Output) {
            $pullRes = Invoke-NativeQuiet { git -C $script:RepoDir pull --ff-only }
            if ($pullRes.ExitCode -ne 0) { Write-Warn "Could not fast-forward $script:RepoDir; using existing files." }
        } else {
            Write-Info "Local changes present in $script:RepoDir; skipping git pull."
        }
    } elseif ((Test-Path $script:RepoDir) -and @(Get-ChildItem -Force $script:RepoDir -ErrorAction SilentlyContinue).Count -gt 0) {
        throw "Target directory $script:RepoDir already exists and is not a git repo. Set `$env:PLACEMENT_INSTALL_DIR to another path."
    } else {
        Write-Step "Cloning PlacementOps into $script:RepoDir..."
        git clone $RepoUrl $script:RepoDir
        if ($LASTEXITCODE -ne 0) { throw "Failed to clone $RepoUrl into $script:RepoDir." }
    }
    Set-Location $script:RepoDir
}

function Set-DockerSettingsKeys([string]$FilePath) {
    try {
        $dir = Split-Path -Parent $FilePath
        if (-not (Test-Path $dir)) {
            New-Item -ItemType Directory -Force -Path $dir | Out-Null
        }
        $obj = $null
        if (Test-Path $FilePath) {
            $raw = [System.IO.File]::ReadAllText($FilePath)
            if ($raw -and $raw.Trim()) {
                $obj = $raw | ConvertFrom-Json
            }
        }
        if (-not $obj) {
            $obj = New-Object PSObject
        }
        $obj | Add-Member -NotePropertyName "autoStart" -NotePropertyValue $true -Force
        $obj | Add-Member -NotePropertyName "openUIOnStartupDisabled" -NotePropertyValue $true -Force
        $json = ($obj | ConvertTo-Json -Depth 16) + "`n"
        $utf8NoBom = New-Object System.Text.UTF8Encoding $false
        [System.IO.File]::WriteAllText($FilePath, $json, $utf8NoBom)
        return $true
    } catch {
        Write-Warn "Could not update ${FilePath}: $($_.Exception.Message)"
        return $false
    }
}

function Enable-DockerSilentAutoStart {
    if (-not $env:APPDATA) { return }
    $dockerCfgDir = Join-Path $env:APPDATA "Docker"
    $storePath = Join-Path $dockerCfgDir "settings-store.json"
    $legacyPath = Join-Path $dockerCfgDir "settings.json"

    $updated = Set-DockerSettingsKeys -FilePath $storePath
    if (Test-Path $legacyPath) {
        Set-DockerSettingsKeys -FilePath $legacyPath | Out-Null
    }
    if ($updated) {
        Write-Info "Configured Docker Desktop for silent system-tray startup and auto-start on login."
    }
}

function Ensure-Docker {
    Write-Step "Checking Docker & Docker Compose..."
    $dockerCmd = Get-Command docker -ErrorAction SilentlyContinue
    if (-not $dockerCmd) {
        Write-Info "Docker not found. Installing Docker Desktop via winget..."
        $winget = Get-Command winget -ErrorAction SilentlyContinue
        if (-not $winget) {
            throw "winget is unavailable. Please install Docker Desktop from https://www.docker.com/products/docker-desktop/ and re-run."
        }
        winget install -e --id Docker.DockerDesktop --accept-package-agreements --accept-source-agreements
        if ($LASTEXITCODE -ne 0) {
            throw "Docker Desktop installation failed (exit code $LASTEXITCODE). Install Docker Desktop manually and re-run."
        }
        $env:Path = [Environment]::GetEnvironmentVariable("Path", "Machine") + ";" + [Environment]::GetEnvironmentVariable("Path", "User")
    }

    $dockerCheck = Invoke-NativeQuiet { docker info }
    if ($dockerCheck.ExitCode -ne 0) {
        $desktopExe = Join-Path $env:ProgramFiles "Docker\Docker\Docker Desktop.exe"
        if (Test-Path $desktopExe) {
            Enable-DockerSilentAutoStart
            Write-Info "Starting Docker Desktop quietly in system tray..."
            Start-Process -FilePath $desktopExe -WindowStyle Minimized
        } else {
            Write-Warn "Docker Desktop executable not found at $desktopExe. If you just installed Docker Desktop / WSL2 for the first time, sign out or reboot Windows, open Docker Desktop once, then re-run scripts\install.ps1."
            exit 1
        }

        $waited = 0
        while ($waited -lt 120) {
            Start-Sleep -Seconds 3
            $waited += 3
            $dockerCheck = Invoke-NativeQuiet { docker info }
            if ($dockerCheck.ExitCode -eq 0) { break }
        }
        $dockerCheck = Invoke-NativeQuiet { docker info }
        if ($dockerCheck.ExitCode -ne 0) {
            Write-Warn "Docker daemon did not become ready within 120s. If WSL2 / Hyper-V was just enabled, reboot Windows, start Docker Desktop, and re-run scripts\install.ps1."
            exit 1
        }
    } elseif ($env:APPDATA) {
        $storePath = Join-Path $env:APPDATA "Docker\settings-store.json"
        if (Test-Path $storePath) {
            try {
                $cfg = ([System.IO.File]::ReadAllText($storePath)) | ConvertFrom-Json
                if ($cfg -and $cfg.autoStart -ne $true) {
                    Write-Info "Tip: Enable 'Start Docker Desktop when you sign in' (and uncheck 'Open Docker Dashboard when Docker Desktop starts') in Docker Desktop Settings -> General so PlacementOps runs silently after reboot."
                }
            } catch {}
        }
    }

    $composeCheck = Invoke-NativeQuiet { docker compose version }
    if ($composeCheck.ExitCode -ne 0) {
        throw "'docker compose' is unavailable. Update Docker Desktop and re-run."
    }
    Write-Info "Docker is ready."
}

function Find-Agy {
    $cmd = Get-Command agy -ErrorAction SilentlyContinue
    if ($cmd) { return $cmd.Source }
    $candidates = @(
        (Join-Path $env:LOCALAPPDATA "agy\bin\agy.exe"),
        (Join-Path $env:USERPROFILE ".local\bin\agy.exe"),
        (Join-Path $env:USERPROFILE "bin\agy.exe")
    )
    foreach ($c in $candidates) {
        if (Test-Path $c) { return $c }
    }
    return $null
}

function Test-AgyAuth([string]$AgyBin) {
    $authDir = Join-Path $env:USERPROFILE ".gemini\antigravity-cli"
    if (-not (Test-Path $authDir)) { return $false }
    $files = Get-ChildItem -Path $authDir -Recurse -File -ErrorAction SilentlyContinue
    if (-not $files -or $files.Count -eq 0) { return $false }
    $outTmp = Join-Path $env:TEMP "agy-check.out"
    $errTmp = Join-Path $env:TEMP "agy-check.err"
    $p = $null
    try {
        $p = Start-Process -FilePath $AgyBin -ArgumentList "models" -NoNewWindow -PassThru -RedirectStandardOutput $outTmp -RedirectStandardError $errTmp
        if ($p -and $p.WaitForExit(8000) -and $p.ExitCode -eq 0) {
            return $true
        }
        if ($p -and -not $p.HasExited) { $p.Kill() }
    } catch {} finally {
        if ($p) { $p.Dispose() }
        Remove-Item -Path $outTmp, $errTmp -Force -ErrorAction SilentlyContinue
    }
    return @($files | Where-Object { $_.Name -match "json|token|cred" }).Count -gt 0
}

function Ensure-Agy {
    Write-Step "Checking Antigravity CLI (agy)..."
    $fresh = $false
    $agyBin = Find-Agy
    if (-not $agyBin) {
        Write-Info "agy CLI not found. Installing via official installer..."
        try {
            Invoke-RestMethod -Uri "https://antigravity.google/cli/install.ps1" | Invoke-Expression
            $fresh = $true
            $env:Path = [Environment]::GetEnvironmentVariable("Path", "Machine") + ";" + [Environment]::GetEnvironmentVariable("Path", "User")
            $agyBin = Find-Agy
        } catch {
            Write-Warn "Failed to install agy automatically: $($_.Exception.Message). Continuing in standalone mode."
            return
        }
    }
    if (-not $agyBin) {
        Write-Warn "agy binary not found after install. Continuing in standalone mode."
        return
    }
    Write-Info "Found agy at: $agyBin"

    if ($fresh -or -not (Test-AgyAuth $agyBin)) {
        Write-Warn "agy does not appear to be logged in yet."
        $ans = Read-Host "    Launch interactive 'agy' Google sign-in now? [Y/n]"
        if ($ans -notmatch "^[nN]") {
            Write-Info "Complete Google Sign-In in agy, then exit agy to continue installation."
            & $agyBin
        } else {
            Write-Warn "Skipped agy login. Run 'agy' later to authenticate."
        }
    } else {
        Write-Info "agy is authenticated."
    }
}

function Install-HostPlacementBinary {
    Write-Step "Provisioning native Windows placement.exe from Docker..."
    $destDir = Join-Path $env:LOCALAPPDATA "PlacementOps"
    New-Item -ItemType Directory -Force -Path $destDir | Out-Null
    $destBin = Join-Path $destDir "placement.exe"

    $buildVersion = "dev"
    if ((Get-Command git -ErrorAction SilentlyContinue) -and (Test-Path ".git")) {
        $tagRes = Invoke-NativeQuiet { git describe --tags --exact-match }
        if ($tagRes.ExitCode -eq 0 -and $tagRes.Output) {
            $buildVersion = ($tagRes.Output | Select-Object -First 1).ToString().Trim()
        }
    }

    docker build --target host-binaries --build-arg HOST_OS=windows --build-arg HOST_ARCH=amd64 --build-arg "VERSION=$buildVersion" -t placement-host-bin . | Out-Host
    if ($LASTEXITCODE -ne 0) { throw "Docker build for host binary failed." }

    # Stop any running bridge/placement.exe holding the destination binary locked on Windows.
    Stop-PlacementBridgeProcess -PlacementExe $destBin

    $cid = (docker create placement-host-bin).Trim()
    try {
        docker cp "${cid}:/host-bin/placement-windows-amd64.exe" $destBin | Out-Host
        if ($LASTEXITCODE -ne 0) { throw "Failed to copy placement.exe from Docker image." }
    } finally {
        Invoke-NativeQuiet { docker rm -f $cid } | Out-Null
    }

    $userPath = [Environment]::GetEnvironmentVariable("Path", "User")
    if (-not $userPath) { $userPath = "" }
    if (-not ($userPath.Split(";") -contains $destDir)) {
        $newPath = if ($userPath) { "$destDir;$userPath" } else { $destDir }
        [Environment]::SetEnvironmentVariable("Path", $newPath, "User")
    }
    if (-not ($env:Path.Split(";") -contains $destDir)) {
        $env:Path = "$destDir;$env:Path"
    }
    Write-Info "Installed host binary: $destBin"
    return $destBin
}

function Test-PortFree([int]$Port) {
    $psRes = Invoke-NativeQuiet { docker ps --format "{{.Names}} {{.Ports}}" }
    if ($psRes.ExitCode -eq 0 -and ($psRes.Output | Select-String "placement-tracker.*:${Port}->8080")) {
        return $true
    }
    $listener = $null
    try {
        $listener = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Any, $Port)
        $listener.Start()
        return $true
    } catch {
        return $false
    } finally {
        if ($listener) {
            try { $listener.Stop() } catch {}
        }
    }
}

function Get-ExistingEnvVar([string]$Key) {
    if (-not (Test-Path ".env")) { return $null }
    $line = Get-Content ".env" | Where-Object { $_ -match "^${Key}=" } | Select-Object -First 1
    if ($line) { return ($line -split "=", 2)[1].Trim() }
    return $null
}

function New-RandomToken {
    $bytes = New-Object byte[] 32
    $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    try {
        $rng.GetBytes($bytes)
    } finally {
        $rng.Dispose()
    }
    return ([System.BitConverter]::ToString($bytes) -replace "-", "").ToLowerInvariant()
}

function Write-EnvFile([int]$Port, [string]$Token) {
    $tz = Get-ExistingEnvVar "TZ"
    if (-not $tz) { $tz = "UTC" }
    $content = @(
        "PLACEMENT_DOMAIN=placement.localhost",
        "PLACEMENT_PORT=$Port",
        "PLACEMENT_DATA_DIR=./placement-data",
        "AGY_BRIDGE_URL=http://host.docker.internal:8091",
        "AGY_BRIDGE_PORT=8091",
        "AGY_BRIDGE_TOKEN=$Token",
        "PUID=1000",
        "PGID=1000",
        "TZ=$tz",
        ""
    ) -join "`n"
    $utf8NoBom = New-Object System.Text.UTF8Encoding $false
    [System.IO.File]::WriteAllText((Join-Path (Get-Location).Path ".env"), $content, $utf8NoBom)
}

function Start-ContainerWithFallback {
    Write-Step "Selecting port (80 -> 8080 -> 1708) and starting PlacementOps container..."
    $dataDir = Join-Path $RepoDir "placement-data"
    New-Item -ItemType Directory -Force -Path $dataDir | Out-Null

    $token = Get-ExistingEnvVar "AGY_BRIDGE_TOKEN"
    if (-not $token) { $token = New-RandomToken }

    foreach ($candidate in @(80, 8080, 1708)) {
        if (-not (Test-PortFree $candidate)) {
            Write-Info "Port $candidate is unavailable; trying next..."
            continue
        }
        Write-EnvFile -Port $candidate -Token $token
        Write-Info "Trying port $candidate..."
        $upCode = Invoke-NativeStream { docker compose up -d --build }
        if ($upCode -eq 0) {
            Write-Info "Container running on port $candidate"
            return @{ Port = $candidate; Token = $token }
        }
        Write-Warn "Failed to bind port $candidate (may be reserved by Hyper-V/WinNAT); trying fallback..."
        Invoke-NativeQuiet { docker compose down } | Out-Null
    }
    throw "Could not bind any of ports 80, 8080, or 1708."
}

function Configure-HostsBestEffort {
    Write-Step "Checking placement.localhost hosts entry..."
    $hostsPath = Join-Path $env:SystemRoot "System32\drivers\etc\hosts"
    if (Test-Path $hostsPath) {
        $content = Get-Content $hostsPath -Raw -ErrorAction SilentlyContinue
        if ($content -match "(?m)^\s*127\.0\.0\.1\s+.*\bplacement\.localhost\b") {
            Write-Info "placement.localhost already present in hosts file."
            return
        }
    }
    $isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
    if ($isAdmin) {
        Add-Content -Path $hostsPath -Value "`r`n127.0.0.1 placement.localhost"
        Write-Info "Added placement.localhost to $hostsPath."
    } else {
        Write-Info "Non-admin shell: skipping hosts edit (Chrome/Edge/Firefox resolve *.localhost to 127.0.0.1 natively)."
    }
}

function Install-BridgeTask([string]$PlacementExe, [int]$Port, [string]$Token) {
    Write-Step "Registering always-on Windows Task Scheduler bridge (PlacementOpsBridge)..."
    $dataDir = Join-Path $RepoDir "placement-data"
    $apiUrl = "http://127.0.0.1:$Port"
    $argList = "bridge --host 0.0.0.0 --port 8091 --data-dir `"$dataDir`" --api-url `"$apiUrl`" --token `"$Token`""

    $action = New-ScheduledTaskAction -Execute $PlacementExe -Argument $argList -WorkingDirectory $dataDir
    $currentUser = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
    $trigger = New-ScheduledTaskTrigger -AtLogOn -User $currentUser
    $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1)

    Unregister-ScheduledTask -TaskName "PlacementOpsBridge" -Confirm:$false -ErrorAction SilentlyContinue
    Register-ScheduledTask -TaskName "PlacementOpsBridge" -Action $action -Trigger $trigger -Settings $settings -Description "PlacementOps Host agy Bridge" | Out-Null

    # Stop any existing bridge process before starting
    Stop-PlacementBridgeProcess -PlacementExe $PlacementExe
    Start-ScheduledTask -TaskName "PlacementOpsBridge"
    Write-Info "Registered and started scheduled task: PlacementOpsBridge"
}

function Verify-Health([int]$Port) {
    Write-Step "Verifying container health and host agy bridge..."
    $base = "http://127.0.0.1:$Port"
    $ok = $false
    for ($i = 0; $i -lt 20; $i++) {
        try {
            $resp = Invoke-RestMethod -Uri "$base/api/health" -TimeoutSec 3
            if ($resp.ok) {
                $ok = $true
                break
            }
        } catch {}
        Start-Sleep -Seconds 2
    }
    if (-not $ok) {
        docker compose logs --tail=30
        throw "Health check failed at $base/api/health"
    }
    $agentStatus = "{}"
    try {
        $agentStatus = (Invoke-WebRequest -Uri "$base/api/agent/status" -TimeoutSec 4 -UseBasicParsing).Content
    } catch {}
    Write-Info "Health: OK ($base/api/health)"
    Write-Info "Agent bridge status: $agentStatus"
}

Resolve-Repo
Ensure-Docker
Ensure-Agy
$placementExe = Install-HostPlacementBinary
$deploy = Start-ContainerWithFallback
Configure-HostsBestEffort
Install-BridgeTask -PlacementExe $placementExe -Port $deploy.Port -Token $deploy.Token
Verify-Health -Port $deploy.Port

$url = if ($deploy.Port -eq 80) { "http://placement.localhost" } else { "http://placement.localhost:$($deploy.Port)" }
Write-Host ""
Write-Host "PlacementOps is installed and running!" -ForegroundColor Green
Write-Host ""
Write-Host "  Dashboard URL : $url"
Write-Host "  Fallback URL  : http://127.0.0.1:$($deploy.Port)"
Write-Host "  Data folder   : $(Join-Path $RepoDir 'placement-data')"
Write-Host "  Host CLI      : $placementExe"
Write-Host ""
if (-not $env:PLACEMENT_NO_OPEN) {
    Write-Info "Opening $url in your browser..."
    try { Start-Process $url } catch {}
}
Write-Host ""
Write-Host "  To migrate existing data from a local checkout:"
Write-Host "    placement export --out backup.zip"
Write-Host "    placement --data-dir `"$(Join-Path $RepoDir 'placement-data')`" import --in backup.zip"
Write-Host "    docker compose restart"
Write-Host ""
