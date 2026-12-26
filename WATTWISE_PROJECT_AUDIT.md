# WattWise — Phase 0 Project Audit

**Audit Date:** 2026-12-07  
**Repository:** `d:\3.2\iot\singlepoint\WattWise`  
**Git Branch:** `main` (head `f8cf1db`, tracking `origin/main`)

---

## 1. Existing Architecture & Component Communication

WattWise is a three-tier IoT energy monitoring system operating on a shared local network (LAN):

```
[PZEM-004T V3.0] ──UART2 (GPIO16/17)──▶ [ESP32 DevKit V1]
                                               │
                                    mDNS ("WattWise API")
                                    HTTP POST every 2s
                                               ▼
[MongoDB Atlas] ◀──── Node.js Driver ──── [Express Backend :5000]
                                               ▲
                                    HTTP GET polling (2s / 5s)
                                               │
                                    [Expo React Native App]
```

1. **Hardware → Backend**: The ESP32 discovers `"WattWise API"` (`app=wattwise-api`) via mDNS (falling back to `WATTWISE_API_BASE_URL` in `secrets.h`). Every 2 seconds (`SAMPLE_INTERVAL_MS = 2000`), it reads the PZEM-004T V3.0, posts heartbeat status to `POST /api/device/status`, and posts validated readings to `POST /api/readings` with a deduplication `sampleId` (`<bootId>-<sampleCounter>`).
2. **Backend → MongoDB Atlas**: `server.js` connects via `src/config/db.js` (using `mongodb` driver v7.9.0 and configurable DNS servers `1.1.1.1,8.8.8.8` for SRV resolution) and advertises itself via `bonjour-service`.
3. **Mobile App → Backend**: The Expo app resolves `API_BASE_URL` dynamically from `Constants.expoConfig.hostUri` (port `5000`), `EXPO_PUBLIC_API_URL`, or `http://wattwise-backend.local:5000`. Screens poll `/api/health`, `/api/device/status`, `/api/readings/latest`, `/api/readings/history`, and `/api/readings/summary`.

---

## 2. Existing Functionality & Relevant Files

### A. Hardware (`hardware/WattWiseDemo/`)
| File | Purpose |
|---|---|
| `hardware/WattWiseDemo/WattWiseDemo.ino` | Main ESP32 sketch: UART2 (`GPIO16` RX / `GPIO17` TX) PZEM-004T V3.0 polling (2s), range validation (`80–260 V`, `0–100 A`, `0–23000 W`, `0–9999.99 kWh`, `0–1 PF`, `45–65 Hz`), Wi-Fi auto-reconnect, mDNS discovery, `POST /api/device/status`, `POST /api/readings`, and USB serial JSON output. |
| `hardware/WattWiseDemo/secrets.example.h` | Template for `WATTWISE_WIFI_SSID`, `WATTWISE_WIFI_PASSWORD`, and `WATTWISE_API_BASE_URL`. |
| `hardware/WattWiseDemo/secrets.h` | Local git-ignored credentials file. |
| `HARDWARE_SETUP.md` | Wiring, Arduino IDE setup, LAN/mDNS requirements, and electrical safety notes. |

### B. Backend (`backend/`)
| File | Purpose |
|---|---|
| `backend/server.js` | Express v5 server (`PORT=5000`), CORS, Bonjour mDNS advertisement, in-memory `deviceStatus` (8s freshness TTL), readings ingestion/deduplication, latest/history queries, and cumulative kWh period summaries (`summarizeMeterPeriod`). |
| `backend/src/config/db.js` | MongoDB Atlas connection, DNS SRV override, and index creation for `users`, `sessions`, `verification_tokens`, and `readings`. |
| `backend/src/routes/authRoutes.js` | Full authentication routes (`/register`, `/login`, `/refresh`, `/logout`, `/logout-all`, `/resend-verification`, `/verify-email`, `/forgot-password`, `/reset-password`, `/me`, `/protected-test`). |
| `backend/src/middleware/authMiddleware.js` | `requireAuth` (JWT Bearer verification) and `requireVerifiedEmail`. |
| `backend/src/middleware/rateLimiter.js` | `express-rate-limit` limiters for login, register, verification resend, password reset, and token refresh. |
| `backend/src/services/tokenService.js` | JWT signing/verification (`15m` access token) and rotating refresh token sessions (`30d`, reuse detection via `familyId` and `previousHashes`). |
| `backend/src/services/emailService.js` | Nodemailer email dispatch for verification and password reset. |
| `backend/test-auth.js`, `backend/test-db.js`, `backend/tls-test.js` | Standalone test/diagnostic scripts. |

