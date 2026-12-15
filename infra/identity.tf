# Sign-in settings and the browser API key as code (ADR 0050). Both already exist (Firebase
# created them): the import blocks adopt them, so the first plan shows imports + in-place
# updates, never a create or a destroy.

locals {
  # Default Firebase Hosting domains of the project (web.app = the site, firebaseapp.com = the
  # auth handler / authDomain). Order kept as the console stores it, so import shows no reorder.
  hosting_domains = ["${var.project_id}.firebaseapp.com", "${var.project_id}.web.app"]
  auth_domains    = concat(var.auth_allow_localhost ? ["localhost"] : [], local.hosting_domains)
}

import {
  to = google_identity_platform_config.this
  id = "projects/${var.project_id}/config"
}

resource "google_identity_platform_config" "this" {
  authorized_domains = local.auth_domains

  sign_in {
    # Email/password as today. Google sign-in is a separate IdP config (defaultSupportedIdpConfigs,
    # with its OAuth secret): left to the console, this resource does not touch it.
    email {
      enabled           = true
      password_required = true
    }
    phone_number {
      enabled = false
    }
  }

  # TOTP offered, never forced: each user opts in. SMS stays off (cost, SIM swap).
  # Needs the Identity Platform upgrade (ADR 0050), hence the flag.
  dynamic "mfa" {
    for_each = var.totp_mfa ? [1] : []
    content {
      state = "ENABLED"
      provider_configs {
        state = "ENABLED"
        totp_provider_config {
          adjacent_intervals = 5
        }
      }
    }
  }

  # Sign-up quota: the API only takes a temporary override (start time + duration), so the
  # default per-IP limit applies; raise it by hand for an event, not here.

  lifecycle {
    prevent_destroy = true # the live sign-in config: a plan must never recreate it
  }

  depends_on = [google_project_service.api]
}

# Not in google provider 7.x: email enumeration protection and the password policy, set through
# the admin API (same call as the docs' curl). A changed body replaces this resource, which re-runs
# the PATCH (a provisioner runs only on create); idempotent.
resource "terraform_data" "auth_policies" {
  triggers_replace = jsonencode({
    emailPrivacyConfig = { enableImprovedEmailPrivacy = true }
    # Field names of the admin v2 Config.PasswordPolicyConfig (checked against the API on dev).
    passwordPolicyConfig = {
      passwordPolicyEnforcementState = "ENFORCE"
      forceUpgradeOnSignin           = false # older shorter passwords keep working (web test pins it); new ones need 10
      passwordPolicyVersions         = [{ customStrengthOptions = { minPasswordLength = 10 } }]
    }
  })

  provisioner "local-exec" {
    command     = <<-EOT
      curl -fsS -o /dev/null -X PATCH \
        -H "Authorization: Bearer $(gcloud auth print-access-token)" \
        -H "X-Goog-User-Project: ${var.project_id}" -H "Content-Type: application/json" \
        -d "$BODY" \
        "https://identitytoolkit.googleapis.com/admin/v2/projects/${var.project_id}/config?updateMask=emailPrivacyConfig,passwordPolicyConfig"
    EOT
    environment = { BODY = self.triggers_replace }
  }

  depends_on = [google_identity_platform_config.this]
}

import {
  to = google_apikeys_key.browser
  id = "projects/${var.project_id}/locations/global/keys/${var.browser_api_key_id}"
}

# The key shipped in the web bundle: usable only from our pages, only for what the web calls
# (firebase/auth: identitytoolkit + securetoken; firebase/app-check: firebaseappcheck).
resource "google_apikeys_key" "browser" {
  name            = var.browser_api_key_id
  display_name    = "Browser key (auto created by Firebase)"
  deletion_policy = "ABANDON" # a destroy must never break sign-in

  restrictions {
    browser_key_restrictions {
      allowed_referrers = concat(
        [for d in local.hosting_domains : "https://${d}/*"],
        var.auth_allow_localhost ? ["http://localhost:5173/*"] : [],
      )
    }
    dynamic "api_targets" {
      for_each = ["identitytoolkit.googleapis.com", "securetoken.googleapis.com", "firebaseappcheck.googleapis.com"]
      content {
        service = api_targets.value
      }
    }
  }

  lifecycle {
    prevent_destroy = true
  }
}
