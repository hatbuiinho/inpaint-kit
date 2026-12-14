# Installs (or with -Remove, removes) the TTPQ AI Studio plugin by unpacking the .ccx into
# Photoshop's all-users UXP plugin folder. This works when Creative Cloud does not recognise
# Photoshop ("Compatible app required") and needs Administrator rights; Photoshop must be closed.
param(
    [string]$Package,
    [switch]$Remove,
    [string]$UserAppData = $env:APPDATA,
    [string]$Result
)
$ErrorActionPreference = 'Stop'
$pluginId = 'com.inpaintkit.chatgpt'

function Write-Result($data) {
    if ($Result) { [IO.File]::WriteAllText($Result, ($data | ConvertTo-Json -Compress), (New-Object Text.UTF8Encoding $false)) }
}

function Remove-PluginFolders($root, $keep) {
    if (!$root -or !(Test-Path -LiteralPath $root -PathType Container)) { return }
    Get-ChildItem -LiteralPath $root -Directory -ErrorAction SilentlyContinue |
        Where-Object { $_.Name -like "$($pluginId)_*" -and $_.Name -ne $keep } |
        ForEach-Object { Remove-Item -LiteralPath $_.FullName -Recurse -Force }
}

try {
    $principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
    if (!$principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
        throw 'Administrator rights are required to install the plugin for Photoshop.'
    }
    if (Get-Process -Name Photoshop -ErrorAction SilentlyContinue) {
        throw 'Quit Photoshop before installing the plugin.'
    }
    $common = if ($env:CommonProgramW6432) { $env:CommonProgramW6432 } else { $env:CommonProgramFiles }
    $root = Join-Path $common 'Adobe\UXP\Plugins\External'
    $userRoot = if ($UserAppData) { Join-Path $UserAppData 'Adobe\UXP\Plugins\External' } else { $null }

    if ($Remove) {
        Remove-PluginFolders $root ''
        Write-Result @{ ok = $true }
        exit 0
    }

    if (!$Package -or !(Test-Path -LiteralPath $Package)) { throw 'Plugin package not found.' }
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $staging = Join-Path ([IO.Path]::GetTempPath()) ('TTPQ-plugin-' + [guid]::NewGuid().ToString('N'))
    try {
        [IO.Compression.ZipFile]::ExtractToDirectory($Package, $staging)
        $manifestPath = Join-Path $staging 'manifest.json'
        if (!(Test-Path -LiteralPath $manifestPath)) { throw 'The plugin package has no manifest.json.' }
        $manifest = Get-Content -LiteralPath $manifestPath -Raw -Encoding UTF8 | ConvertFrom-Json
        if ([string]$manifest.id -ne $pluginId -or ![string]$manifest.version) { throw 'This is not a TTPQ AI Studio plugin package.' }
        $version = [string]$manifest.version
        $name = $pluginId + '_' + $version
        $destination = Join-Path $root $name
        $installing = Join-Path $root ('.' + $name + '.installing')
        New-Item -ItemType Directory -Path $root -Force | Out-Null
        if (Test-Path -LiteralPath $installing) { Remove-Item -LiteralPath $installing -Recurse -Force }
        New-Item -ItemType Directory -Path $installing | Out-Null
        Copy-Item -Path (Join-Path $staging '*') -Destination $installing -Recurse -Force
        if (Test-Path -LiteralPath $destination) { Remove-Item -LiteralPath $destination -Recurse -Force }
        Move-Item -LiteralPath $installing -Destination $destination
    } finally {
        foreach ($leftover in @($staging, $installing)) {
            if ($leftover -and (Test-Path -LiteralPath $leftover)) { Remove-Item -LiteralPath $leftover -Recurse -Force -ErrorAction SilentlyContinue }
        }
    }
    $installed = Get-Content -LiteralPath (Join-Path $destination 'manifest.json') -Raw -Encoding UTF8 | ConvertFrom-Json
    if ([string]$installed.version -ne $version) { throw 'The installed plugin does not match the package.' }
    # One copy only: older versions here, and unregistered copies in the user's own folder.
    Remove-PluginFolders $root $name
    Remove-PluginFolders $userRoot ''
    Write-Result @{ ok = $true; version = $version; path = $destination }
    exit 0
} catch {
    Write-Result @{ ok = $false; error = $_.Exception.Message }
    Write-Host $_.Exception.Message -ForegroundColor Red
    exit 1
}
