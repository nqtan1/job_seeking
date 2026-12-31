# Working hours of the worker (the largest part of the Cloud Run bill): Cloud Scheduler sets the pool to 1
# instance in the morning and to 0 in the evening. Off (null) = the pool stays as `deploy.sh up`/`down` left it.
# Daily periodic tasks must fall inside these hours: Procrastinate drops a tick more than 10 minutes late.

locals {
  worker_ticks = var.worker_hours == null || !var.deploy_run ? {} : {
    start = { cron = var.worker_hours.start, instances = 1 }
    stop  = { cron = var.worker_hours.stop, instances = 0 }
  }
  worker_schedule_on = length(local.worker_ticks) > 0 ? 1 : 0
}

resource "google_service_account" "scheduler" {
  count        = local.worker_schedule_on
  account_id   = "recruitai-scheduler"
  display_name = "RecruitAI worker hours"
  depends_on   = [google_project_service.api]
}

# This pool only, not the project.
resource "google_cloud_run_v2_worker_pool_iam_member" "scheduler" {
  count    = local.worker_schedule_on
  name     = google_cloud_run_v2_worker_pool.worker[0].name
  location = var.region
  role     = "roles/run.developer"
  member   = google_service_account.scheduler[0].member
}

# Updating a pool "acts as" its runtime identity.
resource "google_service_account_iam_member" "scheduler_acts_as_worker" {
  count              = local.worker_schedule_on
  service_account_id = google_service_account.run["worker"].name
  role               = "roles/iam.serviceAccountUser"
  member             = google_service_account.scheduler[0].member
}

resource "google_cloud_scheduler_job" "worker" {
  for_each         = local.worker_ticks
  name             = "recruitai-worker-${each.key}"
  region           = var.region
  schedule         = each.value.cron
  time_zone        = var.worker_hours.time_zone
  attempt_deadline = "60s"
  retry_config {
    retry_count          = 5
    min_backoff_duration = "10s"
  }
  http_target {
    http_method = "PATCH"
    uri         = "https://run.googleapis.com/v2/projects/${var.project_id}/locations/${var.region}/workerPools/${google_cloud_run_v2_worker_pool.worker[0].name}?updateMask=scaling.manualInstanceCount"
    headers     = { "Content-Type" = "application/json" }
    body        = base64encode(jsonencode({ scaling = { manualInstanceCount = each.value.instances } }))
    oauth_token {
      service_account_email = google_service_account.scheduler[0].email
    }
  }
  lifecycle {
    ignore_changes = [paused] # `deploy.sh down` pauses the hours, `up` resumes them
  }
  depends_on = [google_cloud_run_v2_worker_pool_iam_member.scheduler, google_service_account_iam_member.scheduler_acts_as_worker]
}
