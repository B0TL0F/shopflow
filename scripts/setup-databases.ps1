<#
Creates one database and one login per service and environment, and stores every
connection string in Key Vault. Passwords are random and never shown.
Safe to run again: it sets new passwords and updates Key Vault to match.
Needs: az login, and kubectl connected to the cluster (PostgreSQL is private, so the
SQL runs from a temporary pod inside the cluster).
#>
param(
    [Parameter(Mandatory)][string]$PostgresServer,
    [Parameter(Mandatory)][string]$KeyVault,
    [string]$AdminUser = 'shopadmin',
    [Parameter(Mandatory)][securestring]$AdminPassword
)
$ErrorActionPreference = 'Stop'
$dbHost = "$PostgresServer.postgres.database.azure.com"
$ns = 'db-setup'

function New-Password([int]$Bytes = 24) {
    $buffer = New-Object byte[] $Bytes
    $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
    $rng.GetBytes($buffer); $rng.Dispose()
    -join ($buffer | ForEach-Object { $_.ToString('x2') })
}
function Assert-Ok([string]$What) { if ($LASTEXITCODE -ne 0) { throw "$What failed" } }
function Write-Plain([string]$Path, [string]$Text) {
    [IO.File]::WriteAllText($Path, $Text, (New-Object Text.UTF8Encoding $false))
}

$work = Join-Path $env:TEMP ([guid]::NewGuid())
New-Item -ItemType Directory $work | Out-Null
$secretFile = Join-Path $work 'secret'
try {
    $sql = "\set ON_ERROR_STOP on`n"
    foreach ($environment in 'dev', 'staging', 'prod') {
        foreach ($service in 'users', 'products', 'orders') {
            $name = "${environment}_$service"
            $password = New-Password
            $sql += @"
SELECT 'CREATE ROLE $name LOGIN' WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = '$name') \gexec
ALTER ROLE $name PASSWORD '$password';
GRANT $name TO CURRENT_USER;
SELECT 'CREATE DATABASE $name OWNER $name' WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = '$name') \gexec
REVOKE ALL ON DATABASE $name FROM PUBLIC;
-- On Azure the public schema is not owned by the database owner: let the service create its tables.
\connect $name
GRANT USAGE, CREATE ON SCHEMA public TO $name;

"@
            Write-Plain $secretFile "postgres://${name}:$password@${dbHost}:5432/$name"
            az keyvault secret set --vault-name $KeyVault --name "$environment-$service-database-url" --file $secretFile --output none
            Assert-Ok "Saving $environment-$service-database-url"
            Write-Host "Saved $environment-$service-database-url"
        }
        Write-Plain $secretFile (New-Password 32)
        az keyvault secret set --vault-name $KeyVault --name "$environment-jwt-secret" --file $secretFile --output none
        Assert-Ok "Saving $environment-jwt-secret"
        Write-Host "Saved $environment-jwt-secret"
    }

    Write-Plain (Join-Path $work 'setup.sql') ($sql -replace "`r", '')
    Write-Plain (Join-Path $work 'password') ([Net.NetworkCredential]::new('', $AdminPassword).Password)
    kubectl create namespace $ns; Assert-Ok 'Creating the temporary namespace'
    kubectl -n $ns create secret generic setup "--from-file=$work\setup.sql" "--from-file=$work\password"; Assert-Ok 'Creating the temporary secret'
    Write-Plain (Join-Path $work 'job.yaml') @"
apiVersion: batch/v1
kind: Job
metadata: { name: setup, namespace: $ns }
spec:
  backoffLimit: 2
  template:
    spec:
      restartPolicy: Never
      containers:
        - name: psql
          image: postgres:17-alpine
          command: [sh, -c, 'PGPASSWORD=`$(cat /setup/password) exec psql -q -f /setup/setup.sql']
          env:
            - { name: PGHOST, value: $dbHost }
            - { name: PGUSER, value: $AdminUser }
            - { name: PGDATABASE, value: postgres }
            - { name: PGSSLMODE, value: require }
          volumeMounts: [{ name: setup, mountPath: /setup, readOnly: true }]
      volumes: [{ name: setup, secret: { secretName: setup } }]
"@
    kubectl apply -f "$work\job.yaml"; Assert-Ok 'Starting the setup job'
    kubectl -n $ns wait --for=condition=complete job/setup --timeout=180s
    if ($LASTEXITCODE -ne 0) { kubectl -n $ns logs job/setup; throw 'Database setup failed. The lines above say why.' }
    Write-Host 'Databases and logins are ready.' -ForegroundColor Green
}
finally {
    Remove-Item -Recurse -Force $work
    kubectl delete namespace $ns --ignore-not-found --wait=false
}
