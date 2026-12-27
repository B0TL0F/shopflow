# How to use this guide

You will build the same platform three times, each time in a more automated way:

| Phase | What you do | What you learn |
|---|---|---|
| 1. Portal | Create every Azure resource by hand, install the cluster tools with Helm, run the pipelines | What each piece is and how the pieces connect |
| 2. Terraform | Delete everything and rebuild it from code | Infrastructure as Code |
| 3. GitOps | Argo CD deploys whatever Git says | How many companies release to Kubernetes |

Each step has the same shape: **why** it exists, **what to do**, and a **check** that proves it worked. Do not move on until the check passes. Azure sometimes renames buttons, so if a label differs slightly, look for the closest match.

All commands are for **PowerShell**, run from the `shopflow` folder unless a step says otherwise.

## What you are building

ShopFlow is a small online shop. The browser talks to one address. Behind it are four separate programs:

| Service | Address | Job | Database |
|---|---|---|---|
| frontend | `/` | The web page (React, served by NGINX) | none |
| user-service | `/api/users` | Register, sign in | users |
| product-service | `/api/products` | Catalogue and stock | products |
| order-service | `/api/orders` | Places orders; asks product-service to reserve stock | orders |

**Why microservices?** Each service can be changed, deployed and scaled alone. The price is more moving parts, and that is exactly the work a DevOps engineer does.

## Words you will meet

| Word | Meaning |
|---|---|
| Container image | Your program and everything it needs, packed in one file |
| ACR | Azure Container Registry: private storage for images |
| AKS | Azure Kubernetes Service: runs your containers, restarts and scales them |
| Pod / Deployment | A pod is a running copy of a container. A Deployment keeps the right number of pods alive |
| Namespace | A folder inside the cluster. We use dev, staging and prod |
| Helm chart | A template for all the Kubernetes files of an app. One command installs, upgrades or rolls back |
| Ingress | The front door: sends each web address to the right service |
| Managed identity | An Azure account for a program, with no password to leak |
| OIDC / federated credential | A trust rule: "accept this program if GitHub (or AKS) vouches for it" |
| DevSecOps | Security checks inside the pipeline, not after it |
| SAST / DAST | Scanning source code / attacking the running site |
| SBOM | The ingredient list of an image |
| GitOps | Git holds the truth about what runs; a tool makes the cluster match |

## What it costs

South India list prices from the Azure price API on 26 December 2026, before tax:

| Item | Price | 48 hours |
|---|---|---|
| 2 nodes, Standard_D2as_v6 (2 vCPU, 8 GB) | $0.128 per hour each | $12.29 |
| Node disks (2 x 128 GB) | $17.74 per month each | $2.33 |
| Load balancer and 2 public IPs | $0.035 per hour | $1.68 |
| PostgreSQL B1ms and 32 GB | $0.0245 per hour, plus storage (estimate) | $1.45 |
| Registry, private endpoint, DNS, small disks (partly estimated) | | $1.10 |
| **Total** | **about $0.39 per hour** | **about $19** |

If the autoscaler adds a third node for the whole time, add about $7. Allow **$20 to $30 including tax** for a two-day build. Left running for a month it would be roughly $285, so **do the cleanup in the last chapter**. GitHub Actions is free for public repositories.

## Quota: why this VM size

Your subscription has **10 vCPUs in total** in South India. The popular B-series v2 and D-series v5 sizes have a quota of **zero** there, so creating a cluster with them fails. The v6 family has 10. Two nodes use 4 vCPUs and three use 6, which leaves room for the extra node AKS adds during upgrades.

# Before you start

## Tools

These were found on your computer: Azure CLI, kubectl, kubelogin, Helm 4, Terraform, Git, GitHub CLI, Docker Desktop and Node.js. Check your sign-ins:

```powershell
az login
az account show --output table
gh auth status
```

## Run the shop on your laptop first

**Why:** when something breaks in Azure later, you will know the app itself is fine. Start Docker Desktop, then:

```powershell
docker compose up --build
```

Open <http://localhost:8080>, create an account and place an order. Press Ctrl+C to stop, then remove it:

```powershell
docker compose down --volumes
```

## Find your way around the code

| Folder | Contents |
|---|---|
| `services/` | The four programs, each with its Dockerfile and tests |
| `helm/shopflow/` | One chart for the whole shop, plus one values file per environment |
| `platform/` | Settings for monitoring, ingress and security tools |
| `.github/workflows/` | `build`, `release`, `deploy` and `rollback` pipelines |
| `terraform/` | Phase 2: the Azure resources as code |
| `argocd/` | Phase 3: GitOps |
| `scripts/` | Database setup, smoke test and helpers |

## Keep your values in one file

You will create names in Azure and need them again. Copy the example, then fill it in as you go:

```powershell
Copy-Item my-values.example.ps1 my-values.ps1
```

In **every new terminal**, load it (note the dot and the space):

```powershell
. .\my-values.ps1
```

!!! note
    If PowerShell says that running scripts is disabled, run `Set-ExecutionPolicy -Scope Process Bypass` first. It affects only that window.

