# Copy to my-values.ps1 and fill in as you go. In each new terminal run:  . .\my-values.ps1
$RG           = 'rg-shopflow'
$AKS          = 'aks-shopflow'
$ACR          = ''   # registry name, without .azurecr.io
$KV           = ''   # Key Vault name
$PG           = ''   # PostgreSQL server name, without the domain
$DNS          = ''   # unique label, for example shopflow-asha7
$EMAIL        = ''
$REPO         = ''   # owner/name
$KYVERNO_ID   = ''   # client ID of id-shopflow-kyverno
$GITHUB_OID   = ''   # object (principal) ID of id-shopflow-github
