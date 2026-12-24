param(
    [Parameter(Mandatory = $true)][string]$InputPath,
    [ValidateSet(1, 2)][int]$Scale = 1,
    [ValidateRange(0, 10000)][int]$CropX = 0,
    [ValidateRange(0, 10000)][int]$CropY = 0,
    [ValidateRange(0, 10000)][int]$CropWidth = 0,
    [ValidateRange(0, 10000)][int]$CropHeight = 0
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$stream = $null
$writer = $null
$bitmap = $null
$ocrDeadline = [DateTime]::UtcNow.AddSeconds(40)

try {
    if ([string]::IsNullOrWhiteSpace($InputPath) -or $InputPath.Length -gt 4000) {
        throw 'Provide a valid local receipt image path.'
    }
    $sourcePath = [System.IO.Path]::GetFullPath($InputPath)
    $extension = [System.IO.Path]::GetExtension($sourcePath).ToLowerInvariant()
    if ($extension -notin @('.jpg', '.jpeg', '.png', '.webp')) {
        throw 'Receipt OCR supports JPG, PNG and WEBP images.'
    }
    $sourceFile = [System.IO.FileInfo]::new($sourcePath)
    if (-not $sourceFile.Exists -or $sourceFile.Length -lt 1 -or $sourceFile.Length -gt 20971520) {
        throw 'Receipt image must exist and contain between 1 byte and 20 MB.'
    }

    Add-Type -AssemblyName System.Runtime.WindowsRuntime
    [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType=WindowsRuntime] | Out-Null
    [Windows.Globalization.Language, Windows.Globalization, ContentType=WindowsRuntime] | Out-Null
    [Windows.Graphics.Imaging.BitmapDecoder, Windows.Foundation, ContentType=WindowsRuntime] | Out-Null
    [Windows.Graphics.Imaging.SoftwareBitmap, Windows.Foundation, ContentType=WindowsRuntime] | Out-Null
    [Windows.Graphics.Imaging.BitmapPixelFormat, Windows.Foundation, ContentType=WindowsRuntime] | Out-Null
    [Windows.Graphics.Imaging.BitmapAlphaMode, Windows.Foundation, ContentType=WindowsRuntime] | Out-Null
    [Windows.Graphics.Imaging.BitmapTransform, Windows.Foundation, ContentType=WindowsRuntime] | Out-Null
    [Windows.Graphics.Imaging.BitmapBounds, Windows.Foundation, ContentType=WindowsRuntime] | Out-Null
    [Windows.Graphics.Imaging.ExifOrientationMode, Windows.Foundation, ContentType=WindowsRuntime] | Out-Null
    [Windows.Graphics.Imaging.ColorManagementMode, Windows.Foundation, ContentType=WindowsRuntime] | Out-Null
    [Windows.Storage.Streams.InMemoryRandomAccessStream, Windows.Storage.Streams, ContentType=WindowsRuntime] | Out-Null
    [Windows.Storage.Streams.DataWriter, Windows.Storage.Streams, ContentType=WindowsRuntime] | Out-Null

    $taskAdapter = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
        $_.Name -eq 'AsTask' -and $_.IsGenericMethodDefinition -and
        $_.GetParameters().Count -eq 1 -and
        $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
    } | Select-Object -First 1
    if (-not $taskAdapter) { throw 'The Windows OCR runtime is unavailable.' }

    function Await-ReceiptOperation($Operation, [Type]$ResultType) {
        $remaining = [int][Math]::Floor(($ocrDeadline - [DateTime]::UtcNow).TotalMilliseconds)
        if ($remaining -lt 1) { throw 'Receipt recognition exceeded its time limit.' }
        $task = $taskAdapter.MakeGenericMethod($ResultType).Invoke($null, @($Operation))
        try {
            if (-not $task.Wait([Math]::Min($remaining, 30000))) {
                throw 'Receipt recognition exceeded its time limit.'
            }
        } catch {
            if ($task.Exception) { throw $task.Exception.Flatten().InnerExceptions[0] }
            throw
        }
        return $task.GetAwaiter().GetResult()
    }

    $languages = @([Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages)
    $english = $languages | Where-Object { $_.LanguageTag -eq 'en-US' } | Select-Object -First 1
    if (-not $english) {
        $english = $languages | Where-Object { $_.LanguageTag -match '^en(-|$)' } | Select-Object -First 1
    }
    if (-not $english) {
        throw 'An English Windows OCR language pack is required. Install English language OCR support in Windows Settings and try again.'
    }
    $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage([Windows.Globalization.Language]::new($english.LanguageTag))
    if (-not $engine) { throw 'The installed English Windows OCR engine could not be started.' }

    # Read bytes directly. WinRT StorageFile access can require a broker that is
    # unavailable to a desktop service or restricted process. No remote service
    # or user file-picker prompt is used.
    $stream = [Windows.Storage.Streams.InMemoryRandomAccessStream]::new()
    $writer = [Windows.Storage.Streams.DataWriter]::new($stream)
    $writer.WriteBytes([System.IO.File]::ReadAllBytes($sourcePath))
    $stored = Await-ReceiptOperation ($writer.StoreAsync()) ([UInt32])
    $writer.DetachStream() | Out-Null
    $writer.Dispose()
    $writer = $null
    $stream.Seek(0)

    $decoder = Await-ReceiptOperation ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
    $width = [long]$decoder.PixelWidth
    $height = [long]$decoder.PixelHeight
    $maximumDimension = [Math]::Min(10000, [long][Windows.Media.Ocr.OcrEngine]::MaxImageDimension)
    if ($width -lt 1 -or $height -lt 1 -or $width -gt $maximumDimension -or $height -gt $maximumDimension -or $width * $height -gt 20000000) {
        throw 'Receipt image exceeds the supported limit of 10,000 pixels per side or 20 megapixels. Use a smaller image.'
    }
    if ($width * $Scale -gt $maximumDimension -or $height * $Scale -gt $maximumDimension -or $width * $height * $Scale * $Scale -gt 20000000) {
        throw 'Requested OCR scale exceeds the supported pixel limit.'
    }
    # Validate dimensions before decoding the full pixel buffer.
    $transform = [Windows.Graphics.Imaging.BitmapTransform]::new()
    $transform.ScaledWidth = [uint32]($width * $Scale)
    $transform.ScaledHeight = [uint32]($height * $Scale)
    $cropping = $CropWidth -gt 0 -or $CropHeight -gt 0 -or $CropX -gt 0 -or $CropY -gt 0
    if ($cropping) {
        if ($CropWidth -lt 1 -or $CropHeight -lt 1 -or $CropX + $CropWidth -gt $width -or $CropY + $CropHeight -gt $height) {
            throw 'Requested OCR region lies outside the image.'
        }
        $bounds = [Windows.Graphics.Imaging.BitmapBounds]::new()
        $bounds.X = [uint32]($CropX * $Scale)
        $bounds.Y = [uint32]($CropY * $Scale)
        $bounds.Width = [uint32]($CropWidth * $Scale)
        $bounds.Height = [uint32]($CropHeight * $Scale)
        $transform.Bounds = $bounds
    }
    $bitmap = Await-ReceiptOperation ($decoder.GetSoftwareBitmapAsync([Windows.Graphics.Imaging.BitmapPixelFormat]::Bgra8, [Windows.Graphics.Imaging.BitmapAlphaMode]::Ignore, $transform, [Windows.Graphics.Imaging.ExifOrientationMode]::RespectExifOrientation, [Windows.Graphics.Imaging.ColorManagementMode]::DoNotColorManage)) ([Windows.Graphics.Imaging.SoftwareBitmap])
    $result = Await-ReceiptOperation ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
    $lines = @($result.Lines | ForEach-Object {
        $line = $_
        [pscustomobject]@{
            text = $line.Text
            words = @($line.Words | ForEach-Object {
                [pscustomobject]@{
                    text = $_.Text
                    x = [double]$_.BoundingRect.X / $Scale + $CropX
                    y = [double]$_.BoundingRect.Y / $Scale + $CropY
                    width = [double]$_.BoundingRect.Width / $Scale
                    height = [double]$_.BoundingRect.Height / $Scale
                }
            })
        }
    })
    [pscustomobject]@{
        text = $result.Text
        lines = $lines
        language = $engine.RecognizerLanguage.LanguageTag
        width = $(if ($cropping) { $width } else { [long]($bitmap.PixelWidth / $Scale) })
        height = $(if ($cropping) { $height } else { [long]($bitmap.PixelHeight / $Scale) })
    } | ConvertTo-Json -Depth 10 -Compress
} catch {
    [Console]::Error.WriteLine('Receipt OCR failed: ' + $_.Exception.GetBaseException().Message)
    exit 1
} finally {
    if ($writer) { try { $writer.Dispose() } catch {} }
    if ($bitmap) { try { $bitmap.Dispose() } catch {} }
    if ($stream) { try { $stream.Dispose() } catch {} }
}
