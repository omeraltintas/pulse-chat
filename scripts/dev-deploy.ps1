<#
.SYNOPSIS
  Windows'taki chat-app kaynaklarını VM'e taşır ve Docker Compose ile ayağa kaldırır.

.DESCRIPTION
  Kod Windows'ta yaşar; çalışma ortamı VM'dir. Bu script:
    1. node_modules/.git/dist hariç arşiv üretir
    2. scp ile VM'e gönderir
    3. infra/.env yoksa .env.example'dan oluşturur
    4. docker compose up -d --build çalıştırır
    5. durum tablosunu yazar

.EXAMPLE
  .\scripts\dev-deploy.ps1
  .\scripts\dev-deploy.ps1 -NoBuild
#>
[CmdletBinding()]
param(
  [string]$Remote = "devops-lab",
  [string]$RemoteDir = "~/chat-app",
  [switch]$NoBuild,
  [switch]$Follow
)

[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$archive = Join-Path $env:TEMP "chat-app-sync.tgz"
$compose = "docker compose -f infra/compose.yml"

Write-Host "==> kaynaklar arşivleniyor" -ForegroundColor Cyan

Push-Location $root
try {
  tar -czf $archive `
    --exclude=node_modules `
    --exclude=*/node_modules `
    --exclude=.git `
    --exclude=*/.git `
    --exclude=dist `
    --exclude=*/dist `
    --exclude=.turbo `
    --exclude=*/.turbo `
    --exclude=coverage `
    --exclude=*/coverage `
    .
  if ($LASTEXITCODE -ne 0) { throw "tar başarısız" }
} finally {
  Pop-Location
}

Write-Host "==> VM'e gönderiliyor ($Remote)" -ForegroundColor Cyan
scp -q $archive "${Remote}:/tmp/chat-app-sync.tgz"
if ($LASTEXITCODE -ne 0) { throw "scp başarısız" }
ssh $Remote "rm -rf /tmp/chat-app-stage && mkdir -p /tmp/chat-app-stage && tar -xzf /tmp/chat-app-sync.tgz -C /tmp/chat-app-stage && mkdir -p $RemoteDir && rsync -a --delete --exclude='.env' /tmp/chat-app-stage/ $RemoteDir/ && rm -rf /tmp/chat-app-stage /tmp/chat-app-sync.tgz"
if ($LASTEXITCODE -ne 0) { throw "uzak dizine senkronizasyon başarısız" }

Write-Host "==> infra/.env hazırlanıyor" -ForegroundColor Cyan
ssh $Remote "cd $RemoteDir/infra && { [ -f .env ] || cp .env.example .env; }"
if ($LASTEXITCODE -ne 0) { throw "infra/.env hazırlanamadı" }

Write-Host "==> imajlar hazırlanıyor" -ForegroundColor Cyan
if (-not $NoBuild) {
  ssh $Remote "cd $RemoteDir && $compose build"
  if ($LASTEXITCODE -ne 0) { throw "docker compose build başarısız" }
}

Write-Host "==> postgres ayağa kaldırılıyor" -ForegroundColor Cyan
ssh $Remote "cd $RemoteDir && $compose up -d postgres"
if ($LASTEXITCODE -ne 0) { throw "postgres başlatılamadı" }

Write-Host "==> migration uygulanıyor" -ForegroundColor Cyan
ssh $Remote "cd $RemoteDir && $compose run --rm migrate"
if ($LASTEXITCODE -ne 0) { throw "migration başarısız" }

Write-Host "==> $compose $upArgs" -ForegroundColor Cyan
ssh $Remote "cd $RemoteDir && $compose up -d --remove-orphans"
if ($LASTEXITCODE -ne 0) { throw "docker compose başarısız" }

Write-Host "==> durum" -ForegroundColor Cyan
ssh $Remote "cd $RemoteDir && $compose ps"
if ($LASTEXITCODE -ne 0) { throw "docker compose ps başarısız" }

Write-Host ""
Write-Host "hazır: http://192.168.56.10:8080" -ForegroundColor Green

if ($Follow) {
  ssh $Remote "cd $RemoteDir && $compose logs -f --tail=50"
}
