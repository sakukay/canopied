# Live Preview & Production Deployment Runbook (Human-Only)

**Strict Ownership Rule:** All cloud deployments, secret uploads, IAM changes, GCS uploads, and repository visibility updates are strictly human-executed. Never commit `.env` files, service account JSON keys, or files inside `backend/data/`.

Target architecture (Locked Google Stack):
- **Backend API:** Google Cloud Run in `asia-south1` (Mumbai), built from `backend/Dockerfile`.
- **GIS Reference Data:** Private Google Cloud Storage bucket (`GIS_DATA_GCS_BUCKET`) loaded into memory at startup (`backend/data/` stays git-ignored).
- **Web Frontend (PWA):** Firebase App Hosting connected to `develop` (auto-preview) and `main` (production), configured via `frontend/apphosting.yaml`.

---

## Prerequisites (Windows PowerShell 5.1)

1. Install and authenticate the Google Cloud CLI (`gcloud`) and Firebase CLI (`firebase`).
2. Confirm your GCP / Firebase project has:
   - Cloud Run, Cloud Build, Artifact Registry, Secret Manager, Cloud Storage, and Cloud Firestore (Native mode) APIs enabled.
   - A billed GCP project for the Generative Language API (`GEMINI_BILLED_TIER=true`) and a GCP Billing Budget Alert (`$5` / `$10`).
   - A Noncommercial Community Google Earth Engine project (`GEE_PROJECT_ID`) and service account key outside the repository.
   - Local GIS files already prepared in `backend/data/` via `python scripts/fetch_gis_data.py`.

Set shell variables for your session (replace placeholder values with your own):

```powershell
$PROJECT_ID = "your-gcp-project-id"
$REGION = "asia-south1"
$SERVICE_NAME = "canopied-api"
$GIS_BUCKET = "your-project-canopied-gis-private"
$RUN_SA_EMAIL = "canopied-api-runner@$PROJECT_ID.iam.gserviceaccount.com"

gcloud config set project $PROJECT_ID; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
```

Create a dedicated least-privilege runtime service account for Cloud Run (if not created yet):

```powershell
gcloud iam service-accounts create canopied-api-runner `
  --display-name="Canopied API Cloud Run Runtime"
