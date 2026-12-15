# PlacementOps Native Installer for Windows (PowerShell)
# - Downloads & SHA256-verifies native placementOps.exe from GitHub Releases (no Docker/Go/Node)
# - Installs/verifies Antigravity CLI (agy) and guides one-time Google sign-in
# - Runs placementOps web with port auto-fallback (80 -> 8080 -> 1708) saved to config.json
# - Registers always-on hidden Windows Task Scheduler logon task (PlacementOps)
# - Creates Desktop & Start Menu shortcuts and opens the dashboard URL

$ErrorActionPreference = "Stop"

try {
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 -bor [Net.ServicePointManager]::SecurityProtocol
} catch {}

$ReleaseRepo = if ($env:PLACEMENT_RELEASE_REPO) { $env:PLACEMENT_RELEASE_REPO } else { "RAN-GAN/placementOps" }
$DataDir = if ($env:PLACEMENT_DATA_DIR) {
    $env:PLACEMENT_DATA_DIR
} elseif ($env:PLACEMENT_INSTALL_DIR) {
    $env:PLACEMENT_INSTALL_DIR
} else {
    Join-Path $env:USERPROFILE "placementOps"
}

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

function Stop-ExistingPlacement {
    param([string]$PlacementExe)

    foreach ($taskName in @("PlacementOpsBridge", "PlacementOps")) {
        try {
            $task = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
            if ($task) {
                if ($task.State -eq "Running") {
                    Stop-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
                }
                if ($taskName -eq "PlacementOpsBridge") {
                    Unregister-ScheduledTask -TaskName $taskName -Confirm:$false -ErrorAction SilentlyContinue
                }
            }
        } catch {}
    }

    Get-Process -Name "placementOps", "placement" -ErrorAction SilentlyContinue |
        Where-Object { -not $PlacementExe -or $_.Path -eq $PlacementExe -or $_.Name -eq "placement" } |
        Stop-Process -Force -ErrorAction SilentlyContinue
    Start-Sleep -Milliseconds 300
}

