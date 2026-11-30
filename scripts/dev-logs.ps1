<#
.SYNOPSIS
  Chat stack loglarını izler.

.EXAMPLE
  .\scripts\dev-logs.ps1
  .\scripts\dev-logs.ps1 gateway
#>
[CmdletBinding()]
param(
  [string]$Service = "",
  [string]$Remote = "devops-lab",
  [string]$RemoteDir = "~/chat-app",
  [int]$Tail = 100
)

[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$ErrorActionPreference = "Stop"
$compose = "docker compose -f infra/compose.yml"
$target = if ($Service) { $Service } else { "" }

ssh $Remote "cd $RemoteDir && $compose logs -f --tail=$Tail $target"