## Optional: plan the work in Azure DevOps

Both pipelines run in GitHub Actions, but Azure Boards is good for tracking. In your Azure DevOps organisation create a project named `shopflow` with the **Basic** process, and add three Epics (Portal, Terraform, GitOps) with one Issue per numbered step in this guide. Move a card to Done only when its check passes.

# Phase 1: build it by hand

## 1.1 Set a budget alert

**Why:** a pay-as-you-go subscription has no spending limit. An alert is your safety net.

1. In the [Azure portal](https://portal.azure.com) search for **Subscriptions** and open yours.
2. Choose **Budgets**, then **Add**.
3. Name `shopflow-budget`, reset period **Monthly**, amount **30**.
4. Add alert conditions at **50%** and **90%** of actual cost, and enter your email.

!!! warning
    A budget only sends email. It does not stop anything, and cost data arrives several hours late.

## 1.2 Turn on the services you will use

**Why:** Azure blocks a service until its "resource provider" is registered in your subscription.

Subscription, then **Resource providers**. Search for each of these, select it and choose **Register**: `Microsoft.ContainerService`, `Microsoft.ContainerRegistry`, `Microsoft.DBforPostgreSQL`, `Microsoft.KeyVault`, `Microsoft.ManagedIdentity`, `Microsoft.Network`, `Microsoft.Storage`, `Microsoft.Compute`.

**Check:** all eight show **Registered** after a few minutes.

## 1.3 Resource group

**Why:** one container for everything, so one delete removes it all.

Search **Resource groups**, then **Create**. Name `rg-shopflow`, region **South India**. Use this group and region in every later step.

## 1.3a Users and groups

**Why:** companies give roles to **groups**, not to people. When someone joins or leaves, you change group membership and every permission follows.

In the portal search **Microsoft Entra ID**.

1. **Users > New user > Create new user.** Create `dev1` (display name `Test Developer`) and `view1` (`Test Viewer`). Save their temporary passwords in your password manager. At first sign-in each must change the password and may be asked to set up the Authenticator app.
2. **Groups > New group**, type **Security**, three times:

| Group | Member |
|---|---|
| `shopflow-platform-admins` | yourself |
| `shopflow-developers` | `dev1` |
| `shopflow-viewers` | `view1` |

3. Open `rg-shopflow`, **Access control (IAM) > Add role assignment**: give `shopflow-platform-admins` **Contributor**, and give the other two groups **Reader**. Choose Contributor under **Privileged administrator roles**.

**Check:** `az ad group member list --group shopflow-developers --query "[].displayName"` shows the test developer.

!!! note
    Your own account stays **Owner** of the subscription, because someone has to assign roles. Companies limit that with Privileged Identity Management, which needs a paid Entra ID licence.

## 1.4 Virtual network

**Why:** a private network. The database will have no public address at all; only things inside this network can reach it.

Search **Virtual networks**, then **Create**.

1. Basics: name `vnet-shopflow`.
2. Security: leave Bastion, Firewall and DDoS protection **off** (each costs extra).
3. IP addresses: address space `10.10.0.0/16`. Delete the default subnet and add three:

| Subnet name | Range | Extra setting |
|---|---|---|
| `snet-aks` | `10.10.0.0/22` | none |
| `snet-postgres` | `10.10.8.0/24` | Subnet delegation: `Microsoft.DBforPostgreSQL/flexibleServers` |
| `snet-private-endpoints` | `10.10.9.0/24` | none |

Leave **Enable private subnet** off for `snet-aks`.

**Check:** the network's **Subnets** page lists all three, and `snet-postgres` shows the delegation.

!!! note "Keep these exact ranges"
    The Helm chart's firewall rule lets the services reach only `10.10.8.0/24` on port 5432. A different database range would be blocked.

## 1.5 Container registry

**Why:** the pipeline stores your images here, and AKS downloads them from here.

Search **Container registries**, then **Create**. The name must be unique in all of Azure, using letters and numbers only, for example `acrshopflowasha7`. Pricing plan: **Basic**.

**Check:** under **Access keys**, **Admin user** is off. Nobody needs a registry password. Save the name as `$ACR`.

## 1.6 Key Vault

**Why:** passwords must never sit in Git, in a pipeline or in an image.

1. Search **Key vaults**, then **Create**. Pick a unique name such as `kv-shopflow-asha7`, tier **Standard**, retention **7 days**, purge protection **enabled**.
2. Access configuration: **Azure role-based access control**.
3. Networking: public access **enabled** from **Selected networks**, and add your own public IP address. Then **Create a private endpoint**: name `pe-keyvault`, network `vnet-shopflow`, subnet `snet-private-endpoints`, private DNS integration **Yes**.
4. After it is created, open **Access control (IAM)**, **Add role assignment**, role **Key Vault Secrets Officer**, member: the group `shopflow-platform-admins`.

The private endpoint gives the vault an address inside your network, and pods use that one. Your laptop is the only outside address allowed.

**Check:** the vault's **Objects > Secrets** page opens without an error (a new role can take 5 minutes). Save the name as `$KV`.

!!! warning
    Purge protection means this vault name stays reserved for 7 days after deletion. If you start again, pick a new name.

## 1.7 PostgreSQL

**Why:** a managed database. Microsoft handles patches and backups.

Search **Azure Database for PostgreSQL flexible servers**, then **Create**.

1. Server name: unique, such as `psql-shopflow-asha7`. PostgreSQL version **17**.
2. Workload type **Development**. Under **Configure server** choose **Burstable, Standard_B1ms**, storage **32 GiB**, high availability **off**.
3. Authentication: **PostgreSQL authentication only**. Admin name `shopadmin` and a long password. Keep it in your password manager.
4. Networking: **Private access (VNet Integration)**, network `vnet-shopflow`, subnet `snet-postgres`. Let Azure create the private DNS zone.

It takes about 10 minutes, so carry on with the next step meanwhile. Save the name as `$PG`.

**Check:** the server's **Networking** page says private access, and there is no public access option.

## 1.8 The AKS cluster

**Why:** this is the machine room where everything runs.

Search **Kubernetes services**, then **Create > Kubernetes cluster** (not Automatic).

**Basics**

| Setting | Value | Reason |
|---|---|---|
| Preset | Dev/Test | Cheapest starting point |
| Name | `aks-shopflow` | |
| Pricing tier | **Free** | No fee for the control plane |
| Kubernetes version | the default | |
| Automatic upgrade | Patch | Security fixes arrive by themselves |
| Authentication | **Microsoft Entra ID authentication with Azure RBAC** | People and pipelines sign in with Azure accounts |

**Node pools.** Open the default pool: mode System, Ubuntu Linux, size **Standard_D2as_v6**, scale method **Autoscale**, minimum **2**, maximum **3**.

**Networking**

| Setting | Value |
|---|---|
| Private cluster | off (GitHub's runners must reach it) |
| Network configuration | **Azure CNI Overlay** |
| Bring your own virtual network | `vnet-shopflow`, subnet `snet-aks` |
| Network policy | **Cilium** |
| Service address range | `10.100.0.0/16`, DNS address `10.100.0.10` |

The service range must not overlap your network. The default `10.0.0.0/16` would also work.

**Integrations.** Container registry: choose yours. This lets the nodes pull images by giving their identity the **AcrPull** role. Azure Policy: disabled.

**Monitoring.** Turn **off** Container insights, managed Prometheus and managed Grafana. You will install your own.

**Security.** **OIDC issuer** on, **Workload Identity** on, Defender off, and local Kubernetes accounts **disabled** if the option is shown.

**Advanced.** **Secrets Store CSI Driver** on.

After about 10 minutes, give each group its cluster access. The portal cannot limit a role to one namespace, so use the CLI:

```powershell
. .\my-values.ps1
$AKS_ID = az aks show -g $RG -n $AKS --query id -o tsv
$admins = az ad group show --group shopflow-platform-admins --query id -o tsv
$devs   = az ad group show --group shopflow-developers --query id -o tsv
$views  = az ad group show --group shopflow-viewers --query id -o tsv
function Grant($group, $role, $scope) {
    az role assignment create --assignee-object-id $group --assignee-principal-type Group --role $role --scope $scope --output none
}
Grant $admins 'Azure Kubernetes Service RBAC Cluster Admin' $AKS_ID
Grant $devs   'Azure Kubernetes Service Cluster User Role' $AKS_ID
Grant $devs   'Azure Kubernetes Service RBAC Writer' "$AKS_ID/namespaces/dev"
Grant $devs   'Azure Kubernetes Service RBAC Reader' "$AKS_ID/namespaces/staging"
Grant $views  'Azure Kubernetes Service Cluster User Role' $AKS_ID
Grant $views  'Azure Kubernetes Service RBAC Reader' "$AKS_ID/namespaces/prod"
```

A developer can change things in `dev`, only look at `staging`, and has no access to `prod`. The **Writer** role can also read Secrets in its namespace, which is why it is limited to `dev`.

**Check:**

```powershell
. .\my-values.ps1
az aks get-credentials --resource-group $RG --name $AKS
kubelogin convert-kubeconfig -l azurecli
kubectl get nodes
kubectl get pods -n kube-system -l app=secrets-store-csi-driver
```

You should see two `Ready` nodes and running driver pods. "Forbidden" means the role has not arrived yet; wait 5 minutes.

## 1.9 Cluster tools

Each tool is one Helm command. Install them one at a time and look at what appears with `kubectl get pods -A`.

### Namespaces

```powershell
kubectl apply -f platform/namespaces.yaml
```

Each has the label `pod-security.kubernetes.io/enforce: restricted`, so Kubernetes itself refuses containers that run as root.

### Prometheus, Alertmanager and Grafana

**Prometheus** collects numbers, **Grafana** draws them, **Alertmanager** sends the email. First create a Grafana password:

```powershell
kubectl create namespace monitoring
$pw = [guid]::NewGuid().ToString('N')
kubectl -n monitoring create secret generic grafana-admin --from-literal=username=admin "--from-literal=password=$pw"
```

For email alerts through Gmail, turn on 2-step verification in your Google account and create an **app password**. Copy the settings file, open it and replace `YOUR_EMAIL` in all four places:

```powershell
Copy-Item platform/monitoring/alerts-email.example.yaml platform/monitoring/alerts-email.yaml
```

Put the app password in a temporary file named `smtp.txt` (no line break at the end), then:

```powershell
kubectl -n monitoring create secret generic alertmanager-smtp --from-file=password=smtp.txt
Remove-Item smtp.txt
```

Install the stack:

```powershell
helm upgrade --install monitoring kube-prometheus-stack --repo https://prometheus-community.github.io/helm-charts --version 96.11.0 -n monitoring -f platform/monitoring/kube-prometheus-stack-values.yaml -f platform/monitoring/alerts-email.yaml --wait --timeout 10m
```

No email? Leave out the last `-f` option.

### Loki and Alloy (logs)

**Alloy** reads the logs of every pod and sends them to **Loki**. You search them in Grafana.

```powershell
helm upgrade --install loki loki --repo https://grafana-community.github.io/helm-charts --version 22.8.0 -n monitoring -f platform/monitoring/loki-values.yaml
helm upgrade --install alloy alloy --repo https://grafana.github.io/helm-charts --version 1.17.0 -n monitoring -f platform/monitoring/alloy-values.yaml
kubectl apply -f platform/monitoring/shopflow-dashboard.yaml
```

### ingress-nginx

Choose a DNS label that is unique in South India, such as `shopflow-asha7`, and save it as `$DNS`. Azure gives you the free name `<label>.southindia.cloudapp.azure.com`.

```powershell
. .\my-values.ps1
helm upgrade --install ingress-nginx ingress-nginx --repo https://kubernetes.github.io/ingress-nginx --version 4.15.1 -n ingress-nginx --create-namespace -f platform/ingress/ingress-nginx-values.yaml --set-string "controller.service.annotations.service\.beta\.kubernetes\.io/azure-dns-label-name=$DNS" --wait --timeout 10m
kubectl -n ingress-nginx get service ingress-nginx-controller
```

Write down the **EXTERNAL-IP**. Azure created a load balancer for it automatically.

!!! warning "ingress-nginx is retired"
    The Kubernetes project ended ingress-nginx support in March 2026, so new security holes will not be fixed. That is acceptable for a cluster that lives two days. In an interview or a real project, say that you would choose a maintained option such as Envoy Gateway or Azure Application Gateway for Containers.

### cert-manager

Gets free HTTPS certificates from Let's Encrypt and renews them.

```powershell
helm upgrade --install cert-manager cert-manager --repo https://charts.jetstack.io --version v1.22.0 -n cert-manager --create-namespace --set crds.enabled=true --wait --timeout 10m
(Get-Content -Raw platform/ingress/cluster-issuer.yaml).Replace('YOUR_EMAIL', $EMAIL) | kubectl apply -f -
```

**Check:** `kubectl get clusterissuer` shows `True`. In **Grafana** you can already see the cluster:

```powershell
kubectl -n monitoring port-forward service/monitoring-grafana 3000:80
```

Open <http://localhost:3000>, user `admin`. Read the password in a second terminal:

```powershell
[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String((kubectl -n monitoring get secret grafana-admin -o jsonpath='{.data.password}')))
```

## 1.10 Identities without passwords

**Why:** this is the most valuable idea in the project. No password exists, so none can be stolen. Azure trusts a **federated credential** instead: "if GitHub says this job runs in *this* repository and *this* environment, let it in".

### Create the GitHub repository (empty)

On GitHub create a **public** repository named `shopflow` with no README. Public repositories get CodeQL and production approvals free. Save `owner/name` as `$REPO`, then print the exact name GitHub uses for it in sign-in tokens:

```powershell
. .\my-values.ps1
powershell -ExecutionPolicy Bypass -File scripts\github-subject.ps1 -Repo $REPO
```

It looks like `repo:asha@12345/shopflow@67890`. Repositories created since July 2026 include these permanent numbers. Older tutorials leave them out, and sign-in then fails.

### Create three managed identities

Search **Managed Identities** and create three in `rg-shopflow`. Then add **Federated credentials** to each:

| Identity | Scenario | Values |
|---|---|---|
| `id-shopflow-app` | Kubernetes accessing Azure resources (three credentials) | Cluster issuer URL: from the cluster's **Security configuration** page. Namespace `dev`, `staging`, `prod`. Service account `shopflow-api` |
| `id-shopflow-kyverno` | Kubernetes (one credential) | Same issuer. Namespace `kyverno`, service account `kyverno-admission-controller` |
| `id-shopflow-github` | **Other** (four credentials) | Issuer `https://token.actions.githubusercontent.com`, subjects below |

The four GitHub subjects start with the text you just printed:

```text
repo:asha@12345/shopflow@67890:ref:refs/heads/main
repo:asha@12345/shopflow@67890:environment:dev
repo:asha@12345/shopflow@67890:environment:staging
repo:asha@12345/shopflow@67890:environment:prod
```

Name them `github-main`, `github-dev`, `github-staging` and `github-prod`. Keep the audience `api://AzureADTokenExchange`.

### Give each identity only what it needs

On each resource open **Access control (IAM) > Add role assignment**, and choose **Managed identity** as the member type:

| On this resource | Role | Identity |
|---|---|---|
| Key Vault | Key Vault Secrets User | `id-shopflow-app` |
| Container registry | AcrPull | `id-shopflow-kyverno` |
| Container registry | AcrPush | `id-shopflow-github` |
| AKS cluster | Azure Kubernetes Service Cluster User Role | `id-shopflow-github` |

That last role only lets GitHub *connect*. What it may do inside the cluster comes from a Kubernetes role limited to three namespaces. Copy the **Object (principal) ID** of `id-shopflow-github` to `$GITHUB_OID`, then:

```powershell
. .\my-values.ps1
(Get-Content -Raw platform/security/github-deployer.yaml).Replace('GITHUB_IDENTITY_OBJECT_ID', $GITHUB_OID) | kubectl apply -f -
```

**Check:** the pipeline may deploy to dev, but not touch the monitoring namespace:

```powershell
kubectl auth can-i create deployments -n dev --as $GITHUB_OID
kubectl auth can-i delete pods -n monitoring --as $GITHUB_OID
```

The answers must be `yes` and `no`.

## 1.11 Kyverno, the gatekeeper

**Why:** scanning in the pipeline is useless if someone can start any image directly. Kyverno checks every pod at the door.

Copy the **Client ID** of `id-shopflow-kyverno` to `$KYVERNO_ID`:

```powershell
. .\my-values.ps1
helm upgrade --install kyverno kyverno --repo https://kyverno.github.io/kyverno --version 3.10.0 -n kyverno --create-namespace -f platform/security/kyverno-values.yaml --set-string "admissionController.rbac.serviceAccount.annotations.azure\.workload\.identity/client-id=$KYVERNO_ID" --wait --timeout 10m
(Get-Content -Raw platform/security/allowed-registry.yaml).Replace('YOUR_ACR', $ACR) | kubectl apply -f -
(Get-Content -Raw platform/security/signed-images.yaml).Replace('YOUR_ACR', $ACR).Replace('GITHUB_OWNER/GITHUB_REPO', $REPO) | kubectl apply -f -
```

The signature policy starts in **Audit** mode: it reports but does not block. You will switch it on in step 1.15.

**Check:** try to run an unapproved image. It must be **refused**:

```powershell
kubectl -n dev run intruder --image=nginx
```

## 1.12 Databases and secrets

**Why:** each service gets its own database and login in each environment, so a leaked dev password opens nothing in prod. That is 9 databases. A script does it because typing 9 random passwords by hand would be worse than useless.

It creates random passwords, saves each connection string in Key Vault, and runs the SQL from a temporary pod, because the database is reachable only from inside the network. Read `scripts/setup-databases.ps1` before you run it.

```powershell
. .\my-values.ps1
Set-ExecutionPolicy -Scope Process Bypass
.\scripts\setup-databases.ps1 -PostgresServer $PG -KeyVault $KV
```

It asks for the `shopadmin` password from step 1.7.

**Check:** Key Vault lists **12 secrets**, four per environment, such as `prod-orders-database-url`.

## 1.13 Connect GitHub

### Environments

Repository **Settings > Environments**. Create `dev`, `staging` and `prod`. In each, add an **environment variable** named `HOST` (replace the IP with your EXTERNAL-IP):

| Environment | HOST |
|---|---|
| dev | `dev.20.0.0.1.nip.io` |
| staging | `staging.20.0.0.1.nip.io` |
| prod | `<your label>.southindia.cloudapp.azure.com` |

`nip.io` is a free service that turns a name containing an IP address into that address.

In **prod**, tick **Required reviewers** and add yourself. In all three, set **Deployment branches** to `main` only. This matters: the environment name is what Azure trusts.

### Repository variables

**Settings > Secrets and variables > Actions > Variables**. These are names, not secrets:

| Variable | Value |
|---|---|
| `AZURE_CLIENT_ID` | Client ID of `id-shopflow-github` |
| `AZURE_TENANT_ID` | `az account show --query tenantId -o tsv` |
| `AZURE_SUBSCRIPTION_ID` | `az account show --query id -o tsv` |
| `ACR_NAME` | your registry name |
| `RESOURCE_GROUP` | `rg-shopflow` |
| `AKS_NAME` | `aks-shopflow` |
| `KEY_VAULT_NAME` | your vault name |
| `APP_CLIENT_ID` | Client ID of `id-shopflow-app` |

### Push the code

```powershell
. .\my-values.ps1
git init -b main
git add .
git status
```

Check that `my-values.ps1` and `alerts-email.yaml` are **not** listed. Then:

```powershell
git commit -m "ShopFlow platform"
git remote add origin "https://github.com/$REPO.git"
git push -u origin main
```

## 1.14 Watch the pipelines

Open the **Actions** tab.

**build** runs these checks, and any failure stops the release:

| Job | Tool | Catches |
|---|---|---|
| secret-scan | Gitleaks | Passwords committed by mistake, in the whole history |
| test | ESLint, Node tests | Broken code |
| code-scan | CodeQL | Unsafe code, such as SQL injection |
| dependency-scan | Trivy | Libraries with known holes |
| image | Docker, Trivy, Cosign | Holes in the image. Then pushes, **signs**, and attaches the ingredient list |

**release** starts by itself when the build succeeds: chart and Terraform scan (Checkov), deploy to **dev**, OWASP ZAP scan of the live dev site, deploy to **staging**, then it **waits for you**. Open the run, choose **Review deployments** and approve **prod**.

The same image moves through all three environments. It is never rebuilt, so what you tested is what you ship.

**Check:** open your prod address with `https://`. Create an account and place an order. The footer shows the version. If the browser warns about the certificate, wait 2 minutes and look at `kubectl -n prod get certificate`.

### Protect main

Now that the first push is done: **Settings > Rules > Rulesets > New branch ruleset**. Target the default branch, require a pull request, and require these status checks: `secret-scan`, `test (user-service)`, `code-scan`, `dependency-scan` and `image (user-service)`. From now on every change goes through a pull request.

## 1.15 Turn on signature enforcement

Look at the reports first:

```powershell
kubectl get policyreport -n dev
kubectl get events -n dev --field-selector reason=PolicyViolation
```

If a report shows a `signed-images` **error or failure**, read it with `kubectl describe` and fix that first (see Troubleshooting). When everything passes, change Audit to Deny:

```powershell
. .\my-values.ps1
(Get-Content -Raw platform/security/signed-images.yaml).Replace('YOUR_ACR', $ACR).Replace('GITHUB_OWNER/GITHUB_REPO', $REPO).Replace('[Audit]', '[Deny]') | kubectl apply -f -
kubectl -n dev rollout restart deployment
kubectl -n dev rollout status deployment/user-service
```

**Check:** the restart succeeds, so signed images are accepted. Now only images built by your pipeline from `main` can run.

# Practice drills

Do these before Phase 2. They are what the job, and the interview, is really about.

## Drill 1: a normal change

```powershell
git switch -c better-title
```

Change the `ShopFlow` heading in `services/frontend/src/main.jsx`, then:

```powershell
git commit -am "Change the title"
git push -u origin better-title
gh pr create --fill
```

Watch the checks, merge on GitHub, and follow the release to prod. Note the new version in the footer.

## Drill 2: manual rollback

Imagine customers complain about the new title. **Actions > rollback > Run workflow**, environment **prod**, leave the revision empty, and approve. The old title is back in about a minute. Look at the history:

```powershell
helm history shopflow -n prod
```

Every deployment is a numbered revision. Helm keeps the last 10.

## Drill 3: automatic rollback

Deploy a version that does not exist, and watch Helm undo it:

```powershell
helm upgrade shopflow helm/shopflow -n dev --reuse-values --set image.tag=does-not-exist --rollback-on-failure --wait --timeout 2m
kubectl -n dev get pods
```

The command reports a failure, but the shop never stops: old pods stay until new ones are ready (`maxUnavailable: 0`).

## Drill 4: an alert

```powershell
kubectl -n dev scale deployment product-service --replicas=0
```

After about 3 minutes you get the email **ShopflowServiceDown**. In Grafana open the **ShopFlow** dashboard and the logs panel. Then recover:

```powershell
kubectl -n dev scale deployment product-service --replicas=1
```

## Drill 4a: least privilege

Test the developer's access once the namespaces exist and the app is deployed. Use a separate settings folder so that your own sign-in is not touched:

```powershell
$env:AZURE_CONFIG_DIR = "$env:TEMP\az-dev1"
$env:KUBECONFIG = "$env:TEMP\kube-dev1"
az login --use-device-code
az aks get-credentials -g rg-shopflow -n aks-shopflow
kubelogin convert-kubeconfig -l azurecli
kubectl get pods -n dev
kubectl get pods -n prod
```

Sign in as `dev1` in a private browser window. `dev` lists the pods; `prod` answers **Forbidden**. Close this terminal afterwards to return to your own account.

## Drill 5: a leaked secret

On a new branch, add a file with a fake GitHub token: the letters `ghp_` followed by 36 random letters and digits. Open a pull request. **secret-scan** fails and the merge is blocked. Close the pull request and delete the branch.

In real life a pushed secret is already leaked: replace the secret first, clean the history second.

## Drill 6: network isolation

order-service may call product-service. user-service may not:

```powershell
kubectl -n dev exec deploy/order-service -- node -e "fetch('http://product-service:8080/healthz').then(r=>console.log(r.status))"
kubectl -n dev exec deploy/user-service -- node -e "fetch('http://product-service:8080/healthz',{signal:AbortSignal.timeout(4000)}).then(r=>console.log(r.status)).catch(()=>console.log('blocked'))"
```

## Stop for the night

```powershell
az aks stop --resource-group $RG --name $AKS
az postgres flexible-server stop --resource-group $RG --name $PG
```

This stops the node and database compute charges; disks, the load balancer and the registry still cost a little. Use `start` in place of `stop` in the morning, the database first. Azure restarts a stopped database by itself after 7 days.

# Phase 2: the same platform with Terraform

**Why:** clicking took you hours and cannot be reviewed or repeated. Code can.

## 2.1 Delete the hand-made platform

Portal: open `rg-shopflow`, **Delete resource group**, type the name. This also deletes the databases, which is fine here. It takes about 10 minutes. Wait until the group is gone.

## 2.2 A home for the state file

Terraform remembers what it created in a **state file**. Teams keep it in shared storage, which also locks it so that two people cannot change things at once.

1. Create resource group `rg-shopflow-tfstate` in South India. It is separate, so `terraform destroy` cannot delete its own memory.
2. Create a **Storage account** in it: unique name, Standard, **LRS**. Under Advanced, disable **storage account key access**.
3. Under **Data storage > Containers** add a private container named `tfstate`.
4. On the storage account's IAM page give yourself **Storage Blob Data Contributor**.

## 2.3 Fill in your settings

```powershell
Set-Location terraform
Copy-Item backend.hcl.example backend.hcl
Copy-Item terraform.tfvars.example terraform.tfvars
```

Edit both files. The subject prefix is the text from step 1.10. Then read the code, it is the same platform you clicked together:

| File | Portal steps it replaces |
|---|---|
| `network.tf` | 1.3, 1.4 |
| `main.tf` | 1.5 to 1.8 |
| `access.tf` | Group roles in 1.3a, 1.6 and 1.8 (the users and groups themselves stay in Entra ID) |
| `identities.tf` | 1.10 |

## 2.4 Plan and apply

Choose a new database admin password. It is passed through the environment and never written to the state file:

```powershell
$env:TF_VAR_postgres_admin_password = Read-Host 'Database admin password (16+ characters, mixed)'
terraform init "-backend-config=backend.hcl"
terraform plan -out main.tfplan
```

Read the plan: **43 to add, 0 to change, 0 to destroy**. Then:

```powershell
terraform apply main.tfplan
terraform output
```

It takes 15 to 20 minutes.

## 2.5 Reinstall the tools

Update `my-values.ps1` from the Terraform output (`kyverno_client_id` is `$KYVERNO_ID`, `github_object_id` is `$GITHUB_OID`). Then, from the `shopflow` folder:

```powershell
Set-Location ..
. .\my-values.ps1
Set-ExecutionPolicy -Scope Process Bypass
az aks get-credentials --resource-group $RG --name $AKS --overwrite-existing
kubelogin convert-kubeconfig -l azurecli
```

If you use email alerts, create the namespace and the `alertmanager-smtp` secret again as in step 1.9. The script then runs every other tool installation from Phase 1:

```powershell
.\scripts\install-platform.ps1 -Acr $ACR -KyvernoClientId $KYVERNO_ID -GithubObjectId $GITHUB_OID -DnsLabel $DNS -Email $EMAIL -GithubRepo $REPO
.\scripts\setup-databases.ps1 -PostgresServer $PG -KeyVault $KV
```

## 2.6 Release again

1. In GitHub update the variables that changed: `AZURE_CLIENT_ID` (`github_client_id`), `APP_CLIENT_ID`, `ACR_NAME`, `KEY_VAULT_NAME`, and the three `HOST` values the script printed.
2. The new registry is empty, so rebuild: **Actions > build**, open the latest run on `main`, **Re-run all jobs**. The release follows by itself.

**Check:** the shop works at the same prod address. Then run `terraform plan` in the `terraform` folder. **No changes** means that Azure matches your code.

**Try drift:** add a tag to the registry in the portal and run `terraform plan` again. Terraform notices, and `apply` puts it back.

# Phase 3: GitOps with Argo CD

**Why:** until now GitHub *pushed* changes into the cluster. With GitOps, a tool inside the cluster *pulls* them from Git. Git becomes the full record of what runs, and manual changes are undone.

| | Phase 1 and 2 | Phase 3 |
|---|---|---|
| Who deploys | GitHub Actions runs `helm upgrade` | Argo CD, from inside the cluster |
| Source of truth | Helm history in the cluster | The `gitops` branch |
| Manual change in the cluster | Stays until the next release | Undone automatically |
| Rollback | `helm rollback` | An earlier version is committed to Git |

## 3.1 Install Argo CD

```powershell
. .\my-values.ps1
helm upgrade --install argocd argo-cd --repo https://argoproj.github.io/argo-helm --version 10.20.14 -n argocd --create-namespace -f argocd/values.yaml --wait --timeout 10m
(Get-Content -Raw argocd/shopflow.yaml).Replace('GITHUB_OWNER/GITHUB_REPO', $REPO) | kubectl apply -f -
```

Open the web page:

```powershell
kubectl -n argocd port-forward service/argocd-server 8443:443
```

Go to <https://localhost:8443> (accept the warning; this certificate is local). User `admin`, and the password:

```powershell
[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String((kubectl -n argocd get secret argocd-initial-admin-secret -o jsonpath='{.data.password}')))
```

Three applications appear with an error, because the `gitops` branch does not exist yet. That is expected.

## 3.2 Switch the pipeline over

1. In GitHub add the repository variable `DEPLOY_MODE` with the value `argocd`.
2. **Actions > release > Run workflow**. The tag is the full 40-character SHA of your latest `main` commit (`git rev-parse origin/main` after `git fetch`).

The pipeline now writes each release to `environments/<name>/` on the `gitops` branch and waits for Argo CD to apply it. Approval for prod works as before.

**Check:** all three applications become **Synced** and **Healthy**. Argo CD now owns the releases, so remove Helm's old history to avoid confusion:

```powershell
foreach ($n in 'dev','staging','prod') { kubectl -n $n delete secret -l owner=helm }
```

## 3.3 Try it

**Self-healing.** Change something by hand and watch Argo CD undo it within seconds:

```powershell
kubectl -n dev scale deployment user-service --replicas=3
kubectl -n dev get deployment user-service --watch
```

(With Argo CD in charge, drills 3 and 4 no longer work the same way. That is the point.)

**Rollback.** Run the same **rollback** workflow. This time it commits the earlier version to Git, and Argo CD applies it.

# Clean up

Do this as soon as you finish, or the meter keeps running.

1. From the `terraform` folder. The ingress load balancer is removed together with the cluster:

```powershell
terraform destroy
```

2. In the portal delete `rg-shopflow-tfstate`.
3. **Check:** Resource groups shows neither `rg-shopflow`, `rg-shopflow-tfstate` nor any group starting with `MC_`. Look at **Cost Management > Cost analysis** the next day.
4. In Entra ID delete the users `dev1` and `view1` and the three `shopflow-` groups.
5. Delete the budget alert and the Gmail app password. Keep the GitHub repository for your portfolio, but disable the workflows (Actions, choose a workflow, **Disable workflow**).

The deleted Key Vault stays recoverable for 7 days at no charge and then disappears.

# Troubleshooting

| What you see | Cause and fix |
|---|---|
| AKS creation: quota exceeded | Wrong VM size. Use `Standard_D2as_v6`. See **Quotas** in the portal |
| `AADSTS700213` or "no matching federated identity" | The subject does not match exactly. Compare the `sub` in the error with step 1.10 |
| Pipeline: "denied" when pushing | `AcrPush` is missing for `id-shopflow-github`, or it is less than 5 minutes old |
| Pipeline: "Forbidden" in Helm | Step 1.10's deployer file has the wrong ID. It needs the **object** ID, not the client ID |
| Pod stuck in `ContainerCreating` | Secrets cannot be read. Run `kubectl -n dev describe pod <name>`. Usually a missing federated credential, a missing role or a missing secret |
| Pod runs but is not `Ready` | It cannot reach the database. Run `kubectl -n dev logs deploy/user-service`. Check the subnet range and that the server is started |
| `ImagePullBackOff` | The registry is not attached: `az aks update -g $RG -n $AKS --attach-acr $ACR` |
| No pods, `FailedCreate` event | Kyverno or pod security refused them. Run `kubectl -n dev get events` and read the message |
| Signature policy reports a credential error | The Kyverno identity: check its federated credential and `AcrPull`, then `kubectl -n kyverno rollout restart deploy kyverno-admission-controller` |
| Trivy fails the build | It found a real, fixable hole. Merge the Dependabot update or rebuild to pick up the newer base image |
| CodeQL: conflicts with default setup | Settings > Code security > CodeQL: turn default setup off. This project has its own |
| Certificate is not ready | `kubectl -n prod describe challenge`. The DNS label must point to the ingress IP and port 80 must be open |
| Key Vault: "client address is not authorized" | Your home IP changed. Update it on the vault's Networking page |
| Terraform: soft-deleted vault or name in use | Names stay reserved for a while. `terraform taint random_string.suffix` gives new ones, before anything else uses them |

# What you can say you have done

- Built a private-by-default AKS platform in the portal, then as Terraform with remote state.
- Built CI/CD in GitHub Actions with separate build and release stages, approvals, and automatic and manual rollback.
- Removed stored cloud passwords with OIDC federation and Workload Identity.
- Added security at every stage: secrets, code, dependencies, images, signatures, live site and cluster admission.
- Ran your own Prometheus, Grafana, Alertmanager and Loki, with an alert you triggered and fixed.
- Moved releases to GitOps with Argo CD.

## What a larger company would add

One cluster per environment, often in separate subscriptions. A private API server with self-hosted runners. A web application firewall in front. Availability zones (South India has none). A database standby and tested restores. A paid AKS tier with an uptime guarantee. A maintained ingress controller.