#### Existing MongoDB Collections & Schemas
1. **`readings`**: `{ deviceId, voltage, current, power, energy, powerFactor, frequency?, source ("hardware" | "legacy"), deviceConnected, pzemConnected, sampleId?, timestamp }`
   - Indexes: `(timestamp: -1, _id: -1)`, `(deviceId: 1, timestamp: -1)`, unique partial `(deviceId: 1, sampleId: 1)` where `sampleId` is string.
2. **`users`**: `{ name, email, passwordHash, providers, googleId, isEmailVerified, profile: { avatarUrl, phone }, preferences: { currency, currencySymbol, tariffRate, monthlyBudget, dailyEnergyGoal }, assignedDevice, createdAt, updatedAt }`
   - Indexes: unique `email`, sparse `googleId`.
3. **`sessions`**: `{ familyId, userId, currentHash, previousHashes, isValid, deviceInfo, ipAddress, userAgent, createdAt, updatedAt, expiresAt }`
   - Indexes: unique `currentHash`, `(familyId, isValid)`, `(userId, isValid)`, `previousHashes`, TTL on `expiresAt`.
4. **`verification_tokens`**: `{ tokenHash, userId, type, createdAt, expiresAt }`
   - Indexes: unique `(tokenHash, type)`, `(userId, type)`, TTL on `expiresAt`.

#### Existing API Endpoints
- `GET /` — API welcome message
- `GET /api/health` — Backend & MongoDB status
- `POST /api/device/status` — ESP32 heartbeat & PZEM status update
- `GET /api/device/status` — Current device status (marks disconnected if `lastSeen > 8000ms`)
- `POST /api/readings` — Save/deduplicate reading (`sampleId`)
- `GET /api/readings/latest` — Latest reading (supports `deviceId`, `source=hardware`)
- `GET /api/readings/history` — Chronological readings (supports `deviceId`, `source=hardware`, `limit` 1–500, default 50)
- `GET /api/readings/summary` — Daily and month-to-date kWh usage (`deviceId`, `timezoneOffsetMinutes`)
- `POST/GET /api/auth/*` — Authentication endpoints listed above

### C. Mobile Application (`mobile/`)
| File | Purpose |
|---|---|
| `mobile/src/app/_layout.tsx` | Root layout with `ThemeProvider`, `ProfileProvider`, splash screen, and `AppTabs`. |
| `mobile/src/app/index.tsx` | **Home/Dashboard**: 2s polling of health, device status, latest reading, and last 20 history samples; power bar chart. |
| `mobile/src/app/explore.tsx` | **Live Monitoring**: 2s polling; ESP32/PZEM connection cards, instantaneous W/V/A/kWh/Hz/PF, live power bar chart. |
| `mobile/src/app/history.tsx` | **History & Analytics**: 5s polling; cumulative meter kWh, daily/monthly consumption & BDT cost (using local tariff), sample-to-sample energy delta chart, saved measurements list. |
| `mobile/src/app/settings.tsx` | **Settings**: Local electricity tariff configuration (`AsyncStorage`), device/backend status display, link to Profile. |
| `mobile/src/app/profile.tsx` | **Profile**: Local profile editing (`ProfileContext` + `AsyncStorage`), local electricity preference fields. |
| `mobile/src/services/api.ts` | Fetch client with 8s timeout for health, device status, latest reading, history, and summary. |
| `mobile/src/services/config.ts` | Dynamic `API_BASE_URL` resolution. |
| `mobile/src/services/storage.ts` | `AsyncStorage` persistence for profile, username, and electricity tariff. |
| `mobile/src/services/types.ts` | TypeScript interfaces (`Reading`, `DeviceStatus`, `ReadingSummary`, `HealthResponse`, etc.). |

---

## 3. Python / ML Files & Dataset Audit

A recursive search across `d:\3.2\iot` (and `Downloads`, `Desktop`, `Documents` for `*wattwise*`) found **no existing Python files, Jupyter notebooks, ML models, or CSV datasets** inside the repository:
- Missing: `wattwise_raw_dataset.csv`, `wattwise_cleaned_dataset.csv`, `wattwise_feature_engineered_dataset.csv`, `wattwise_dataset_generation.ipynb`, `wattwise_eda_report.ipynb`, and any `.py` / `.pkl` / `.joblib` artifacts.

