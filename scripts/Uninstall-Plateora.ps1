param([switch]$TestMode,[switch]$Quiet)
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Windows.Forms
. (Join-Path $PSScriptRoot 'SetupPaths.ps1')
try {
    $plateoraActualRoot=Resolve-PlateoraInstallRoot $PSScriptRoot
    if(!(Test-PlateoraInstallManifest $plateoraActualRoot)){throw 'The Plateora installation folder could not be verified. No files were removed.'}
    $plateoraRecord=Get-Content -LiteralPath (Join-Path $plateoraActualRoot 'malar-install.json') -Raw | ConvertFrom-Json
    $plateoraKey='HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\MALAR'
    if($TestMode){
        $plateoraTestPrefix=[IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\')+'\PLATEORA-setup-test-'
        if(!$plateoraRecord.testInstall -or !$plateoraActualRoot.StartsWith($plateoraTestPrefix,[StringComparison]::OrdinalIgnoreCase)){throw 'Uninstall tests require an isolated test installation.'}
    }else{
        $plateoraRegistered=(Get-ItemProperty -LiteralPath $plateoraKey -ErrorAction Stop).InstallLocation
        if(!$plateoraRegistered -or [IO.Path]::GetFullPath($plateoraRegistered).TrimEnd('\') -ine $plateoraActualRoot){throw 'The registered installation location does not match. No files were removed.'}
        if(Get-Process -Name Plateora,MALAR -ErrorAction SilentlyContinue){throw 'Close Plateora before uninstalling, then try again.'}
        $plateoraAnswer=[Windows.Forms.MessageBox]::Show('Uninstall Plateora? Restaurant accounts, bills and database in AppData\Roaming\Plateora will be kept.','Uninstall Plateora','YesNo','Question')
        if($plateoraAnswer -ne 'Yes'){exit 0}
        foreach($plateoraLink in @((Join-Path ([Environment]::GetFolderPath('Desktop')) 'Plateora.lnk'),(Join-Path ([Environment]::GetFolderPath('Programs')) 'Plateora.lnk'))){if(Test-Path -LiteralPath $plateoraLink){$plateoraShortcut=(New-Object -ComObject WScript.Shell).CreateShortcut($plateoraLink);if([IO.Path]::GetFullPath($plateoraShortcut.TargetPath).StartsWith($plateoraActualRoot+'\',[StringComparison]::OrdinalIgnoreCase)){Remove-Item -LiteralPath $plateoraLink -Force}}}
    }
    if(Get-ChildItem -LiteralPath $plateoraActualRoot -Recurse -Force | Where-Object {$_.Attributes -band [IO.FileAttributes]::ReparsePoint} | Select-Object -First 1){throw 'The installation contains a linked folder. No installation files were removed.'}
    # The absolute target has passed manifest, registry/test-root and profile-path checks.
    Remove-Item -LiteralPath $plateoraActualRoot -Recurse -Force
    if(!$TestMode){Remove-Item -LiteralPath $plateoraKey -Force -ErrorAction SilentlyContinue;if(!$Quiet){[Windows.Forms.MessageBox]::Show('Plateora was uninstalled. Your restaurant database was kept.','Plateora') | Out-Null}}
    exit 0
}catch{if(!$Quiet){[Windows.Forms.MessageBox]::Show($_.Exception.Message,'Plateora uninstall','OK','Error') | Out-Null}else{Write-Error $_.Exception.Message};exit 1}
