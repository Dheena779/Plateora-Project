param([string]$InstallRoot='',[switch]$NoDesktopShortcut,[string]$CancelFile='',[switch]$TestMode)
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=New-Object Text.UTF8Encoding($false)
$OutputEncoding=[Console]::OutputEncoding
Add-Type -AssemblyName System.IO.Compression.FileSystem
. (Join-Path $PSScriptRoot 'SetupPaths.ps1')
$plateoraDefaultRoot=Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'Programs\Plateora'
$plateoraUninstallKey='HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\MALAR'
$plateoraVersionPath=$null; $plateoraCommitted=$false; $plateoraIntegrationStarted=$false; $plateoraSavedFiles=@{}; $plateoraRegistryBefore=$null
$DesktopShortcut=!$NoDesktopShortcut
function Report-PlateoraProgress([int]$Percent,[string]$Message) { Write-Output ('MALAR_PROGRESS|'+$Percent+'|'+$Message) }
function Assert-PlateoraNotCancelled { if($CancelFile -and (Test-Path -LiteralPath $CancelFile)) { throw [OperationCanceledException]::new('Installation cancelled. Your previous installation and restaurant data have been kept.') } }
function Save-PlateoraFile([string]$Path) { if(Test-Path -LiteralPath $Path) {$script:plateoraSavedFiles[$Path]=[IO.File]::ReadAllBytes($Path)} else {$script:plateoraSavedFiles[$Path]=$null} }
try {
    $plateoraRegistered=(Get-ItemProperty -LiteralPath $plateoraUninstallKey -ErrorAction SilentlyContinue).InstallLocation
    if(!$InstallRoot){$InstallRoot=if($plateoraRegistered){$plateoraRegistered}else{$plateoraDefaultRoot}}
    $plateoraInstallRoot=Resolve-PlateoraInstallRoot $InstallRoot
    if($TestMode) {
        $plateoraTestParent=[IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\')+'\PLATEORA-setup-test-'
        if(!$plateoraInstallRoot.StartsWith($plateoraTestParent,[StringComparison]::OrdinalIgnoreCase)){throw 'Installer tests must use an isolated PLATEORA-setup-test-* temporary folder.'}
    } elseif($plateoraRegistered -and $plateoraInstallRoot -ine [IO.Path]::GetFullPath($plateoraRegistered).TrimEnd('\')) {throw 'Plateora is already installed. Update the existing installation location.'}
    if((Test-Path -LiteralPath $plateoraInstallRoot) -and (Get-ChildItem -LiteralPath $plateoraInstallRoot -Force | Select-Object -First 1) -and !(Test-PlateoraInstallManifest $plateoraInstallRoot)){throw 'This folder contains other files. Choose an empty Plateora folder.'}
    if(!$TestMode -and (Get-Process -Name Plateora,MALAR -ErrorAction SilentlyContinue)){throw 'Close Plateora, then choose Retry. No restaurant data has been changed.'}
    Assert-PlateoraNotCancelled
    Report-PlateoraProgress 15 'Checking application package'
    $plateoraBundle=Join-Path $PSScriptRoot 'Plateora.zip'
    $plateoraManifest=Get-Content -LiteralPath (Join-Path $PSScriptRoot 'bundle.json') -Raw | ConvertFrom-Json
    if($plateoraManifest.version -notmatch '^\d+\.\d+\.\d+$'){throw 'The package version is invalid.'}
    $plateoraHashAlgorithm=[Security.Cryptography.SHA256]::Create(); $plateoraStream=[IO.File]::OpenRead($plateoraBundle)
    try {$plateoraActualHash=[BitConverter]::ToString($plateoraHashAlgorithm.ComputeHash($plateoraStream)).Replace('-','')} finally {$plateoraHashAlgorithm.Dispose();$plateoraStream.Dispose()}
    if($plateoraActualHash -ine $plateoraManifest.sha256){throw 'The application package failed its integrity check. Download setup again.'}
    $plateoraVersionName=$plateoraManifest.version+'-'+[Guid]::NewGuid().ToString('N').Substring(0,8)
    $plateoraRootExisted=Test-Path -LiteralPath $plateoraInstallRoot
    $plateoraVersionPath=[IO.Path]::GetFullPath((Join-Path $plateoraInstallRoot ('versions\'+$plateoraVersionName)))
    if(!$plateoraVersionPath.StartsWith($plateoraInstallRoot+'\versions\',[StringComparison]::OrdinalIgnoreCase)){throw 'Invalid installation path.'}
    New-Item -ItemType Directory -Path $plateoraVersionPath -Force | Out-Null
    $plateoraArchive=[IO.Compression.ZipFile]::OpenRead($plateoraBundle)
    try {
        $plateoraTotal=($plateoraArchive.Entries | Measure-Object -Property Length -Sum).Sum; $plateoraCopied=0L; $plateoraLastPercent=-1; $plateoraBuffer=New-Object byte[] 262144
        foreach($plateoraEntry in $plateoraArchive.Entries){
            Assert-PlateoraNotCancelled
            $plateoraTarget=[IO.Path]::GetFullPath((Join-Path $plateoraVersionPath $plateoraEntry.FullName))
            if(!$plateoraTarget.StartsWith($plateoraVersionPath+'\',[StringComparison]::OrdinalIgnoreCase)){throw 'An application archive path is invalid.'}
            if(!$plateoraEntry.Name){New-Item -ItemType Directory -Path $plateoraTarget -Force | Out-Null;continue}
            New-Item -ItemType Directory -Path ([IO.Path]::GetDirectoryName($plateoraTarget)) -Force | Out-Null
            $plateoraInput=$plateoraEntry.Open();$plateoraOutput=[IO.File]::Create($plateoraTarget)
            try {while(($plateoraRead=$plateoraInput.Read($plateoraBuffer,0,$plateoraBuffer.Length)) -gt 0){Assert-PlateoraNotCancelled;$plateoraOutput.Write($plateoraBuffer,0,$plateoraRead);$plateoraCopied+=$plateoraRead;$plateoraPercent=20+[int](60*$plateoraCopied/[Math]::Max(1,$plateoraTotal));if($plateoraPercent -ne $plateoraLastPercent){Report-PlateoraProgress $plateoraPercent 'Copying application files';$plateoraLastPercent=$plateoraPercent}}} finally {$plateoraOutput.Dispose();$plateoraInput.Dispose()}
        }
    } finally {$plateoraArchive.Dispose()}
    $plateoraExecutable=Join-Path $plateoraVersionPath 'Plateora.exe'
    foreach($plateoraRequired in @('Plateora.exe','resources\runtime\node.exe','resources\app\dist\index.html','resources\app\server\app.mjs')){if(!(Test-Path -LiteralPath (Join-Path $plateoraVersionPath $plateoraRequired))){throw ('Missing application file: '+$plateoraRequired)}}
    Assert-PlateoraNotCancelled;Report-PlateoraProgress 84 'Preparing Windows access'
    if(!$TestMode){& icacls.exe $plateoraVersionPath /grant '*S-1-15-2-1:(OI)(CI)(RX)' /T /Q | Out-Null;if($LASTEXITCODE -ne 0){throw 'Windows could not prepare application access. Check the folder permissions and try again.'}}
    Assert-PlateoraNotCancelled
    # Cancellation stops here. Publish shortcuts and metadata only after the new version is complete.
    Report-PlateoraProgress 90 'Creating shortcuts and finishing installation'
    foreach($plateoraName in @('malar-install.json','Uninstall-Plateora.ps1','SetupPaths.ps1')){Save-PlateoraFile (Join-Path $plateoraInstallRoot $plateoraName)}
    if(!$TestMode){
        $plateoraDesktopLink=Join-Path ([Environment]::GetFolderPath('Desktop')) 'Plateora.lnk';$plateoraStartLink=Join-Path ([Environment]::GetFolderPath('Programs')) 'Plateora.lnk'
        foreach($plateoraLink in @($plateoraDesktopLink,$plateoraStartLink)){Save-PlateoraFile $plateoraLink}
        if(Test-Path -LiteralPath $plateoraUninstallKey){$plateoraRegistryBefore=Get-ItemProperty -LiteralPath $plateoraUninstallKey}
    }
    $plateoraIntegrationStarted=$true
    foreach($plateoraName in @('Uninstall-Plateora.ps1','SetupPaths.ps1')){Copy-Item -LiteralPath (Join-Path $PSScriptRoot $plateoraName) -Destination (Join-Path $plateoraInstallRoot $plateoraName) -Force}
    @{product='Plateora';version=$plateoraManifest.version;installRoot=$plateoraInstallRoot;application=$plateoraExecutable;desktopShortcut=$DesktopShortcut;testInstall=[bool]$TestMode;installedAt=[DateTime]::UtcNow.ToString('o')} | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $plateoraInstallRoot 'malar-install.json') -Encoding UTF8
    if(!$TestMode){
        $plateoraShell=New-Object -ComObject WScript.Shell
        foreach($folder in @([Environment]::GetFolderPath('Desktop'),[Environment]::GetFolderPath('Programs'))){
            $legacyLink=Join-Path $folder 'MALAR.lnk'
            if(Test-Path -LiteralPath $legacyLink){
                $legacyTarget=$plateoraShell.CreateShortcut($legacyLink).TargetPath
                if($legacyTarget -and [IO.Path]::GetFullPath($legacyTarget).StartsWith($plateoraInstallRoot+'\',[StringComparison]::OrdinalIgnoreCase)){
                    Save-PlateoraFile $legacyLink
                    Remove-Item -LiteralPath $legacyLink -Force
                }
            }
        }
        $plateoraLinks=@($plateoraStartLink);if($DesktopShortcut){$plateoraLinks+=$plateoraDesktopLink}elseif(Test-Path -LiteralPath $plateoraDesktopLink){$plateoraOldLink=$plateoraShell.CreateShortcut($plateoraDesktopLink);if([IO.Path]::GetFullPath($plateoraOldLink.TargetPath).StartsWith($plateoraInstallRoot+'\',[StringComparison]::OrdinalIgnoreCase)){Remove-Item -LiteralPath $plateoraDesktopLink -Force}}
        foreach($plateoraLink in $plateoraLinks){$plateoraShortcut=$plateoraShell.CreateShortcut($plateoraLink);$plateoraShortcut.TargetPath=$plateoraExecutable;$plateoraShortcut.WorkingDirectory=$plateoraVersionPath;$plateoraShortcut.IconLocation=Join-Path $plateoraVersionPath 'plateora.ico';$plateoraShortcut.Description='Plateora restaurant operations';$plateoraShortcut.Save()}
        New-Item -Path $plateoraUninstallKey -Force | Out-Null
        $plateoraProperties=@{DisplayName='Plateora';DisplayVersion=$plateoraManifest.version;Publisher='Plateora';InstallLocation=$plateoraInstallRoot;DisplayIcon=(Join-Path $plateoraVersionPath 'plateora.ico');UninstallString=('powershell.exe -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "'+(Join-Path $plateoraInstallRoot 'Uninstall-Plateora.ps1')+'"')}
        foreach($plateoraProperty in $plateoraProperties.GetEnumerator()){New-ItemProperty -LiteralPath $plateoraUninstallKey -Name $plateoraProperty.Key -Value $plateoraProperty.Value -PropertyType String -Force | Out-Null}
        foreach($plateoraProperty in @('NoModify','NoRepair')){New-ItemProperty -LiteralPath $plateoraUninstallKey -Name $plateoraProperty -Value 1 -PropertyType DWord -Force | Out-Null}
    }
    $plateoraCommitted=$true;Report-PlateoraProgress 100 'Plateora is installed';Write-Output ('MALAR_INSTALLED|'+$plateoraExecutable);exit 0
} catch {
    $plateoraFailure=$_
    if($plateoraIntegrationStarted -and !$plateoraCommitted){
        foreach($plateoraFile in $plateoraSavedFiles.GetEnumerator()){try{if($null -eq $plateoraFile.Value){Remove-Item -LiteralPath $plateoraFile.Key -Force -ErrorAction SilentlyContinue}else{[IO.File]::WriteAllBytes($plateoraFile.Key,$plateoraFile.Value)}}catch{}}
        if(!$TestMode){try{Remove-Item -LiteralPath $plateoraUninstallKey -Recurse -Force -ErrorAction SilentlyContinue;if($plateoraRegistryBefore){New-Item -Path $plateoraUninstallKey -Force | Out-Null;foreach($plateoraProperty in $plateoraRegistryBefore.PSObject.Properties){if($plateoraProperty.Name -notmatch '^PS'){New-ItemProperty -LiteralPath $plateoraUninstallKey -Name $plateoraProperty.Name -Value $plateoraProperty.Value -Force | Out-Null}}}}catch{}}
    }
    if($plateoraVersionPath -and !$plateoraCommitted){$plateoraCleanup=[IO.Path]::GetFullPath($plateoraVersionPath);if($plateoraCleanup.StartsWith($plateoraInstallRoot+'\versions\',[StringComparison]::OrdinalIgnoreCase)){Remove-Item -LiteralPath $plateoraCleanup -Recurse -Force -ErrorAction SilentlyContinue;$plateoraVersions=Join-Path $plateoraInstallRoot 'versions';if((Test-Path -LiteralPath $plateoraVersions) -and [IO.Directory]::GetFileSystemEntries($plateoraVersions).Length -eq 0){Remove-Item -LiteralPath $plateoraVersions -Force};if(!$plateoraRootExisted -and (Test-Path -LiteralPath $plateoraInstallRoot) -and [IO.Directory]::GetFileSystemEntries($plateoraInstallRoot).Length -eq 0){Remove-Item -LiteralPath $plateoraInstallRoot -Force}}}
    Write-Output ('MALAR_ERROR|'+$plateoraFailure.Exception.Message.Replace("`r",' ').Replace("`n",' '))
    if($plateoraFailure.Exception -is [OperationCanceledException]){exit 1602};exit 1
}
