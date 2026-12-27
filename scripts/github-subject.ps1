<#
Prints the OIDC subject prefix GitHub uses for your repository.
Repositories created after 15 July 2026 include permanent IDs, which stops someone who later
takes over your user name from signing in to your Azure account.
Usage: .\scripts\github-subject.ps1 -Repo owner/name
#>
param([Parameter(Mandatory)][ValidatePattern('^[^/]+/[^/]+$')][string]$Repo)
$ErrorActionPreference = 'Stop'
$r = Invoke-RestMethod "https://api.github.com/repos/$Repo"
if ($r.created_at -and ([datetime]$r.created_at).ToUniversalTime() -gt [datetime]'2026-07-16') {
    "repo:$($r.owner.login)@$($r.owner.id)/$($r.name)@$($r.id)"
} else {
    "repo:$($r.owner.login)/$($r.name)"
}
