locals {
  tags   = { project = "shopflow", managed_by = "terraform" }
  suffix = random_string.suffix.result
}

# Registry, vault and database names must be unique across all of Azure.
resource "random_string" "suffix" {
  length  = 5
  upper   = false
  special = false
}

# ---------- Container registry
resource "azurerm_container_registry" "main" {
  name                = "acrshopflow${local.suffix}"
  resource_group_name = azurerm_resource_group.main.name
  location            = var.location
  sku                 = "Basic"
  admin_enabled       = false
  tags                = local.tags
}

# ---------- AKS
resource "azurerm_user_assigned_identity" "aks" {
  name                = "id-shopflow-aks"
  resource_group_name = azurerm_resource_group.main.name
  location            = var.location
  tags                = local.tags
}

resource "azurerm_role_assignment" "aks_network" {
  scope                = azurerm_subnet.aks.id
  role_definition_name = "Network Contributor"
  principal_id         = azurerm_user_assigned_identity.aks.principal_id
}

resource "azurerm_kubernetes_cluster" "main" {
  name                = "aks-shopflow"
  resource_group_name = azurerm_resource_group.main.name
  location            = var.location
  dns_prefix          = "shopflow"
  sku_tier            = "Free"

  local_account_disabled    = true
  oidc_issuer_enabled       = true
  workload_identity_enabled = true
  azure_policy_enabled      = false # Kyverno does this job
  automatic_upgrade_channel = "patch"
  node_os_upgrade_channel   = "NodeImage"

  default_node_pool {
    name                        = "system"
    vm_size                     = var.node_size
    vnet_subnet_id              = azurerm_subnet.aks.id
    auto_scaling_enabled        = true
    min_count                   = var.node_count.min
    max_count                   = var.node_count.max
    os_disk_size_gb             = 64
    temporary_name_for_rotation = "systemtmp"
    upgrade_settings {
      max_surge = "1"
    }
  }

  identity {
    type         = "UserAssigned"
    identity_ids = [azurerm_user_assigned_identity.aks.id]
  }

  network_profile {
    network_plugin      = "azure"
    network_plugin_mode = "overlay"
    network_data_plane  = "cilium"
    network_policy      = "cilium"
    load_balancer_sku   = "standard"
    pod_cidr            = "10.244.0.0/16"
    service_cidr        = "10.100.0.0/16"
    dns_service_ip      = "10.100.0.10"
  }

  azure_active_directory_role_based_access_control {
    azure_rbac_enabled = true
    tenant_id          = data.azurerm_client_config.me.tenant_id
  }

  key_vault_secrets_provider {
    secret_rotation_enabled = true
  }

  tags = local.tags

  lifecycle {
    ignore_changes = [default_node_pool[0].node_count]
  }

  depends_on = [azurerm_role_assignment.aks_network]
}

resource "azurerm_role_assignment" "nodes_pull" {
  scope                = azurerm_container_registry.main.id
  role_definition_name = "AcrPull"
  principal_id         = azurerm_kubernetes_cluster.main.kubelet_identity[0].object_id
}

# ---------- PostgreSQL
resource "azurerm_postgresql_flexible_server" "main" {
  name                              = "psql-shopflow-${local.suffix}"
  resource_group_name               = azurerm_resource_group.main.name
  location                          = var.location
  version                           = "17"
  sku_name                          = "B_Standard_B1ms"
  storage_mb                        = 32768
  backup_retention_days             = 7
  delegated_subnet_id               = azurerm_subnet.postgres.id
  private_dns_zone_id               = azurerm_private_dns_zone.main["postgres"].id
  public_network_access_enabled     = false
  administrator_login               = "shopadmin"
  administrator_password_wo         = var.postgres_admin_password
  administrator_password_wo_version = 1
  tags                              = local.tags

  lifecycle {
    ignore_changes = [zone]
  }

  depends_on = [azurerm_private_dns_zone_virtual_network_link.main]
}

# ---------- Key Vault
resource "azurerm_key_vault" "main" {
  name                       = "kv-shopflow-${local.suffix}"
  resource_group_name        = azurerm_resource_group.main.name
  location                   = var.location
  tenant_id                  = data.azurerm_client_config.me.tenant_id
  sku_name                   = "standard"
  rbac_authorization_enabled = true
  soft_delete_retention_days = 7
  purge_protection_enabled   = true

  network_acls {
    default_action = "Deny"
    bypass         = "AzureServices"
    ip_rules       = [var.my_ip]
  }
  tags = local.tags
}

resource "azurerm_private_endpoint" "key_vault" {
  name                = "pe-keyvault"
  resource_group_name = azurerm_resource_group.main.name
  location            = var.location
  subnet_id           = azurerm_subnet.private_endpoints.id

  private_service_connection {
    name                           = "keyvault"
    private_connection_resource_id = azurerm_key_vault.main.id
    subresource_names              = ["vault"]
    is_manual_connection           = false
  }
  private_dns_zone_group {
    name                 = "keyvault"
    private_dns_zone_ids = [azurerm_private_dns_zone.main["key_vault"].id]
  }
  tags = local.tags
}
