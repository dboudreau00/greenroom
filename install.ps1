# Installs Greenroom for the current user on Windows. No administrator rights needed.
#
#   irm https://raw.githubusercontent.com/dboudreau00/greenroom/main/install.ps1 | iex
#
# With options, download the script first:
#   .\install.ps1 -Autostart             also start the portal when you sign in
#   .\install.ps1 -Version v0.8.1        a specific release instead of the latest
#   .\install.ps1 -Dir D:\Tools\Greenroom -Workspace D:\Demos
#   .\install.ps1 -NoPath -NoShortcut    only the program file
#   .\install.ps1 -Uninstall             remove the program, PATH entry and shortcuts (the workspace stays)
param(
    [string]$Version = "latest",
    [string]$Dir = (Join-Path $env:LOCALAPPDATA "Programs\Greenroom"),
    [string]$Workspace = (Join-Path $HOME "Greenroom"),
    [switch]$Autostart,
    [switch]$NoPath,
    [switch]$NoShortcut,
    [switch]$Uninstall,
    # Where the shortcuts go. The defaults are the Start menu and the Startup folder.
    [string]$ShortcutDir = [Environment]::GetFolderPath("Programs"),
    [string]$StartupDir = [Environment]::GetFolderPath("Startup")
)
$ErrorActionPreference = "Stop"
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

$repo = "dboudreau00/greenroom"
$exe = Join-Path $Dir "greenroom.exe"
$links = @((Join-Path $ShortcutDir "Greenroom.lnk"), (Join-Path $StartupDir "Greenroom.lnk"))

function Set-UserPath([bool]$add) {
    $parts = @([Environment]::GetEnvironmentVariable("Path", "User") -split ";" | Where-Object { $_ -and ($_.TrimEnd("\") -ne $Dir.TrimEnd("\")) })
    if ($add) { $parts += $Dir }
    [Environment]::SetEnvironmentVariable("Path", ($parts -join ";"), "User")
}

if ($Uninstall) {
    foreach ($l in $links) { if (Test-Path -LiteralPath $l) { Remove-Item -LiteralPath $l } }
    if (Test-Path -LiteralPath $exe) { Remove-Item -LiteralPath $exe }
    if (-not $NoPath) { Set-UserPath $false }
    Write-Host "Greenroom is removed. Your workspace was left alone."
    return
}

if ($env:PROCESSOR_ARCHITECTURE -ne "AMD64" -and $env:PROCESSOR_ARCHITEW6432 -ne "AMD64") {
    throw "Greenroom is published for 64-bit Intel and AMD Windows. On this machine, build it from source: https://github.com/$repo"
}

$api = "https://api.github.com/repos/$repo/releases/latest"
if ($Version -ne "latest") { $api = "https://api.github.com/repos/$repo/releases/tags/$Version" }
Write-Host "Looking up the $Version release"
try {
    $release = Invoke-RestMethod -Uri $api -Headers @{ "User-Agent" = "greenroom-install" }
} catch {
    throw "Could not find the $Version release of Greenroom on GitHub ($($_.Exception.Message)). Releases: https://github.com/$repo/releases"
}
$asset = "greenroom-windows-amd64.exe"
$urls = @{}
foreach ($a in $release.assets) { $urls[$a.name] = $a.browser_download_url }
if (-not $urls[$asset] -or -not $urls["SHA256SUMS"]) { throw "Release $($release.tag_name) has no $asset" }

$tmp = Join-Path ([IO.Path]::GetTempPath()) ("greenroom-install-" + [Guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Path $tmp | Out-Null
try {
    Write-Host "Downloading Greenroom $($release.tag_name)"
    $ProgressPreference = "SilentlyContinue"
    Invoke-WebRequest -Uri $urls[$asset] -OutFile (Join-Path $tmp $asset) -UseBasicParsing
    Invoke-WebRequest -Uri $urls["SHA256SUMS"] -OutFile (Join-Path $tmp "SHA256SUMS") -UseBasicParsing

    $want = $null
    foreach ($line in Get-Content (Join-Path $tmp "SHA256SUMS")) {
        $f = $line -split "\s+"
        if ($f.Count -ge 2 -and $f[1].TrimStart("*") -eq $asset) { $want = $f[0] }
    }
    $got = (Get-FileHash -Algorithm SHA256 -LiteralPath (Join-Path $tmp $asset)).Hash
    if (-not $want -or $got -ne $want.ToUpper()) { throw "The download does not match its checksum. Nothing was installed." }

    New-Item -ItemType Directory -Force -Path $Dir | Out-Null
    try {
        Copy-Item -LiteralPath (Join-Path $tmp $asset) -Destination $exe -Force
    } catch {
        throw "Could not replace $exe. Close the running Greenroom window and run this again."
    }
} finally {
    Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue
}

if (-not $NoPath) { Set-UserPath $true }

if (-not $NoShortcut) {
    New-Item -ItemType Directory -Force -Path $Workspace | Out-Null
    $shell = New-Object -ComObject WScript.Shell
    $targets = @($links[0])
    if ($Autostart) { $targets += $links[1] }
    foreach ($l in $targets) {
        New-Item -ItemType Directory -Force -Path (Split-Path $l) | Out-Null
        $s = $shell.CreateShortcut($l)
        $s.TargetPath = $exe
        $s.Arguments = "-C `"$Workspace`" serve --open"
        $s.WorkingDirectory = $Workspace
        $s.WindowStyle = 7
        $s.Description = "Greenroom portal"
        $s.Save()
    }
}

Write-Host ""
Write-Host "Greenroom $($release.tag_name) is installed in $Dir" -ForegroundColor Green
if (-not $NoShortcut) {
    Write-Host "Start it from the Start menu (Greenroom). The portal opens in your browser and walks you through the setup."
    Write-Host "It runs in a minimized window; closing that window stops it. Workspace: $Workspace"
}
if (-not $NoPath) { Write-Host "New terminals have the greenroom command." }