```

---

## 1. Private GCS Bucket & GIS Upload (WDPA Licence Safe)

Only upload the minimum files needed for `STRtree` indexing (`hdx_adm/lka_admin4.geojson` or `.geojson.gz`, plus `wdpa_lka/*.zip`). Do not upload unused `lka_admin0..3.geojson` files or WDPA PDF manuals, and keep the bucket strictly private (`--public-access-prevention`).

1. Create the private bucket in `asia-south1`:

```powershell
gcloud storage buckets create "gs://$GIS_BUCKET" `
  --location=$REGION `
  --uniform-bucket-level-access `
  --public-access-prevention
```

2. Optional (recommended for faster Cloud Run cold starts): gzip `lka_admin4.geojson` (~312 MB -> ~55 MB) into a temporary directory outside the repository:

```powershell
New-Item -ItemType Directory -Force -Path "$env:TEMP\canopied-gis-upload" | Out-Null
python -c "import gzip, shutil; src = open('backend/data/hdx_adm/lka_admin4.geojson', 'rb'); dst = gzip.open(r'$env:TEMP\canopied-gis-upload\lka_admin4.geojson.gz', 'wb'); shutil.copyfileobj(src, dst); src.close(); dst.close()"
```

3. Upload the HDX ADM4 file and WDPA zip archives to the private bucket:

```powershell
gcloud storage cp "$env:TEMP\canopied-gis-upload\lka_admin4.geojson.gz" "gs://$GIS_BUCKET/hdx_adm/lka_admin4.geojson.gz"
gcloud storage cp "backend/data/wdpa_lka/*.zip" "gs://$GIS_BUCKET/wdpa_lka/"
Remove-Item "$env:TEMP\canopied-gis-upload\lka_admin4.geojson.gz" -Force
```

*(If you skip step 2, upload `backend/data/hdx_adm/lka_admin4.geojson` directly to `gs://$GIS_BUCKET/hdx_adm/lka_admin4.geojson`.)*

4. Grant read-only object access to the Cloud Run runtime service account:

```powershell
gcloud storage buckets add-iam-policy-binding "gs://$GIS_BUCKET" `
  --member="serviceAccount:$RUN_SA_EMAIL" `
  --role="roles/storage.objectViewer"
```

---

## 2. Secret Manager & Firestore IAM Setup

Store runtime credentials in Secret Manager (never in `apphosting.yaml`, Dockerfiles, or git):

1. Store the Gemini API key (read from a local prompt or temp file outside the repo, never echoed):

```powershell
$gemKeyFile = "C:\path\outside\repo\gemini-api-key.txt"
gcloud secrets create gemini-api-key --replication-policy="automatic"
gcloud secrets versions add gemini-api-key --data-file="$gemKeyFile"
```

2. Store the GEE service account JSON key (outside the repo):

```powershell
$geeKeyFile = "C:\path\outside\repo\gee-sa-key.json"
gcloud secrets create gee-sa-key --replication-policy="automatic"
gcloud secrets versions add gee-sa-key --data-file="$geeKeyFile"
```

3. Grant Secret Manager access and Firestore read/write access to the Cloud Run service account:

```powershell
gcloud secrets add-iam-policy-binding gemini-api-key `
  --member="serviceAccount:$RUN_SA_EMAIL" `
  --role="roles/secretmanager.secretAccessor"

gcloud secrets add-iam-policy-binding gee-sa-key `
  --member="serviceAccount:$RUN_SA_EMAIL" `
  --role="roles/secretmanager.secretAccessor"

gcloud projects add-iam-policy-binding $PROJECT_ID `
  --member="serviceAccount:$RUN_SA_EMAIL" `
  --role="roles/datastore.user"
```

---

## 3. Cloud Run Backend Rollout (`asia-south1`)

Set the model IDs and project metadata from your local config before running the deploy command:

```powershell
$GEMINI_VISION_MODEL = "replace-with-vision-model-id"
$GEMINI_EXPLAINER_MODEL = "replace-with-explainer-model-id"
$GEMINI_ATLAS_MODEL = "replace-with-atlas-model-id"
$GEE_PROJECT_ID = "your-gee-project-id"
$GEE_SA_EMAIL = "your-gee-sa@your-project.iam.gserviceaccount.com"
$FIREBASE_PROJECT_ID = $PROJECT_ID
$PREVIEW_ORIGIN = "http://localhost:3000"
```

Deploy the preview container (`--min-instances 0`, `--max-instances 2` during Day 1-2 preview):

```powershell
gcloud run deploy $SERVICE_NAME `
  --source backend `
  --region $REGION `
  --service-account $RUN_SA_EMAIL `
  --allow-unauthenticated `
  --memory 2Gi `
  --cpu 2 `
  --cpu-boost `
  --timeout 300 `
  --concurrency 20 `
  --min-instances 0 `
  --max-instances 2 `
  --set-env-vars "ENVIRONMENT=staging,AUTH_MODE=firebase,ACTIVE_RULE_PACK=EUDR_SL_RUBBER_2026,APP_NAME=Canopied,ASSISTANT_NAME=Atlas,GEMINI_BILLED_TIER=true,DAILY_GEMINI_CAP=200,SATELLITE_PROVIDER=gee,GIS_DATA_GCS_BUCKET=$GIS_BUCKET,GEMINI_VISION_MODEL=$GEMINI_VISION_MODEL,GEMINI_EXPLAINER_MODEL=$GEMINI_EXPLAINER_MODEL,GEMINI_ATLAS_MODEL=$GEMINI_ATLAS_MODEL,GEE_PROJECT_ID=$GEE_PROJECT_ID,GEE_SERVICE_ACCOUNT_EMAIL=$GEE_SA_EMAIL,GEE_SERVICE_ACCOUNT_KEY_PATH=/secrets/gee/key.json,FIREBASE_PROJECT_ID=$FIREBASE_PROJECT_ID,CORS_ORIGINS=$PREVIEW_ORIGIN" `
  --set-secrets "GEMINI_API_KEY=gemini-api-key:latest,/secrets/gee/key.json=gee-sa-key:latest"
```

Verify the live Cloud Run URL and confirm `firestore_ok: true` and `gis_loaded: true`:

```powershell
$SERVICE_URL = (gcloud run services describe $SERVICE_NAME --region $REGION --format "value(status.url)").Trim()
Write-Output "Cloud Run URL: $SERVICE_URL"
Invoke-RestMethod -Uri "$SERVICE_URL/api/v1/health" -Method Get
```

### Final Evaluation Window Scaling (Before Judging Window)

Before final evaluation, keep 1 warm instance ready (`--min-instances 1 --max-instances 2`) and switch `ENVIRONMENT=production`:

```powershell
gcloud run services update $SERVICE_NAME `
  --region $REGION `
  --min-instances 1 `
  --max-instances 2 `
  --update-env-vars "ENVIRONMENT=production,AUTH_MODE=firebase"
```

---

## 4. Firebase App Hosting Setup (`develop` Auto-Preview)

1. In the Firebase Console, open **App Hosting** and connect this GitHub repository:
   - **App root directory:** `frontend`
   - **Live branch for preview backend:** `develop` (create a second App Hosting backend or promote `main` for production)
   - App Hosting reads `frontend/apphosting.yaml` automatically (`minInstances: 0`, `maxInstances: 2`).
2. Edit `frontend/apphosting.yaml` (or configure environment overrides in App Hosting) to replace:
   - `NEXT_PUBLIC_API_BASE_URL` -> `$SERVICE_URL/api/v1`
   - Once Issue #9 (Firebase Auth) is merged, populate `NEXT_PUBLIC_FIREBASE_API_KEY`, `NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN`, `NEXT_PUBLIC_FIREBASE_PROJECT_ID`, and `NEXT_PUBLIC_FIREBASE_APP_ID`.
3. Push to `develop` (via PR) or trigger a rollout in Firebase App Hosting to obtain your live `https://<app-hosting-host>.hosted.app` URL.
4. In **Firebase Console -> Authentication -> Settings -> Authorized domains**, add the live App Hosting hostname so sign-in works for reviewers.

---

## 5. Update Cloud Run CORS (`CORS_ORIGINS` / `CORS_ALLOW_ORIGINS`)

Once you have the exact Firebase App Hosting HTTPS URL, lock Cloud Run CORS to that origin (and never use `*`):

```powershell
$APP_HOSTING_ORIGIN = "https://your-app-hosting-domain.hosted.app"
gcloud run services update $SERVICE_NAME `
  --region $REGION `
  --update-env-vars "^@^CORS_ORIGINS=$APP_HOSTING_ORIGIN,http://localhost:3000"
```

*(Note: Backend settings accept both `CORS_ORIGINS` and `CORS_ALLOW_ORIGINS`. Use `^@^` delimiter in `gcloud` whenever the value contains commas.)*

---

## 6. Pre-Submission Cost & Security Checklist

- Confirm GCP Billing Budget Alerts (`$5` / `$10`) are active and `DAILY_GEMINI_CAP=200` is enforced.
- Restrict the Gemini API key in Google Cloud Credentials to the **Generative Language API** only.
- Restrict the public Firebase Web API key to your App Hosting HTTP referrers and `http://localhost:3000/*`.
- Confirm `AUTH_MODE=firebase` in staging/production (`AUTH_MODE=test` raises a startup error when `ENVIRONMENT=production`).
- Confirm `git ls-files backend/data` returns only `backend/data/README.md`.
- Confirm Cloud Run health check returns `"status": "ok"`, `"firestore_ok": true`, `"gis_loaded": true`.
