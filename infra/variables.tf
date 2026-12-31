variable "project_id" {
  type = string
}

variable "env" {
  type        = string
  description = "dev or prod. Prod is plan-only until the owner applies it."
  validation {
    condition     = contains(["dev", "prod"], var.env)
    error_message = "env must be dev or prod."
  }
}

variable "region" {
  type    = string
  default = "europe-west9"
}

variable "billing_account" {
  type        = string
  description = "Billing account id (XXXXXX-XXXXXX-XXXXXX)."
}

variable "budget_amount_eur" {
  type = number
}

variable "sql_tier" {
  type    = string
  default = "db-f1-micro"
}

variable "llm_backend" {
  type    = string
  default = "vertex"
}

variable "llm_model" {
  type    = string
  default = "gemini-3.5-flash"
}

variable "llm_location" {
  type    = string
  default = "eu"
}

variable "tmp_ttl_days" {
  type        = number
  default     = 7
  description = "Lifecycle TTL of the tmp/ prefix (letter previews). 1 in dev to test the rule quickly."
}

variable "github_repo" {
  type        = string
  description = "owner/name allowed to deploy through Workload Identity Federation."
}

variable "alert_email" {
  type        = string
  description = "Where Cloud Monitoring alerts go."
}

variable "deploy_run" {
  type        = bool
  default     = false
  description = "Create the Cloud Run resources. Needs images pushed and all secrets holding a version, so enable it in a second apply."
}

variable "api_min_instances" {
  type        = number
  default     = 0
  description = "Warm API instances. 0 = a request after ~15 idle minutes waits for a cold start (~14 s). Set 1 in prod (about 8 EUR/month with request-based CPU)."
}

variable "api_max_instances" {
  type        = number
  default     = 3
  description = "Upper bound on API instances, and on tools instances: also the cost ceiling under an unauthenticated flood. The database budget is in infra/README.md, \"Capacity\"."
}

variable "sql_max_connections" {
  type        = number
  default     = null
  description = "Postgres max_connections. Null: Cloud SQL picks it from the memory (25 on db-f1-micro). Free, but each connection takes a few MB; changing it restarts the database."
}

variable "sql_connections_alert" {
  type        = number
  default     = 50
  description = "E-mail when one database holds more connections than this. Keep it under max_connections (infra/README.md, \"Capacity\"); the default suits 70."
}

variable "sentry_dsn" {
  description = "Sentry DSN of the backend project (ADR 0040). Not a secret: it only allows sending events. Empty = off."
  type        = string
  default     = ""
}

variable "sql_availability" {
  description = "ZONAL (dev) or REGIONAL: a standby in a second zone with automatic failover (prod, ADR 0041)."
  type        = string
  default     = "ZONAL"
  validation {
    condition     = contains(["ZONAL", "REGIONAL"], var.sql_availability)
    error_message = "sql_availability must be ZONAL or REGIONAL."
  }
}

variable "browser_api_key_id" {
  type        = string
  description = "Id (uid) of the browser API key Firebase auto-created: `gcloud services api-keys list`. Imported by identity.tf, never recreated."
}

variable "auth_allow_localhost" {
  type        = bool
  default     = false
  description = "Let localhost sign in and use the browser key (dev only: a local web against the real project)."
}

variable "totp_mfa" {
  type        = bool
  default     = false
  description = "Offer TOTP as an opt-in second factor. Needs the project upgraded to Firebase Auth with Identity Platform first (ADR 0050)."
}

variable "ai_high_limit_emails" {
  description = "Verified e-mails with higher AI limits (ADR 0068). Personal data: set it in your *.tfvars, never in git."
  type        = list(string)
  default     = []
}

variable "connection_secrets_ready" {
  description = "Set true after adding a value to the Google OAuth and Telegram secrets (infra/README.md \"Connections\"): mounts them on the api, worker and tools. False: people use keys typed in the app."
  type        = bool
  default     = false
}

variable "shopping_secrets_ready" {
  description = "Set true after adding a value to the SerpApi and Accesstrade secrets (ADR 0085): mounts them on the api, worker and tools. False: people use keys typed in the app."
  type        = bool
  default     = false
}

variable "deploy_rag" {
  description = "Create the library's GraphRAG service (rag.tf, ADR 0078) and start building its index. Needs its image pushed and ./create_extensions.sh run; see infra/README.md."
  type        = bool
  default     = false
}

variable "rag_search" {
  description = "Agents read the library through the GraphRAG service. False: the index is built, agents keep the old search, so both can be compared (backend/scripts/knowledge_eval.py)."
  type        = bool
  default     = false
}

variable "rag_model_servers" {
  description = "OpenAI-compatible base URLs a person may choose for their own model. Their papers are then sent there: list only servers you accept. Empty = not offered."
  type        = list(string)
  default     = []
}

variable "canary_secret_id" {
  description = "Name of a decoy secret nothing uses; reading it e-mails alert_email. Pick a tempting name and keep it out of git. Empty = off."
  type        = string
  default     = ""
}

variable "worker_hours" {
  description = "When the worker runs (two cron lines and an IANA time zone). Null = always. Keep 09:00-19:00 UTC inside: the daily tasks run then."
  type        = object({ start = string, stop = string, time_zone = string })
  default     = null
}
