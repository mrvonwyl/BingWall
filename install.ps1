# Installs or updates BingWall on Windows to the latest release.
#
#   irm https://raw.githubusercontent.com/mrvonwyl/BingWall/main/install.ps1 | iex
#
# Downloads the latest BingWall-Setup-<version>.exe, stops any running BingWall,
# runs the per-user installer silently (no admin rights) and starts BingWall.
# Running it again updates to the latest release and keeps settings and history.
# Works in Windows PowerShell 5.1 and PowerShell 7.

# Everything runs inside a script block so that, under `iex`, nothing leaks into
# the caller's session and an error never closes the caller's window (no `exit`).
& {
    Set-StrictMode -Version Latest
    $ErrorActionPreference = 'Stop'
    # Invoke-WebRequest's progress bar slows downloads a lot in Windows PowerShell 5.1.
    $ProgressPreference = 'SilentlyContinue'

    $repo = 'mrvonwyl/BingWall'
    # electron-builder's per-user NSIS installer records its install folder here.
    # The GUID is electron-builder's UUID v5 of the appId (dev.elysion.bingwall).
    $installRegistryKey = 'HKCU:\Software\673c40d8-dc40-5d5b-8b6d-33e72ddaeb72'
    $defaultInstallDir = Join-Path $env:LOCALAPPDATA 'Programs\BingWall'

    function Write-Step([string] $message) {
        Write-Host "==> $message"
    }

    if ($PSVersionTable.PSVersion.Major -lt 6) {
        # Windows PowerShell 5.1 may default to TLS 1.0, which GitHub refuses.
        [Net.ServicePointManager]::SecurityProtocol =
            [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
    }

    $tempDir = Join-Path ([IO.Path]::GetTempPath()) ("BingWall-install-" + [Guid]::NewGuid().ToString('N'))

    try {
        Write-Step 'Finding the latest BingWall release'
        try {
            $release = Invoke-RestMethod -UseBasicParsing `
                -Uri "https://api.github.com/repos/$repo/releases/latest" `
                -Headers @{ 'User-Agent' = 'BingWall-install'; 'Accept' = 'application/vnd.github+json' }
        } catch {
            throw "Could not reach GitHub to find the latest release. Check your internet connection and try again. ($($_.Exception.Message))"
        }

        $asset = @($release.assets | Where-Object { $_.name -match '^BingWall-Setup-.+\.exe$' }) | Select-Object -First 1
        if (-not $asset) {
            throw "The latest release ($($release.tag_name)) has no BingWall-Setup-<version>.exe to install."
        }

        Write-Step "Downloading $($asset.name)"
        New-Item -ItemType Directory -Path $tempDir | Out-Null
        $installer = Join-Path $tempDir $asset.name
        try {
            Invoke-WebRequest -UseBasicParsing -Uri $asset.browser_download_url -OutFile $installer `
                -Headers @{ 'User-Agent' = 'BingWall-install' }
        } catch {
            throw "Could not download $($asset.name). Check your internet connection and try again. ($($_.Exception.Message))"
        }

        $running = @(Get-Process -Name 'BingWall' -ErrorAction SilentlyContinue)
        if ($running.Count -gt 0) {
            Write-Step 'Stopping BingWall'
            $running | Stop-Process -Force -ErrorAction SilentlyContinue
            $running | Wait-Process -Timeout 30 -ErrorAction SilentlyContinue
            if (@(Get-Process -Name 'BingWall' -ErrorAction SilentlyContinue).Count -gt 0) {
                throw 'BingWall is still running and could not be stopped. Quit it from its tray menu and try again.'
            }
        }

        Write-Step "Installing BingWall $($release.tag_name)"
        $process = Start-Process -FilePath $installer -ArgumentList '/S' -Wait -PassThru
        if ($process.ExitCode -ne 0) {
            throw "The BingWall installer failed with exit code $($process.ExitCode)."
        }

        $installDir = $defaultInstallDir
        $recorded = Get-ItemProperty -Path $installRegistryKey -Name 'InstallLocation' -ErrorAction SilentlyContinue
        if ($recorded -and $recorded.InstallLocation) {
            $installDir = $recorded.InstallLocation
        }
        $appExe = Join-Path $installDir 'BingWall.exe'
        if (-not (Test-Path -LiteralPath $appExe -PathType Leaf)) {
            throw "The installer finished, but BingWall.exe is not in $installDir."
        }

        Write-Step 'Starting BingWall'
        Start-Process -FilePath $appExe -WorkingDirectory $installDir

        Write-Step "BingWall $($release.tag_name) is installed."
    } catch {
        Write-Host "BingWall install failed: $($_.Exception.Message)" -ForegroundColor Red
    } finally {
        if (Test-Path -LiteralPath $tempDir) {
            Remove-Item -LiteralPath $tempDir -Recurse -Force -ErrorAction SilentlyContinue
        }
    }
}
