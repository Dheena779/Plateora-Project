function Resolve-PlateoraInstallRoot([string]$Path) {
    if ([string]::IsNullOrWhiteSpace($Path) -or -not [IO.Path]::IsPathRooted($Path) -or $Path -notmatch '^[A-Za-z]:[\\/]') { throw 'Choose a folder on a local Windows drive.' }
    $root = [IO.Path]::GetFullPath($Path).TrimEnd('\')
    if ([IO.Path]::GetFileName($root) -notin @('Plateora','MALAR')) { throw 'The installation folder must be named Plateora. Use Browse to choose its parent folder.' }
    $protected = @([Environment]::GetFolderPath('Windows'),[Environment]::GetFolderPath('ProgramFiles'),[Environment]::GetFolderPath('ProgramFilesX86'),(Join-Path ([Environment]::GetFolderPath('ApplicationData')) 'MALAR'),(Join-Path ([Environment]::GetFolderPath('ApplicationData')) 'Plateora'))
    foreach ($folder in $protected) { if ($folder -and ($root -ieq $folder -or $root.StartsWith($folder.TrimEnd('\')+'\',[StringComparison]::OrdinalIgnoreCase))) { throw 'Choose a folder outside Windows, Program Files and the Plateora restaurant-data folder. Setup installs for your Windows account.' } }
    $ancestor=$root
    while ($ancestor) {
        if ((Test-Path -LiteralPath $ancestor) -and ((Get-Item -LiteralPath $ancestor -Force).Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'Choose a folder without symbolic links or directory junctions.' }
        $ancestor=[IO.Path]::GetDirectoryName($ancestor)
    }
    return $root
}
function Test-PlateoraInstallManifest([string]$Root) {
    try {
        $record=Get-Content -LiteralPath (Join-Path $Root 'malar-install.json') -Raw | ConvertFrom-Json
        $executable=[IO.Path]::GetFullPath([string]$record.application)
        return ($record.version -and $executable.StartsWith($Root+'\versions\',[StringComparison]::OrdinalIgnoreCase) -and [IO.Path]::GetFileName($executable) -in @('Plateora.exe','MALAR.exe'))
    } catch { return $false }
}
