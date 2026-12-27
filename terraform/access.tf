# Access for people: roles go to Entra ID groups, never to one person.
# The groups are created once in the portal (guide, step 1.3a) and survive a rebuild,
# so Terraform only looks them up.
data "azuread_group" "team" {
  for_each         = toset(["platform-admins", "developers", "viewers"])
  display_name     = "shopflow-${each.key}"
  security_enabled = true
}

resource "azurerm_role_assignment" "team" {
  for_each = {
    admins_resources = { group = "platform-admins", role = "Contributor", scope = azurerm_resource_group.main.id }
    admins_cluster   = { group = "platform-admins", role = "Azure Kubernetes Service RBAC Cluster Admin", scope = azurerm_kubernetes_cluster.main.id }
    admins_secrets   = { group = "platform-admins", role = "Key Vault Secrets Officer", scope = azurerm_key_vault.main.id }

    developers_resources = { group = "developers", role = "Reader", scope = azurerm_resource_group.main.id }
    developers_connect   = { group = "developers", role = "Azure Kubernetes Service Cluster User Role", scope = azurerm_kubernetes_cluster.main.id }
    developers_dev       = { group = "developers", role = "Azure Kubernetes Service RBAC Writer", scope = "${azurerm_kubernetes_cluster.main.id}/namespaces/dev" }
    developers_staging   = { group = "developers", role = "Azure Kubernetes Service RBAC Reader", scope = "${azurerm_kubernetes_cluster.main.id}/namespaces/staging" }

    viewers_resources = { group = "viewers", role = "Reader", scope = azurerm_resource_group.main.id }
    viewers_connect   = { group = "viewers", role = "Azure Kubernetes Service Cluster User Role", scope = azurerm_kubernetes_cluster.main.id }
    viewers_prod      = { group = "viewers", role = "Azure Kubernetes Service RBAC Reader", scope = "${azurerm_kubernetes_cluster.main.id}/namespaces/prod" }
  }
  scope                = each.value.scope
  role_definition_name = each.value.role
  principal_id         = data.azuread_group.team[each.value.group].object_id
}
