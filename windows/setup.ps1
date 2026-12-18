$ErrorActionPreference = 'Stop'

try {
    $adobePath = 'Adobe\Adobe Desktop Common\RemoteComponents\UPI\UnifiedPluginInstallerAgent\UnifiedPluginInstallerAgent.exe'
    $upia = @($env:CommonProgramW6432, $env:CommonProgramFiles, ${env:CommonProgramFiles(x86)}) |
        Where-Object { $_ } | ForEach-Object { Join-Path $_ $adobePath } |
        Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
    $package = Join-Path $PSScriptRoot 'TTPQ AI Studio.ccx'
    $payload = Join-Path $PSScriptRoot 'payload'
    if (!(Test-Path -LiteralPath $package) -or !(Test-Path -LiteralPath $payload)) {
        throw 'Extract the entire installer ZIP before opening Setup.'
    }

    $install = Join-Path $env:LOCALAPPDATA 'TTPQ AI Studio'
    $runtime = Join-Path $install 'runtime'
    $node = Join-Path $runtime 'node.exe'
    $npm = Join-Path $runtime 'node_modules\npm\bin\npm-cli.js'
    New-Item -ItemType Directory -Path $install -Force | Out-Null

    if (!(Test-Path -LiteralPath $node) -or !(Test-Path -LiteralPath $npm)) {
        $architecture = if ($env:PROCESSOR_ARCHITEW6432) { $env:PROCESSOR_ARCHITEW6432 } else { $env:PROCESSOR_ARCHITECTURE }
        $nodeArch = switch ($architecture) { 'AMD64' { 'x64' } 'ARM64' { 'arm64' } default { throw 'Windows x64 or ARM64 is required.' } }
        $temp = Join-Path $env:TEMP ('TTPQ-setup-' + [guid]::NewGuid().ToString('N'))
        New-Item -ItemType Directory -Path $temp | Out-Null
        try {
            Write-Host 'Downloading Node.js and npm...'
            $distribution = 'https://nodejs.org/dist/latest-v22.x'
            $manifest = Invoke-WebRequest -UseBasicParsing -Uri "$distribution/SHASUMS256.txt"
            $archivePattern = '(?m)^([0-9a-fA-F]{64})\s+(node-v22\.\d+\.\d+-win-' + $nodeArch + '\.zip)\s*$'
            $archive = [regex]::Match($manifest.Content, $archivePattern)
            if (!$archive.Success) { throw 'Could not resolve the Node.js ZIP for this Windows architecture.' }
            $archiveName = $archive.Groups[2].Value
            $zip = Join-Path $temp $archiveName
            Invoke-WebRequest -UseBasicParsing -Uri "$distribution/$archiveName" -OutFile $zip
            if ((Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash -ne $archive.Groups[1].Value) {
                throw 'Node.js download failed its SHA-256 check.'
            }
            Expand-Archive -LiteralPath $zip -DestinationPath $temp
            $nodeFolder = Join-Path $temp ([IO.Path]::GetFileNameWithoutExtension($archiveName))
            New-Item -ItemType Directory -Path $runtime -Force | Out-Null
            Get-ChildItem -LiteralPath $nodeFolder | Copy-Item -Destination $runtime -Recurse -Force
        } finally {
            Remove-Item -LiteralPath $temp -Recurse -Force
        }
    }

    $env:Path = "$runtime;$env:Path"
    $launcher = Join-Path $install 'connector-launch.mjs'
    if (Test-Path -LiteralPath $launcher) {
        Write-Host 'Stopping the running Connector...'
        & $node $launcher --stop | Out-Null
    }
    Get-ChildItem -LiteralPath $payload -File | Copy-Item -Destination $install -Force
    Copy-Item -LiteralPath $package -Destination (Join-Path $install 'plugin.ccx') -Force
    $installJson = @{ platform = 'win32'; installedAt = (Get-Date).ToUniversalTime().ToString('o') } | ConvertTo-Json
    [IO.File]::WriteAllText((Join-Path $install 'install.json'), $installJson)
    # The Codex version lives in codex.json in the connection folder, so updates made from
    # the panel survive a reinstall.
    $codexVersion = (& $node $launcher --codex-version | Select-Object -Last 1).Trim()
    if ($LASTEXITCODE -ne 0 -or $codexVersion -notmatch '^\d+\.\d+\.\d+') { throw 'Could not read the Codex version.' }
    Write-Host "Preparing Codex $codexVersion..."
    & $node $npm exec --yes "--package=@openai/codex@$codexVersion" -- node (Join-Path $install 'probe.mjs') status
    if ($LASTEXITCODE -ne 0) { throw 'Codex setup failed.' }

    # The panel is unpacked straight into Photoshop's plugin folder rather than installed
    # through Creative Cloud, which refuses with "Compatible app required" on some machines.
    Write-Host 'Installing the Photoshop panel...'
    while (Get-Process -Name Photoshop -ErrorAction SilentlyContinue) {
        Read-Host 'Quit Photoshop completely, then press Enter' | Out-Null
    }
    $listed = if ($upia) { try { & $upia /list all 2>&1 | Out-String } catch { '' } } else { '' }
    if ($listed -match 'TTPQ AI Studio') {
        Write-Host 'Removing the copy installed through Creative Cloud...'
        # Removing it can empty the store that holds the panel's settings: copy it, put it back if gone.
        $stores = @(Get-ChildItem -Path (Join-Path $env:APPDATA 'Adobe\UXP\PluginsStorage\PHSP\*\External\com.inpaintkit.chatgpt') -Directory -ErrorAction SilentlyContinue |
            ForEach-Object { @{ Folder = $_.FullName; Copy = (Join-Path $env:TEMP ('TTPQ-settings-' + [guid]::NewGuid().ToString('N'))) } })
        foreach ($store in $stores) { Copy-Item -LiteralPath $store.Folder -Destination $store.Copy -Recurse -Force -ErrorAction SilentlyContinue }
        Start-Process -FilePath $upia -ArgumentList '/remove "TTPQ AI Studio"' -Wait -WindowStyle Hidden
        foreach ($store in $stores) {
            if (!(Test-Path -LiteralPath $store.Copy)) { continue }
            $left = @(Get-ChildItem -LiteralPath (Join-Path $store.Folder 'LocalStorage') -File -ErrorAction SilentlyContinue | Where-Object { $_.Extension -in '.ldb', '.log' })
            if (!$left.Count) {
                Remove-Item -LiteralPath $store.Folder -Recurse -Force -ErrorAction SilentlyContinue
                New-Item -ItemType Directory -Path (Split-Path -Parent $store.Folder) -Force -ErrorAction SilentlyContinue | Out-Null
                Copy-Item -LiteralPath $store.Copy -Destination $store.Folder -Recurse -Force -ErrorAction SilentlyContinue
            }
            Remove-Item -LiteralPath $store.Copy -Recurse -Force -ErrorAction SilentlyContinue
        }
    }
    $resultFile = Join-Path $env:TEMP ('TTPQ-plugin-' + [guid]::NewGuid().ToString('N') + '.json')
    $pluginArgs = '-NoProfile -ExecutionPolicy Bypass -File "' + (Join-Path $install 'install-plugin.ps1') +
        '" -Package "' + (Join-Path $install 'plugin.ccx') + '" -UserAppData "' + $env:APPDATA + '" -Result "' + $resultFile + '"'
    Write-Host 'Windows will ask for Administrator permission to add the panel to Photoshop.'
    try {
        Start-Process -FilePath 'powershell.exe' -Verb RunAs -Wait -WindowStyle Hidden -ArgumentList $pluginArgs
    } catch {
        throw 'The panel was not installed: Administrator permission was declined. Run Setup again and choose Yes.'
    }
    $pluginResult = if (Test-Path -LiteralPath $resultFile) { Get-Content -LiteralPath $resultFile -Raw | ConvertFrom-Json } else { $null }
    Remove-Item -LiteralPath $resultFile -ErrorAction SilentlyContinue
    if (!$pluginResult) { throw 'The panel installer did not report a result.' }
    if (!$pluginResult.ok) { throw ('The panel was not installed: ' + $pluginResult.error) }
    Write-Host ('Panel ' + $pluginResult.version + ' installed in ' + $pluginResult.path)

    & $node $launcher --stop
    if ($LASTEXITCODE -ne 0) { throw 'Could not stop the previous Connector session.' }
    & $node $launcher
    if ($LASTEXITCODE -ne 0) { throw 'Could not start Connector. See connector.log in the connection folder.' }

    $shell = New-Object -ComObject WScript.Shell
    $vbs = Join-Path $install 'TTPQ Connector Windows.vbs'
    function New-ConnectorShortcut($folder, $arguments) {
        $shortcut = $shell.CreateShortcut((Join-Path $folder 'TTPQ Connector.lnk'))
        $shortcut.TargetPath = Join-Path $env:SystemRoot 'System32\wscript.exe'
        $shortcut.Arguments = ('"' + $vbs + '" ' + $arguments).Trim()
        $shortcut.WorkingDirectory = $install
        $shortcut.Save()
    }
    New-ConnectorShortcut ([Environment]::GetFolderPath('DesktopDirectory')) ''
    $startup = [Environment]::GetFolderPath('Startup')
    $answer = Read-Host 'Start Connector automatically when you sign in to Windows? [Y/n]'
    if ($answer -match '^(n|no)$') {
        Remove-Item -LiteralPath (Join-Path $startup 'TTPQ Connector.lnk') -ErrorAction SilentlyContinue
        Write-Host 'Autostart is off. Use the TTPQ Connector shortcut or Open Connector in the panel.'
    } else {
        New-ConnectorShortcut $startup '/quiet'
        Write-Host 'Connector will start automatically when you sign in.'
    }
    Write-Host 'Setup finished. In Photoshop, open Plugins > TTPQ AI Studio.'
    Write-Host 'The panel finds the Connector by itself. Sign in to ChatGPT from Settings in the panel.'
} catch {
    Write-Host $_.Exception.Message -ForegroundColor Red
    exit 1
}
