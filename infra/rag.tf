# The library's GraphRAG service (ADR 0078): its own image, account, database (on the same instance) and
# migrate job. Its account reaches its own database and the models, nothing else of the app.

locals {
  # Deterministic Cloud Run URL, like tools_base. Never rename recruitai-rag.
  rag_base = "https://recruitai-rag-${data.google_project.this.number}.${var.region}.run.app"
  rag_db   = "recruitai_rag" # also in create_extensions.sh
  rag_env = {
    ENV                  = var.env
    DATABASE_URL         = "postgresql://${google_sql_database_instance.main.private_ip_address}/${local.rag_db}?sslmode=require"
    DB_IAM_AUTH          = "true" # no password anywhere: each account logs in with its token
    GOOGLE_CLOUD_PROJECT = var.project_id
    GOOGLE_LOCATION      = var.llm_location
    AUDIENCE             = local.rag_base
    CALLERS              = join(",", [for k in local.runners : google_service_account.run[k].email])
    MODEL_ORIGINS        = join(",", [for u in var.rag_model_servers : regex("^https?://[^/]+", u)])
  }
  rag_db_user = trimsuffix(google_service_account.rag.email, ".gserviceaccount.com")
}

resource "google_service_account" "rag" {
  account_id   = "recruitai-rag"
  display_name = "RecruitAI rag"
  depends_on   = [google_project_service.api]
}

resource "google_sql_database" "rag" {
  name     = local.rag_db
  instance = google_sql_database_instance.main.name
}

resource "google_sql_user" "rag" {
  name     = local.rag_db_user
  instance = google_sql_database_instance.main.name
  type     = "CLOUD_IAM_SERVICE_ACCOUNT"
}

resource "google_project_iam_member" "rag" {
  for_each = toset([
    "roles/cloudsql.instanceUser",
    "roles/aiplatform.user",
    "roles/discoveryengine.viewer", # holds discoveryengine.rankingConfigs.rank
  ])
  project = var.project_id
  role    = each.key
  member  = google_service_account.rag.member
}

resource "google_service_account_iam_member" "deploy_acts_as_rag" {
  service_account_id = google_service_account.rag.name
  role               = "roles/iam.serviceAccountUser"
  member             = google_service_account.deploy.member
}

resource "google_cloud_run_v2_service" "rag" {
  count               = var.deploy_rag ? 1 : 0
  name                = "recruitai-rag"
  location            = var.region
  ingress             = "INGRESS_TRAFFIC_ALL" # reached via run.app; the invoker role is the gate
  deletion_protection = false
  labels              = local.labels
  custom_audiences    = [local.rag_base]

  template {
    service_account = google_service_account.rag.email
    timeout         = "180s" # one slice of indexing (the app waits 170 s)
    scaling {
      min_instance_count = 0
      max_instance_count = 2 # x 4 connections each: the smallest database has 25 in all
    }
    vpc_access {
      egress = "PRIVATE_RANGES_ONLY"
      network_interfaces {
        network    = google_compute_network.main.id
        subnetwork = google_compute_subnetwork.run.id
      }
    }
    containers {
      image = "${local.image}/rag:latest"
      ports {
        container_port = 8000
      }
      resources {
        limits            = { cpu = "1", memory = "512Mi" }
        cpu_idle          = true
        startup_cpu_boost = true
      }
      startup_probe {
        period_seconds    = 1
        timeout_seconds   = 1
        failure_threshold = 60
        http_get {
          path = "/health"
        }
      }
      dynamic "env" {
        for_each = merge(local.rag_env, { DB_IAM_USER = local.rag_db_user })
        content {
          name  = env.key
          value = env.value
        }
      }
    }
  }
  lifecycle {
    ignore_changes = [template[0].containers[0].image, client, client_version]
  }
  depends_on = [google_sql_database.rag, google_sql_user.rag, google_project_iam_member.rag]
}

resource "google_cloud_run_v2_service_iam_member" "rag_invoker" {
  for_each = var.deploy_rag ? local.runners : toset([])
  name     = google_cloud_run_v2_service.rag[0].name
  location = var.region
  role     = "roles/run.invoker"
  member   = google_service_account.run[each.key].member
}

# Its schema, run by the app's migrate account before each roll-out (CD, deploy.sh).
resource "google_cloud_run_v2_job" "rag_migrate" {
  count               = var.deploy_rag ? 1 : 0
  name                = "recruitai-rag-migrate"
  location            = var.region
  deletion_protection = false
  labels              = local.labels

  template {
    template {
      service_account = google_service_account.migrate.email
      max_retries     = 0
      vpc_access {
        egress = "PRIVATE_RANGES_ONLY"
        network_interfaces {
          network    = google_compute_network.main.id
          subnetwork = google_compute_subnetwork.run.id
        }
      }
      containers {
        image   = "${local.image}/rag:latest"
        command = ["python", "-m", "rag.db"]
        dynamic "env" {
          for_each = merge(local.rag_env, {
            DB_IAM_USER  = local.db_user["migrate"]
            DB_APP_ROLES = local.rag_db_user
          })
          content {
            name  = env.key
            value = env.value
          }
        }
      }
    }
  }
  lifecycle {
    ignore_changes = [template[0].template[0].containers[0].image, client, client_version]
  }
  depends_on = [google_sql_database.rag, google_sql_user.rag]
}
