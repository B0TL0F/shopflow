# Three identities, each with only the access it needs. None of them has a password.
resource "azurerm_user_assigned_identity" "main" {
  for_each            = toset(["app", "kyverno", "github"])
  name                = "id-shopflow-${each.key}"
  resource_group_name = azurerm_resource_group.main.name
  location            = var.location
  tags                = local.tags
}

# Who may act as each identity
resource "azurerm_federated_identity_credential" "main" {
  for_each = merge(
    { for env in ["dev", "staging", "prod"] : "app-${env}" => {
      identity = "app"
      issuer   = azurerm_kubernetes_cluster.main.oidc_issuer_url
      subject  = "system:serviceaccount:${env}:shopflow-api"
    } },
    { "kyverno" = {
      identity = "kyverno"
      issuer   = azurerm_kubernetes_cluster.main.oidc_issuer_url
      subject  = "system:serviceaccount:kyverno:kyverno-admission-controller"
    } },
    { "github-main" = {
      identity = "github"
      issuer   = "https://token.actions.githubusercontent.com"
      subject  = "${var.github_subject_prefix}:ref:refs/heads/main"
    } },
    { for env in ["dev", "staging", "prod"] : "github-${env}" => {
      identity = "github"
      issuer   = "https://token.actions.githubusercontent.com"
      subject  = "${var.github_subject_prefix}:environment:${env}"
    } },
  )
  name      = each.key
  parent_id = azurerm_user_assigned_identity.main[each.value.identity].id
  audience  = ["api://AzureADTokenExchange"]
  issuer    = each.value.issuer
  subject   = each.value.subject
}

# What each identity may do
resource "azurerm_role_assignment" "identities" {
  for_each = {
    app_secrets    = { identity = "app", role = "Key Vault Secrets User", scope = azurerm_key_vault.main.id }
    kyverno_pull   = { identity = "kyverno", role = "AcrPull", scope = azurerm_container_registry.main.id }
    github_push    = { identity = "github", role = "AcrPush", scope = azurerm_container_registry.main.id }
    github_cluster = { identity = "github", role = "Azure Kubernetes Service Cluster User Role", scope = azurerm_kubernetes_cluster.main.id }
  }
  scope                = each.value.scope
  role_definition_name = each.value.role
  principal_id         = azurerm_user_assigned_identity.main[each.value.identity].principal_id
}
