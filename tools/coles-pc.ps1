# Fetches Coles prices from this PC and hands them to the daily GitHub run.
#
# Why: Coles shows GitHub's servers a bot check, but answers a home connection normally. We still don't
# get around anything: same plain, slow requests (one page every 6 seconds), and if Coles blocks this
# PC too, the script just stops.
#
# Runs from Windows Task Scheduler (task 'Basket Coles prices', set up by tools/install-coles-task.ps1).
# Takes about 50 minutes. Needs Node and git, and the GitHub CLI (gh) for the publish step.
# Windows PowerShell treats any git message on stderr as an error, so exit codes are checked instead.
$ErrorActionPreference = 'Continue'
$repo = Split-Path $PSScriptRoot -Parent
$logDir = Join-Path $env:LOCALAPPDATA 'basket'
New-Item -ItemType Directory -Force $logDir | Out-Null
$log = Join-Path $logDir 'coles.log'
function Write-Log($msg) { "$(Get-Date -Format 'yyyy-MM-dd HH:mm') $msg" | Add-Content $log }

Set-Location $repo
Write-Log 'Starting Coles fetch'
try {
  # Start from the last good file the daily run saved, so an out-of-time run keeps older prices.
  cmd /c 'git fetch -q origin coles-data 2>nul'
  # cmd's redirect copies the bytes as they are (PowerShell 5 would re-encode the file as UTF-16).
  if ($LASTEXITCODE -eq 0) { New-Item -ItemType Directory -Force 'data/raw' | Out-Null; cmd /c 'git show origin/coles-data:coles.json > data\raw\coles.json' }

  cmd /c "node scraper\scrape.mjs coles >> `"$log`" 2>&1"
  $file = Join-Path $repo 'data/raw/coles.json'
  # Node reads the file's date and size (quicker than PowerShell for a 10 MB file).
  $info = node -e "const d=JSON.parse(require('fs').readFileSync('data/raw/coles.json','utf8'));console.log(d.date+' '+d.items.length)"
  $date, $count = $info -split ' '
  $today = (Get-Date).ToString('yyyy-MM-dd')
  if ($date -ne $today) { Write-Log "No fresh Coles prices today (file is from $date). Stopping."; exit 0 }

  # Upload to the 'coles-data' branch: one commit, replaced each time, so it never grows.
  $tmp = Join-Path $env:TEMP "basket-coles-$(Get-Random)"
  New-Item -ItemType Directory $tmp | Out-Null
  Copy-Item $file (Join-Path $tmp 'coles.json')
  $origin = git remote get-url origin
  git -C $tmp init -q -b coles-data
  git -C $tmp -c user.name='price-bot' -c user.email='price-bot@users.noreply.github.com' add coles.json
  git -C $tmp -c user.name='price-bot' -c user.email='price-bot@users.noreply.github.com' commit -q -m "coles $today"
  cmd /c "git -C `"$tmp`" push -q -f $origin coles-data 2>&1" | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'Upload to GitHub failed' }
  Remove-Item -Recurse -Force $tmp
  Write-Log "Uploaded $count Coles products"

  # Rebuild and publish the site straight away with the fresh Coles prices (about 3 minutes on GitHub).
  gh workflow run daily.yml -f fetch=false
  Write-Log 'Asked GitHub to republish'
} catch {
  Write-Log "Failed: $($_.Exception.Message)"
  exit 1
}
