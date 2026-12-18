# Convert a docx to PDF with the locally installed Word (silent).
# Keep this file ASCII-only: Windows PowerShell 5.1 reads UTF-8-without-BOM
# .ps1 as ANSI, so any non-ASCII literal corrupts parsing.
# Args are passed as separate argv items (no shell interpolation / injection).
param(
  [Parameter(Mandatory = $true)][string]$DocxPath,
  [Parameter(Mandatory = $true)][string]$PdfPath
)

$ErrorActionPreference = 'Stop'
$word = $null
$doc = $null
try {
  $word = New-Object -ComObject Word.Application
  $word.Visible = $false
  $word.DisplayAlerts = 0
  # Documents.Open(FileName, ConfirmConversions, ReadOnly, AddToRecentFiles,
  #   PasswordDocument, PasswordTemplate, Revert, WritePasswordDocument,
  #   WritePasswordTemplate, Format, Encoding, Visible, OpenAndRepair)
  # Two verified gotchas:
  #  1) 13th arg OpenAndRepair=true is required: pandoc-produced docx fails a
  #     plain Open ("file may be corrupt"); repair-mode keeps all CJK/table text.
  #  2) Empty string placeholders must be double quotes "". Single quotes ''
  #     are marshalled differently and make Open return null (no exception).
  $doc = $word.Documents.Open($DocxPath, $false, $true, $false, "", "", $false, "", "", 0, 0, $false, $true)
  if ($null -eq $doc) { throw "Word Documents.Open returned null" }
  $doc.ExportAsFixedFormat($PdfPath, 17) # 17 = wdExportFormatPDF
  $doc.Close(0)
  Write-Output "OK"
} finally {
  if ($null -ne $doc) {
    try { $doc.Close(0) } catch { }
  }
  if ($null -ne $word) {
    try { $word.Quit() } catch { }
    [void][System.Runtime.InteropServices.Marshal]::ReleaseComObject($word)
  }
  [GC]::Collect()
  [GC]::WaitForPendingFinalizers()
}
