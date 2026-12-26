# Добавя липсващите колони и стойности за избор от src/schema.json в съществуващите таблици на портала.
# Нищо не изтрива и не променя записи. Влиза се с акаунт, който управлява сайта.
#   powershell -ExecutionPolicy Bypass -File scripts\add-columns.ps1
param([string]$Dnevnik)
$ErrorActionPreference = 'Stop'
if ($Dnevnik) { $null = Start-Transcript -Path $Dnevnik -Force }
try {
  $toml = [IO.File]::ReadAllText((Join-Path $PSScriptRoot '..\wrangler.toml'))
  function Get-Toml([string]$ime) { [regex]::Match($toml, "(?m)^$ime = ""(.*)""").Groups[1].Value }
  function Invoke-Graf([string]$metod, [string]$pat, $telo) {
    $p = @{ Method = $metod; Uri = "https://graph.microsoft.com/v1.0/$pat"; OutputType = 'PSObject' }
    if ($null -ne $telo) {
      $j = ConvertTo-Json -InputObject $telo -Depth 10 -Compress
      $p.Body = [regex]::Replace($j, '[^\x00-\x7F]', { param($m) '\u{0:x4}' -f [int][char]$m.Value }); $p.ContentType = 'application/json'
    }
    Invoke-MgGraphRequest @p
  }
  $shema = ConvertFrom-Json ([IO.File]::ReadAllText((Join-Path $PSScriptRoot '..\src\schema.json')))
  Write-Host 'Отваря се прозорец на Microsoft. Влезте със служебния си акаунт на администратор.'
  Connect-MgGraph -TenantId (Get-Toml 'GRAPH_TENANT_ID') -Scopes 'Sites.Manage.All' -NoWelcome -ContextScope Process
  $sayt = Invoke-Graf GET "sites/$(Get-Toml 'SP_HOSTNAME'):$(Get-Toml 'SP_SITE_PATH')"
  $spisatsi = (Invoke-Graf GET "sites/$($sayt.id)/lists?`$select=id,displayName&`$top=200").value
  foreach ($t in $shema.PSObject.Properties) {
    $l = $spisatsi | Where-Object { $_.displayName -eq $t.Value.title }
    if (-not $l) { Write-Host "Липсва таблица: $($t.Value.title)"; continue }
    $pat = "sites/$($sayt.id)/lists/$($l.id)/columns"
    $ima = (Invoke-Graf GET "$pat`?`$top=200").value
    foreach ($k in $t.Value.columns) {
      $sega = $ima | Where-Object { $_.name -eq $k.name }
      if (-not $sega) {
        $nova = @{ name = $k.name; displayName = $k.label; indexed = [bool]$k.indexed }
        switch ($k.kind) {
          'date' { $nova.dateTime = @{ format = 'dateTime' } }
          'choice' { $nova.choice = @{ choices = @($k.choices); displayAs = 'dropDownMenu' } }
          'multiline' { $nova.text = @{ allowMultipleLines = $true; linesForEditing = 6 } }
          default { $nova.text = @{} }
        }
        $null = Invoke-Graf POST $pat $nova
        Write-Host "Нова колона в $($t.Value.title): $($k.label)"
      } elseif ($k.kind -eq 'choice') {
        $lipsvat = @($k.choices | Where-Object { $sega.choice.choices -notcontains $_ })
        if ($lipsvat.Count) {
          $null = Invoke-Graf PATCH "$pat/$($sega.id)" @{ choice = @{ choices = @($sega.choice.choices) + $lipsvat; displayAs = 'dropDownMenu' } }
          Write-Host "Нови стойности в $($t.Value.title), $($k.label): $($lipsvat -join ', ')"
        }
      }
    }
  }
  Write-Host 'ГОТОВО. Прозорецът може да се затвори.'
} catch { Write-Host "ГРЕШКА: $($_.Exception.Message)" } finally {
  $null = Disconnect-MgGraph -ErrorAction SilentlyContinue
  if ($Dnevnik) { $null = Stop-Transcript }
}