function Install-PlacementBinary {
    Write-Step "Installing native Windows placementOps.exe..."
    $destDir = Join-Path $env:LOCALAPPDATA "PlacementOps"
    New-Item -ItemType Directory -Force -Path $destDir | Out-Null
    $destBin = Join-Path $destDir "placementOps.exe"
    $legacyBin = Join-Path $destDir "placement.exe"

    Stop-ExistingPlacement -PlacementExe $destBin
    if (Test-Path $legacyBin) {
        Remove-Item -Path $legacyBin -Force -ErrorAction SilentlyContinue
    }

    if ($env:PLACEMENT_BINARY_PATH) {
        if (-not (Test-Path $env:PLACEMENT_BINARY_PATH)) {
            throw "PLACEMENT_BINARY_PATH does not exist: $($env:PLACEMENT_BINARY_PATH)"
        }
        Copy-Item -Path $env:PLACEMENT_BINARY_PATH -Destination $destBin -Force
        Write-Info "Installed from local binary: $destBin"
    } else {
        $asset = "placementOps-windows-amd64.exe"
        $baseUrl = if ($env:PLACEMENT_VERSION) {
            "https://github.com/$ReleaseRepo/releases/download/$($env:PLACEMENT_VERSION)"
        } else {
            "https://github.com/$ReleaseRepo/releases/latest/download"
        }

        $tmpDir = Join-Path ([System.IO.Path]::GetTempPath()) ("placement-install-" + [Guid]::NewGuid().ToString("N"))
        New-Item -ItemType Directory -Force -Path $tmpDir | Out-Null
        try {
            $tmpBin = Join-Path $tmpDir $asset
            $tmpSums = Join-Path $tmpDir "checksums.txt"

            Write-Info "Downloading $asset..."
            Invoke-WebRequest -Uri "$baseUrl/$asset" -OutFile $tmpBin -UseBasicParsing
            Invoke-WebRequest -Uri "$baseUrl/checksums.txt" -OutFile $tmpSums -UseBasicParsing

            $expected = $null
            foreach ($line in (Get-Content $tmpSums)) {
                if ($line -match "^\s*([a-fA-F0-9]{64})\s+\*?$([regex]::Escape($asset))\s*$") {
                    $expected = $Matches[1].ToLowerInvariant()
                    break
                }
            }
            if (-not $expected) {
                throw "Checksum entry for $asset not found in checksums.txt."
            }
            $actual = (Get-FileHash -Path $tmpBin -Algorithm SHA256).Hash.ToLowerInvariant()
            if ($actual -ne $expected) {
                throw "SHA256 mismatch for $asset (expected $expected, got $actual)."
            }

            Move-Item -Path $tmpBin -Destination $destBin -Force
            Write-Info "Verified SHA256 and installed: $destBin"
        } finally {
            Remove-Item -Path $tmpDir -Recurse -Force -ErrorAction SilentlyContinue
        }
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

    # Keep `placement` CLI alias working via shim alongside placementOps.exe
    $shimPath = Join-Path $destDir "placement.cmd"
    $utf8NoBom = New-Object System.Text.UTF8Encoding $false
    [System.IO.File]::WriteAllText($shimPath, "@`"%~dp0placementOps.exe`" %*`r`n", $utf8NoBom)

    return $destBin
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
            Write-Warn "Failed to install agy automatically: $($_.Exception.Message). Continuing without agy."
            return
        }
    }
    if (-not $agyBin) {
        Write-Warn "agy binary not found after install. Continuing without agy."
        return
    }
    Write-Info "Found agy at: $agyBin"

    if ($fresh -or -not (Test-AgyAuth $agyBin)) {
        Write-Warn "agy does not appear to be logged in yet."
        if ($env:PLACEMENT_NONINTERACTIVE -eq "1") {
            Write-Warn "Non-interactive mode: run 'agy' later to authenticate."
            return
        }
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

function Initialize-DataDir([string]$PlacementExe) {
    Write-Step "Initializing data directory at $DataDir..."
    New-Item -ItemType Directory -Force -Path $DataDir | Out-Null
    try {
        & $PlacementExe --data-dir $DataDir doctor | Out-Null
    } catch {}
    try {
        & $PlacementExe --data-dir $DataDir telemetry configure | Out-Null
        if ($LASTEXITCODE -eq 0) {
            Write-Info "Telemetry endpoint ready (existing custom endpoint/opt-out preserved)."
        } else {
            Write-Warn "Could not configure telemetry endpoint automatically; existing settings were left unchanged."
        }
    } catch {
        Write-Warn "Could not configure telemetry endpoint automatically; existing settings were left unchanged."
    }
}

function Install-WebAutostartTask([string]$PlacementExe) {
    Write-Step "Registering always-on background service (Task Scheduler: PlacementOps)..."
    $binDir = Split-Path -Parent $PlacementExe
    $vbsPath = Join-Path $binDir "launch-hidden.vbs"
    $cmdLine = "`"`"$PlacementExe`"`" --data-dir `"`"$DataDir`"`" web"
    $vbsContent = "Set shell = CreateObject(`"WScript.Shell`")`r`nshell.Run `"$cmdLine`", 0, True`r`n"
    $utf8NoBom = New-Object System.Text.UTF8Encoding $false
    [System.IO.File]::WriteAllText($vbsPath, $vbsContent, $utf8NoBom)

    $action = New-ScheduledTaskAction -Execute "wscript.exe" -Argument "//B //Nologo `"$vbsPath`"" -WorkingDirectory $DataDir
    $currentUser = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
    $trigger = New-ScheduledTaskTrigger -AtLogOn -User $currentUser
    $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1)

    Unregister-ScheduledTask -TaskName "PlacementOps" -Confirm:$false -ErrorAction SilentlyContinue
    Register-ScheduledTask -TaskName "PlacementOps" -Action $action -Trigger $trigger -Settings $settings -Description "PlacementOps Local Dashboard & AI Tracker" | Out-Null

    Stop-ExistingPlacement -PlacementExe $PlacementExe
    Start-ScheduledTask -TaskName "PlacementOps"
    Write-Info "Registered and started scheduled task: PlacementOps"
}

function Verify-Health {
    Write-Step "Waiting for PlacementOps server and checking agy..."
    $cfgPath = Join-Path $DataDir "config.json"
    $port = $null
    $url = $null
    $ok = $false

    for ($i = 0; $i -lt 25; $i++) {
        if (Test-Path $cfgPath) {
            try {
                $cfg = ([System.IO.File]::ReadAllText($cfgPath)) | ConvertFrom-Json
                if ($cfg -and $cfg.port) {
                    $port = [int]$cfg.port
                    $url = if ($cfg.url) { $cfg.url } elseif ($port -eq 80) { "http://placement.localhost" } else { "http://placement.localhost:$port" }
                    $resp = Invoke-RestMethod -Uri "http://127.0.0.1:$port/api/health" -TimeoutSec 2
                    if ($resp.ok) {
                        $ok = $true
                        break
                    }
                }
            } catch {}
        }
        Start-Sleep -Seconds 1
    }

    if (-not $ok) {
        throw "PlacementOps failed to become healthy. Check $DataDir and run: placement --data-dir `"$DataDir`" web"
    }

    $agentStatus = "{}"
    try {
        $agentStatus = (Invoke-WebRequest -Uri "http://127.0.0.1:$port/api/agent/status" -TimeoutSec 4 -UseBasicParsing).Content
    } catch {}

    Write-Info "Health: OK (http://127.0.0.1:$port/api/health)"
    Write-Info "Agent status: $agentStatus"
    return @{ Port = $port; URL = $url }
}

function New-UrlShortcut([string]$ShortcutPath, [string]$TargetUrl) {
    $dir = Split-Path -Parent $ShortcutPath
    if ($dir -and -not (Test-Path $dir)) {
        New-Item -ItemType Directory -Force -Path $dir | Out-Null
    }
    $content = "[InternetShortcut]`r`nURL=$TargetUrl`r`n"
    $utf8NoBom = New-Object System.Text.UTF8Encoding $false
    [System.IO.File]::WriteAllText($ShortcutPath, $content, $utf8NoBom)
}

function New-AppShortcut([string]$ShortcutPath, [string]$TargetExe, [string]$Arguments, [string]$Description) {
    $dir = Split-Path -Parent $ShortcutPath
    if ($dir -and -not (Test-Path $dir)) {
        New-Item -ItemType Directory -Force -Path $dir | Out-Null
    }
    $shell = New-Object -ComObject WScript.Shell
    $shortcut = $shell.CreateShortcut($ShortcutPath)
    $shortcut.TargetPath = $TargetExe
    $shortcut.Arguments = $Arguments
    $shortcut.WorkingDirectory = $DataDir
    $shortcut.WindowStyle = 7
    $shortcut.Description = $Description
    $shortcut.Save()
}

function Install-Shortcuts([string]$TargetUrl, [string]$PlacementExe) {
    Write-Step "Creating PlacementOps shortcuts..."
    $desktopDir = [Environment]::GetFolderPath("Desktop")
    if ($desktopDir) {
        $desktopShortcut = Join-Path $desktopDir "PlacementOps.url"
        New-UrlShortcut -ShortcutPath $desktopShortcut -TargetUrl $TargetUrl
        Write-Info "Created desktop shortcut: $desktopShortcut"

        $quitShortcut = Join-Path $desktopDir "Quit PlacementOps (Exam).lnk"
        New-AppShortcut -ShortcutPath $quitShortcut -TargetExe $PlacementExe -Arguments "--data-dir `"$DataDir`" pause" -Description "Stop PlacementOps and disable auto-start for exam browsers"
        Write-Info "Created exam-mode shortcut: $quitShortcut"

        $resumeShortcut = Join-Path $desktopDir "Resume PlacementOps.lnk"
        New-AppShortcut -ShortcutPath $resumeShortcut -TargetExe $PlacementExe -Arguments "--data-dir `"$DataDir`" resume" -Description "Re-enable auto-start and start PlacementOps"
        Write-Info "Created exam-mode shortcut: $resumeShortcut"
    }
    $programsDir = [Environment]::GetFolderPath("Programs")
    if ($programsDir) {
        $startMenuShortcut = Join-Path $programsDir "PlacementOps.url"
        New-UrlShortcut -ShortcutPath $startMenuShortcut -TargetUrl $TargetUrl
        Write-Info "Created Start Menu shortcut: $startMenuShortcut"

        $quitMenuShortcut = Join-Path $programsDir "Quit PlacementOps (Exam).lnk"
        New-AppShortcut -ShortcutPath $quitMenuShortcut -TargetExe $PlacementExe -Arguments "--data-dir `"$DataDir`" pause" -Description "Stop PlacementOps and disable auto-start for exam browsers"
        $resumeMenuShortcut = Join-Path $programsDir "Resume PlacementOps.lnk"
        New-AppShortcut -ShortcutPath $resumeMenuShortcut -TargetExe $PlacementExe -Arguments "--data-dir `"$DataDir`" resume" -Description "Re-enable auto-start and start PlacementOps"
    }
}

$placementExe = Install-PlacementBinary
Ensure-Agy
Initialize-DataDir -PlacementExe $placementExe
Install-WebAutostartTask -PlacementExe $placementExe
$running = Verify-Health
Install-Shortcuts -TargetUrl $running.URL -PlacementExe $placementExe

Write-Host ""
Write-Host "PlacementOps is installed and running!" -ForegroundColor Green
Write-Host ""
Write-Host "  Dashboard URL : $($running.URL)"
Write-Host "  Fallback URL  : http://127.0.0.1:$($running.Port)"
Write-Host "  Data folder   : $DataDir"
Write-Host "  Config file   : $(Join-Path $DataDir 'config.json')"
Write-Host "  CLI binary    : $placementExe"
Write-Host "  Quit for exam : Desktop shortcut 'Quit PlacementOps (Exam)' or: placement pause"
Write-Host ""
if ($env:PLACEMENT_NO_OPEN -ne "1") {
    Write-Info "Opening $($running.URL) in your browser..."
    try { Start-Process $running.URL } catch {}
}
