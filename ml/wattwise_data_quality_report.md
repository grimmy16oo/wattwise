# WattWise — Phase 1: Data Quality & EDA Report

**Source Files Audited (Preserved Unmodified):**
- `c:\Users\Susmita\Downloads\wattwise_raw_dataset.csv` (`20,160` rows × `13` columns)
- `c:\Users\Susmita\Downloads\wattwise_featured_dataset.csv` (`20,150` rows × `35` columns)

**Companion Notebook:** [wattwise_eda_report.ipynb](file:///d:/3.2/iot/singlepoint/WattWise/ml/notebooks/wattwise_eda_report.ipynb)

---

## 1. Dataset Overview & Integrity

| Check | `wattwise_raw_dataset.csv` | `wattwise_featured_dataset.csv` |
|---|---:|---:|
| Rows × Columns | 20,160 × 13 | 20,150 × 35 |
| Time Span | `2026-11-01 00:00:00` → `2026-11-14 23:59:00` | `2026-11-01 00:10:00` → `2026-11-14 23:59:00` |
| Sampling Interval | Uniform **1 minute** (20,159 diffs of `00:01:00`) | Uniform **1 minute** (first 10 rows dropped) |
| Missing Values | 0 | 0 |
| Exact Duplicate Rows | 0 | 0 |
| Monotonic Timestamps | Yes | Yes |

> **Important Note on Data Provenance:** Both datasets are **synthetic demonstration datasets** at 1-minute resolution, whereas the ESP32 + PZEM-004T hardware publishes readings every **2 seconds**.

---

## 2. Electrical Consistency Checks (Raw Dataset)

- **Active vs. Apparent Power × PF** (`|power_w - voltage_v * current_a * power_factor|`):
  - Mean absolute difference: `0.00666 W`, 99th percentile: `0.02197 W`, Max: `0.03798 W` (consistent with rounding).
- **Physical Bound** (`power_w <= voltage_v * current_a`):
  - `0` rows violate `P > V * I + 0.05`.
- **Voltage Range**: `222.00 V` to `236.25 V` (mean `229.51 V`, std `1.86 V`).
- **Frequency Range**: `49.83 Hz` to `50.17 Hz` (mean `50.00 Hz`, std `0.04 Hz`).
- **Cumulative Energy (`energy_kwh`)**:
  - Strictly monotonically increasing (`0.000012` → `4.363101 kWh`).
  - Step increment matches `power_w / 60000` within `1.0e-6 kWh` max error.

---

## 3. Target & Appliance-State Distribution

### Individual Multi-Label Targets (20,160 rows)
| Target | ON (`1`) Count | ON (%) | OFF (`0`) Count |
|---|---:|---:|---:|
| `bulb_on` | 8,801 | 43.66% | 11,359 |
| `fan_on` | 11,370 | 56.40% | 8,790 |
| `glue_gun_on` | **1,848** | **9.17%** | 18,312 |

### 9-State Combination Breakdown (`appliance_state`)
| `appliance_state` | `bulb_on` | `fan_on` | `glue_gun_on` | Rows | Mean Power (W) | Min–Max Power (W) | Mean PF |
|---|---:|---:|---:|---:|---:|---:|---:|
| `All_OFF_Standby` | 0 | 0 | 0 | 4,032 | 0.903 | 0.46 – 1.33 | 0.700 |
| `Bulb_ON` | 1 | 0 | 0 | 4,227 | 5.897 | 5.37 – 6.48 | 0.943 |
| `Fan_10W_ON` | 0 | 1 | 0 | 2,671 | 10.907 | 9.71 – 12.21 | 0.852 |
| `Fan_20W_ON` | 0 | 1 | 0 | 3,145 | 20.889 | 18.60 – 23.71 | 0.858 |
| `Bulb_Fan` | 1 | 1 | 0 | 4,237 | 20.519 | 14.43 – 28.01 | 0.890 |
| `GlueGun_ON` | 0 | 0 | 1 | 430 | 16.226 | 1.91 – 34.16 | 0.873 |
| `Fan_GlueGun` | 0 | 1 | 1 | 1,081 | 31.957 | 11.62 – 55.09 | 0.901 |
| `Bulb_Fan_GlueGun` | 1 | 1 | 1 | 236 | 32.859 | 16.76 – 57.07 | 0.924 |
| `Bulb_GlueGun` | 1 | 0 | 1 | 101 | 21.519 | 7.28 – 38.03 | 0.949 |

### Key Physical Ambiguities & Imbalance
1. **Severe combination & class imbalance**: `glue_gun_on` is positive in only **9.17%** of rows, and `Bulb_GlueGun` (`101` rows, 0.50%) and `Bulb_Fan_GlueGun` (`236` rows, 1.17%) are rare.
2. **`Fan_20W_ON` vs `Bulb_Fan` overlap**: Both average ~20.5–20.9 W (`18.60–23.71 W` vs `14.43–28.01 W`). `power_factor` (`0.858` vs `0.890`) helps partially separate them, but single-frame wattage alone cannot.
3. **Glue Gun Heating Cycle**: Across `52` glue gun sessions (duration `15–62` min, mean `35.5` min), `glue_gun_power_w` is strongly bimodal: ~`28–34 W` when actively heating, and ~`1.0–3.0 W` (median across all `glue_gun_on=1` rows is `2.935 W`) during thermostat idle phases. During idle phases, aggregate power mimics `All_OFF_Standby`, `Bulb_ON`, or `Fan_10W_ON`.

---

## 4. Critical Audit of `wattwise_featured_dataset.csv`

Inspection of `wattwise_featured_dataset.csv` uncovered **severe target leakage and deployment-mismatch issues** that would produce artificially inflated offline accuracy and fail in production:

1. **Direct Target Leakage Columns (MUST EXCLUDE from model inputs):**
   - `total_active_appliances` and `appliance_count` — both equal `bulb_on + fan_on + glue_gun_on` on 100% of rows.
   - `bulb_power_estimated` — equals `5.0 * bulb_on` on 100% of rows.
   - `fan_power_estimated` — identical to ground-truth `fan_rated_power_w` on 100% of rows.
   - `glue_gun_power_estimated` — identical to ground-truth `glue_gun_power_w` on 100% of rows.
   - `fan_rated_power_w`, `glue_gun_power_w`, and `appliance_state` — ground-truth label metadata still present in the file.
2. **Sequence/Counter Leakage:**
   - `energy_kwh` increases monotonically over the 14 days; feeding raw `energy_kwh` lets tree models memorize time-of-dataset rather than electrical signatures.
3. **Sampling-Rate & Redundancy Issues:**
   - `estimated_energy_consumption` and `energy_increment_kwh` are near-duplicates (max diff `1.0e-6`) computed as `power_w / 60000`, which assumes **1-minute** intervals and breaks on **2-second** ESP32 readings.
   - `power_lag_1m`, `power_lag_5m`, `power_lag_10m`, `power_rolling_mean_5m`, `power_rolling_mean_10m`, `power_rolling_std_5m`, and `power_change` are row-index shifts (`1, 5, 10` rows) assuming 1-minute spacing. On 2-second live data, a 1-row lag is 2 seconds, not 1 minute.
4. **Calendar Convention Note:**
   - `is_weekend` is `1` for `day_of_week` `4` and `5` (Friday and Saturday, matching Bangladesh's weekend) and `0` for `6` (Sunday). This should be documented explicitly if calendar features are used.

---

## 5. Recommendations for Phase 2 (Preprocessing & Feature Pipeline)

1. Build a clean Python preprocessing pipeline directly from `wattwise_raw_dataset.csv` (ignoring the leaky columns in `wattwise_featured_dataset.csv`).
2. Strictly exclude `energy_kwh`, `fan_rated_power_w`, `glue_gun_power_w`, `appliance_state`, and all `*_estimated` / `appliance_count` columns from `X`.
3. Define temporal/rolling features by **elapsed time** (e.g., time-based rolling windows or explicit sampling-rate rescaling) so the exact same feature logic works on both 1-minute training data and 2-second live ESP32 data.
