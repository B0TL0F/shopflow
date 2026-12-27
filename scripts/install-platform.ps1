<#
Installs everything the cluster needs before the app: monitoring, ingress, certificates,
security policies and pipeline permissions. Phase 1 of the guide runs these steps one by one;
this script repeats them after Terraform rebuilds the cluster. Safe to run again.
#>
param(
    [Parameter(Mandatory)][string]$Acr,
    [Parameter(Mandatory)][string]$KyvernoClientId,
    [Parameter(Mandatory)][string]$GithubObjectId,
    [Parameter(Mandatory)][string]$DnsLabel,
    [Parameter(Mandatory)][string]$Email,
    [Parameter(Mandatory)][ValidatePattern('^[^/]+/[^/]+$')][string]$GithubRepo
)
$ErrorActionPreference = 'Stop'
Set-Location (Split-Path $PSScriptRoot)

function Invoke-Step([string]$What, [scriptblock]$Command) {
    Write-Host "== $What" -ForegroundColor Cyan
    & $Command
    if ($LASTEXITCODE -ne 0) { throw "$What failed" }
}
# Fills in the placeholders without changing the file on disk.
function Publish-Manifest([string]$Path) {
    (Get-Content -Raw $Path).
        Replace('YOUR_ACR', $Acr).
        Replace('YOUR_EMAIL', $Email).
        Replace('GITHUB_OWNER/GITHUB_REPO', $GithubRepo).
        Replace('GITHUB_IDENTITY_OBJECT_ID', $GithubObjectId) | kubectl apply -f -
}

Invoke-Step 'Namespaces' { kubectl apply -f platform/namespaces.yaml }

Invoke-Step 'Monitoring namespace' { kubectl create namespace monitoring --dry-run=client -o yaml | kubectl apply -f - }
if (-not (kubectl -n monitoring get secret grafana-admin --ignore-not-found -o name)) {
    $password = [guid]::NewGuid().ToString('N')
    Invoke-Step 'Grafana password' { kubectl -n monitoring create secret generic grafana-admin --from-literal=username=admin "--from-literal=password=$password" }
}
$alerts = @()
if (Test-Path platform/monitoring/alerts-email.yaml) {
    if (-not (kubectl -n monitoring get secret alertmanager-smtp --ignore-not-found -o name)) {
        throw 'Create the alertmanager-smtp secret first (guide, step 1.9).'
    }
    $alerts = '-f', 'platform/monitoring/alerts-email.yaml'
}
Invoke-Step 'Prometheus and Grafana' {
    helm upgrade --install monitoring kube-prometheus-stack --repo https://prometheus-community.github.io/helm-charts --version 96.11.0 `
        -n monitoring -f platform/monitoring/kube-prometheus-stack-values.yaml @alerts --wait --timeout 10m
}
Invoke-Step 'Loki' {
    helm upgrade --install loki loki --repo https://grafana-community.github.io/helm-charts --version 22.8.0 `
        -n monitoring -f platform/monitoring/loki-values.yaml
}
Invoke-Step 'Alloy' {
    helm upgrade --install alloy alloy --repo https://grafana.github.io/helm-charts --version 1.17.0 `
        -n monitoring -f platform/monitoring/alloy-values.yaml
}
Invoke-Step 'Dashboard' { kubectl apply -f platform/monitoring/shopflow-dashboard.yaml }

Invoke-Step 'ingress-nginx' {
    helm upgrade --install ingress-nginx ingress-nginx --repo https://kubernetes.github.io/ingress-nginx --version 4.15.1 `
        -n ingress-nginx --create-namespace -f platform/ingress/ingress-nginx-values.yaml `
        --set-string "controller.service.annotations.service\.beta\.kubernetes\.io/azure-dns-label-name=$DnsLabel" --wait --timeout 10m
}
Invoke-Step 'cert-manager' {
    helm upgrade --install cert-manager cert-manager --repo https://charts.jetstack.io --version v1.22.0 `
        -n cert-manager --create-namespace --set crds.enabled=true --wait --timeout 10m
}
Invoke-Step 'Certificate issuer' { Publish-Manifest platform/ingress/cluster-issuer.yaml }

Invoke-Step 'Kyverno' {
    helm upgrade --install kyverno kyverno --repo https://kyverno.github.io/kyverno --version 3.10.0 `
        -n kyverno --create-namespace -f platform/security/kyverno-values.yaml `
        --set-string "admissionController.rbac.serviceAccount.annotations.azure\.workload\.identity/client-id=$KyvernoClientId" --wait --timeout 10m
}
Invoke-Step 'Policy: allowed registry' { Publish-Manifest platform/security/allowed-registry.yaml }
Invoke-Step 'Policy: signed images' { Publish-Manifest platform/security/signed-images.yaml }
Invoke-Step 'Pipeline permissions' { Publish-Manifest platform/security/github-deployer.yaml }

$ip = kubectl -n ingress-nginx get service ingress-nginx-controller -o "jsonpath={.status.loadBalancer.ingress[0].ip}"
Write-Host "`nReady. Set these HOST variables in the GitHub Environments:" -ForegroundColor Green
"dev:     dev.$ip.nip.io"
"staging: staging.$ip.nip.io"
"prod:    $DnsLabel.southindia.cloudapp.azure.com"
