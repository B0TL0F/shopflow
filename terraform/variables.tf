variable "subscription_id" {
  type        = string
  description = "Azure subscription ID"
}

variable "location" {
  type    = string
  default = "southindia"
}

variable "github_subject_prefix" {
  type        = string
  description = "Start of the GitHub OIDC subject. New repositories: repo:OWNER@OWNER_ID/REPO@REPO_ID. Printed by scripts/github-subject.ps1."
  validation {
    condition     = can(regex("^repo:[^/:]+/[^/:]+$", var.github_subject_prefix))
    error_message = "Expected repo:OWNER@ID/REPO@ID with nothing after the repository."
  }
}

variable "my_ip" {
  type        = string
  description = "Your public IPv4 address. Only it may reach Key Vault from the internet."
}

variable "node_size" {
  type        = string
  default     = "Standard_D2as_v6"
  description = "2 vCPU, 8 GB. Check quota for the family in your region first."
}

variable "node_count" {
  type        = object({ min = number, max = number })
  default     = { min = 2, max = 3 }
  description = "Autoscaler limits. Three nodes use 6 vCPUs."
}

variable "postgres_admin_password" {
  type        = string
  ephemeral   = true
  sensitive   = true
  description = "Passed as TF_VAR_postgres_admin_password. Never written to state."
  validation {
    condition     = length(var.postgres_admin_password) >= 16
    error_message = "Use at least 16 characters."
  }
}