---

## 4. Git Status & Uncommitted Changes

`git status` on `d:\3.2\iot\singlepoint\WattWise` (`main` at `f8cf1db`) shows **5 modified tracked files** not yet committed:
- `backend/src/config/db.js` (+12 lines)
- `mobile/src/app/history.tsx`
- `mobile/src/app/index.tsx`
- `mobile/src/app/settings.tsx`
- `mobile/src/components/floating-tab-bar.tsx`

---

## 5. Missing Functionality (Relative to ML Appliance Identification Goal)

1. **Dataset & ML Workspace**: No `ml/` directory, Python environment, dataset files, EDA notebooks, preprocessing pipeline, or trained multi-label classification models (`bulb_on`, `fan_on`, `glue_gun_on`).
2. **Real-World Labelled Data Collection**: No workflow, backend collection, or UI/API endpoint (`POST /api/appliances/collect-label`) to record ground-truth appliance combinations alongside live 2s PZEM readings and distinguish `synthetic` vs `real_hardware` data.
3. **ML Inference Service**: No Python (FastAPI) microservice loading the trained model + preprocessing pipeline with `/predict` and `/health` endpoints and model versioning.
4. **Backend ML Integration**: No `appliance_predictions` MongoDB collection, no throttled/event-driven inference trigger on `POST /api/readings`, and no `GET /api/appliances/latest` or `GET /api/appliances/history` endpoints.
5. **Mobile Appliance UI**: No Appliance Monitoring section displaying `bulb_on`, `fan_on`, `glue_gun_on`, confidence scores, model status, or clearly labeled estimated appliance-level power breakdown.

---

## 6. Potential Integration Risks

1. **Sampling Rate Mismatch (Critical)**: Live ESP32 hardware sends readings every **2 seconds**, whereas synthetic/offline datasets often use different intervals (e.g., 1-minute or 5-minute). Blindly applying `power_lag_1m` / `5m` / `10m` features will break or misbehave during live inference unless windowing is defined in physical time or resampled consistently.
2. **Overlapping & Cyclic Appliance Signatures**: LED bulb (~5W), fan (10W–20W across speeds), and glue gun (~30W with ON/OFF heating thermostat cycles) can produce overlapping aggregate power values. Power factor, current, apparent/reactive power, and short-window temporal features are important, and a glue gun cycling OFF during a "glue_gun_on" session can confuse frame-level labels.
3. **Inference Overhead on 2s Polling**: Running synchronous HTTP inference on every 2-second `POST /api/readings` call could block or slow down reading ingestion. Inference should be asynchronous/non-blocking or throttled/triggered on change, with graceful fallback if the ML service is offline.
4. **Synthetic vs. Real-World Domain Shift**: Synthetic data cannot capture real PZEM-004T noise, mains voltage fluctuations, fan speed transients, or actual glue-gun thermal duty cycles. Synthetic and real-world data must be strictly separated by `data_source`.
5. **Uncommitted Local Changes**: Existing uncommitted edits in `db.js` and `mobile/` should be reviewed and committed as a clean Git checkpoint before Phase 2+ code changes.

---

## 7. Recommended Implementation Architecture

1. **Keep Existing Components Intact**: Leave `WattWiseDemo.ino`, existing `/api/readings*`, `/api/device/status`, `/api/auth/*`, and existing mobile screens working as-is.
2. **Add `ml/` Python Workspace**:
   - `ml/data/` (raw, cleaned, feature-engineered, and collected real-world datasets)
   - `ml/notebooks/` (EDA, model training, model evaluation)
   - `ml/src/` (reusable preprocessing/feature pipeline + FastAPI inference service)
   - `ml/artifacts/` (saved model, scaler/pipeline, metadata & version)
3. **Add Dedicated Backend Extensions**:
   - New MongoDB collections: `labelled_readings` (or `appliance_labels`) and `appliance_predictions`.
   - New routes: `backend/src/routes/applianceRoutes.js` (`/api/appliances/latest`, `/api/appliances/history`, `/api/appliances/collect-label`).
   - Non-blocking ML client service (`backend/src/services/mlService.js`) calling the FastAPI service.
4. **Extend Mobile App**:
   - Add an Appliance Monitoring section/card (and/or dedicated tab/panel) using the existing `#F5F7F2` / `#123D32` theme, clearly distinguishing **measured total power** from **estimated appliance states & confidence**.
