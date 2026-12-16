# Fruvvo installer for Windows.
#
# Paste this into PowerShell and press Enter:
#   irm https://raw.githubusercontent.com/tirthak-doola/fruvvo/main/install.ps1 | iex
#
# What it does, step by step:
#   1. Checks your computer (64-bit Windows 10 version 1809 or newer, or Windows 11).
#   2. Installs Claude Code if you don't have it (Anthropic's official installer).
#   3. Downloads Fruvvo's app engine (Electron) and the Fruvvo app.
#   4. Puts Fruvvo in your user folder and adds it to the Start menu and Desktop.
#   5. Signs you in to Claude if needed, then opens Fruvvo.
# It needs no administrator rights and changes nothing outside your user folder.
# Running it again updates Fruvvo and keeps your bots and files.

& {
  $ErrorActionPreference = 'Stop'
  $ProgressPreference = 'SilentlyContinue'
  [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

  $Repo = if ($env:FRUVVO_REPO) { $env:FRUVVO_REPO } else { 'tirthak-doola/fruvvo' }
  $Ref = if ($env:FRUVVO_REF) { $env:FRUVVO_REF } else { 'main' }
  $ElectronVersion = '45.6.1'
  $Root = if ($env:FRUVVO_INSTALL_DIR) { $env:FRUVVO_INSTALL_DIR } else { Join-Path $env:LOCALAPPDATA 'Fruvvo' }
  $AppDir = Join-Path $Root 'app'
  $Exe = Join-Path $AppDir 'Fruvvo.exe'
  $ClaudeInstallUrl = if ($env:FRUVVO_CLAUDE_INSTALL_URL) { $env:FRUVVO_CLAUDE_INSTALL_URL } else { 'https://claude.ai/install.ps1' }

  function Write-Step($n, $text) { Write-Host ''; Write-Host "  [$n/5] $text" -ForegroundColor White }
  function Write-Ok($text) { Write-Host "        OK  $text" -ForegroundColor Green }
  function Write-Say($text) { Write-Host "        $text" }
  function Stop-Install($text) {
    Write-Host ''
    Write-Host '  Fruvvo could not be installed.' -ForegroundColor Red
    Write-Host "  $text"
    Write-Host ''
    throw 'FRUVVO_STOP'
  }

  function Find-Claude {
    $candidates = @(
      (Join-Path $env:USERPROFILE '.local\bin\claude.exe')
    )
    $cmd = Get-Command claude -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($cmd) { $candidates = @($cmd.Source) + $candidates }
    foreach ($c in $candidates) { if ($c -and (Test-Path $c)) { return $c } }
    return $null
  }

  # Windows PowerShell 5.1 can treat a program's progress or warnings as errors,
  # so programs run with errors set to Continue and are judged by their exit code.
  function Invoke-Program([scriptblock]$Block) {
    $old = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try { & $Block } finally { $ErrorActionPreference = $old }
  }

  function Get-File($url, $out, [switch]$Big) {
    $curl = Get-Command curl.exe -ErrorAction SilentlyContinue
    if ($curl) {
      $curlArgs = @('-fL', '--retry', '3', '-o', $out, $url)
      if ($Big) { $curlArgs = @('--progress-bar') + $curlArgs } else { $curlArgs = @('-sS') + $curlArgs }
      Invoke-Program { & $curl.Source @curlArgs }
      if ($LASTEXITCODE -ne 0) { Stop-Install "A download failed ($url). Check your internet connection and paste the install line again." }
    } else {
      Invoke-WebRequest -Uri $url -OutFile $out -UseBasicParsing
    }
  }

  function Expand-Zip($zip, $dest) {
    New-Item -ItemType Directory -Force -Path $dest | Out-Null
    $tar = Get-Command tar.exe -ErrorAction SilentlyContinue
    if ($tar) {
      Invoke-Program { & $tar.Source -xf $zip -C $dest }
      if ($LASTEXITCODE -eq 0) { return }
    }
    Expand-Archive -LiteralPath $zip -DestinationPath $dest -Force
  }

  $Tmp = Join-Path ([IO.Path]::GetTempPath()) ('fruvvo-' + [guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Force -Path $Tmp | Out-Null

  try {
    Write-Host ''
    Write-Host '  Installing Fruvvo  (about 3 minutes)' -ForegroundColor White

    # ---------- 1. Check this computer ----------
    Write-Step 1 'Checking your computer'
    if (-not [Environment]::Is64BitOperatingSystem) { Stop-Install 'Fruvvo needs 64-bit Windows.' }
    $build = [Environment]::OSVersion.Version.Build
    if ($build -lt 17763) { Stop-Install 'Fruvvo needs Windows 10 version 1809 or newer, or Windows 11.' }
    $Arch = if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64' -or $env:PROCESSOR_ARCHITEW6432 -eq 'ARM64') { 'arm64' } else { 'x64' }
    Write-Ok "Windows build $build, $Arch"

    # ---------- 2. Claude Code ----------
    Write-Step 2 'Claude Code'
    $Claude = Find-Claude
    if (-not $Claude) {
      Write-Say "Installing Claude Code with Anthropic's installer..."
      # Run it in its own PowerShell so it can't end this one.
      $cmd = "irm '$ClaudeInstallUrl' | iex"
      Invoke-Program { & powershell.exe -NoProfile -ExecutionPolicy Bypass -Command $cmd }
      $Claude = Find-Claude
      if (-not $Claude) { Stop-Install 'Claude Code did not install. Check your internet connection and paste the install line again.' }
    }
    Write-Ok 'Claude Code is ready'

    # ---------- 3. Download ----------
    Write-Step 3 'Downloading Fruvvo (about 120 MB)'
    $EngineUrl = if ($env:FRUVVO_ENGINE_URL) { $env:FRUVVO_ENGINE_URL } else { "https://github.com/electron/electron/releases/download/v$ElectronVersion/electron-v$ElectronVersion-win32-$Arch.zip" }
    $SourceUrl = if ($env:FRUVVO_SOURCE_URL) { $env:FRUVVO_SOURCE_URL } else { "https://github.com/$Repo/archive/refs/heads/$Ref.zip" }
    Get-File $EngineUrl (Join-Path $Tmp 'engine.zip') -Big
    Get-File $SourceUrl (Join-Path $Tmp 'source.zip')
    Expand-Zip (Join-Path $Tmp 'engine.zip') (Join-Path $Tmp 'engine')
    Expand-Zip (Join-Path $Tmp 'source.zip') (Join-Path $Tmp 'source')
    $Src = Get-ChildItem -LiteralPath (Join-Path $Tmp 'source') -Directory | Select-Object -First 1
    if (-not (Test-Path (Join-Path $Tmp 'engine\electron.exe'))) { Stop-Install 'The app engine download looks broken. Paste the install line again.' }
    if (-not $Src -or -not (Test-Path (Join-Path $Src.FullName 'app\main.js'))) { Stop-Install 'The Fruvvo download looks broken. Paste the install line again.' }
    Write-Ok 'Downloaded'

    # ---------- 4. Install ----------
    Write-Step 4 'Installing Fruvvo'
    Get-Process -Name Fruvvo -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $Exe } | Stop-Process -Force
    Start-Sleep -Seconds 1
    New-Item -ItemType Directory -Force -Path $Root | Out-Null
    if (Test-Path $AppDir) { Remove-Item -LiteralPath $AppDir -Recurse -Force }
    Move-Item -LiteralPath (Join-Path $Tmp 'engine') -Destination $AppDir
    Rename-Item -LiteralPath (Join-Path $AppDir 'electron.exe') -NewName 'Fruvvo.exe'
    Remove-Item -LiteralPath (Join-Path $AppDir 'resources\default_app.asar') -ErrorAction SilentlyContinue
    Copy-Item -LiteralPath (Join-Path $Src.FullName 'app') -Destination (Join-Path $AppDir 'resources\app') -Recurse
    $Icon = Join-Path $Root 'fruvvo.ico'
    Copy-Item -LiteralPath (Join-Path $Src.FullName 'assets\fruvvo.ico') -Destination $Icon -Force

    $shell = New-Object -ComObject WScript.Shell
    $places = @([Environment]::GetFolderPath('Programs'), [Environment]::GetFolderPath('Desktop'))
    foreach ($place in $places) {
      if (-not $place) { continue }
      $lnk = $shell.CreateShortcut((Join-Path $place 'Fruvvo.lnk'))
      $lnk.TargetPath = $Exe
      $lnk.WorkingDirectory = $AppDir
      $lnk.IconLocation = "$Icon,0"
      $lnk.Description = 'Fruvvo: your Claude Code bots'
      $lnk.Save()
    }
    Write-Ok "Installed in $Root, with Start menu and Desktop shortcuts"

    # ---------- 5. Sign in and open ----------
    Write-Step 5 'Signing in and opening Fruvvo'
    Invoke-Program { & $Claude auth status *> $null }
    if ($LASTEXITCODE -eq 0) {
      Write-Ok "You're signed in to Claude"
    } elseif ($env:FRUVVO_SKIP_SIGNIN) {
      Write-Say 'Sign in later from Fruvvo: click Sign in at the top of the panel.'
    } else {
      Write-Say 'Your browser will open so you can sign in to Claude. Approve it, then come back here.'
      Invoke-Program { & $Claude auth login }
      if ($LASTEXITCODE -eq 0) { Write-Ok 'Signed in' } else { Write-Say 'Sign-in did not finish. You can do it later from Fruvvo: click Sign in.' }
    }
    if (-not $env:FRUVVO_NO_OPEN) { Start-Process -FilePath $Exe -WorkingDirectory $AppDir }

    Write-Host ''
    Write-Host '  All done!' -ForegroundColor Green
    Write-Host '  Look for the smiling face by the clock, bottom right of the screen. Click it.'
    Write-Host "  Can't see it? Click the small ^ arrow next to the clock, then drag the face onto the taskbar."
    Write-Host '  Later, open Fruvvo from the Start menu or the Desktop shortcut.'
    Write-Host ''
  } catch {
    if ("$_" -ne 'FRUVVO_STOP') {
      Write-Host ''
      Write-Host '  Fruvvo could not be installed.' -ForegroundColor Red
      Write-Host "  Something went wrong: $_"
      Write-Host '  Take a screenshot of this window and send it to your workshop host.'
      Write-Host ''
    }
  } finally {
    Remove-Item -LiteralPath $Tmp -Recurse -Force -ErrorAction SilentlyContinue
  }
}
