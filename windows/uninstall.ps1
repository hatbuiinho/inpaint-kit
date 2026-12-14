$ErrorActionPreference = 'Continue'
# Removes the TTPQ AI Studio plugin, Connector, private Node runtime and shortcuts.
# Keeps the ChatGPT sign-in (~/.codex) and, unless asked, the connection folder.
$install = Join-Path $env:LOCALAPPDATA 'TTPQ AI Studio'
$connection = Join-Path $env:USERPROFILE 'TTPQ AI Studio Connection'
$answer = Read-Host 'Remove the TTPQ AI Studio plugin, Connector and its private Node.js? [y/N]'
if ($answer -notmatch '^(y|yes)$') { Write-Host 'Cancelled.'; exit 0 }

$node = Join-Path $install 'runtime\node.exe'
$launcher = Join-Path $install 'connector-launch.mjs'
if ((Test-Path -LiteralPath $node) -and (Test-Path -LiteralPath $launcher)) { & $node $launcher --stop | Out-Null }
foreach ($folder in @([Environment]::GetFolderPath('Startup'), [Environment]::GetFolderPath('DesktopDirectory'))) {
    Remove-Item -LiteralPath (Join-Path $folder 'TTPQ Connector.lnk') -ErrorAction SilentlyContinue
}
$adobePath = 'Adobe\Adobe Desktop Common\RemoteComponents\UPI\UnifiedPluginInstallerAgent\UnifiedPluginInstallerAgent.exe'
$upia = @($env:CommonProgramW6432, $env:CommonProgramFiles, ${env:CommonProgramFiles(x86)}) |
    Where-Object { $_ } | ForEach-Object { Join-Path $_ $adobePath } |
    Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
if ($upia) {
    $result = Start-Process -FilePath $upia -ArgumentList '/remove "TTPQ AI Studio"' -PassThru -Wait
    if ($result.ExitCode -eq 0) { Write-Host 'Removed the plugin from Photoshop.' }
    else { Write-Host 'Could not remove the plugin automatically. Use Creative Cloud > Plugins > Manage plugins.' }
}
$common = if ($env:CommonProgramW6432) { $env:CommonProgramW6432 } else { $env:CommonProgramFiles }
$pluginRoot = Join-Path $common 'Adobe\UXP\Plugins\External'
$pluginScript = Join-Path $install 'install-plugin.ps1'
if ((Get-ChildItem -LiteralPath $pluginRoot -Directory -Filter 'com.inpaintkit.chatgpt_*' -ErrorAction SilentlyContinue) -and (Test-Path -LiteralPath $pluginScript)) {
    while (Get-Process -Name Photoshop -ErrorAction SilentlyContinue) {
        Read-Host 'Quit Photoshop completely, then press Enter' | Out-Null
    }
    Write-Host 'Windows will ask for Administrator permission to remove the panel from Photoshop.'
    try {
        Start-Process -FilePath 'powershell.exe' -Verb RunAs -Wait -WindowStyle Hidden -ArgumentList ('-NoProfile -ExecutionPolicy Bypass -File "' + $pluginScript + '" -Remove')
        Write-Host 'Removed the panel from Photoshop.'
    } catch {
        Write-Host "Could not remove the panel. Delete the com.inpaintkit.chatgpt_* folders in $pluginRoot as Administrator."
    }
}
Remove-Item -LiteralPath $install -Recurse -Force -ErrorAction SilentlyContinue
Write-Host 'Removed Connector and its private Node.js.'
$answer = Read-Host "Also delete the connection folder ($connection)? [y/N]"
if ($answer -match '^(y|yes)$') { Remove-Item -LiteralPath $connection -Recurse -Force -ErrorAction SilentlyContinue }
Write-Host 'Done. The ChatGPT sign-in used by Codex (~/.codex) was kept.'
