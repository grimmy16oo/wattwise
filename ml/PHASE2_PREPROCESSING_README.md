# WattWise — Phase 2: Data Preprocessing & Feature Engineering

## Files
- `ml/src/features.py` — Sampling-rate-aware feature engineering (`engineer_features`) and canonical `FEATURE_COLUMNS` (19 features).
- `ml/src/preprocessing.py` — Chronological splitting (`chronological_split`), `SimpleImputer(median) + StandardScaler` pipeline (`build_preprocessor`), and `prepare_datasets`.
- `ml/tests/test_preprocessing.py` — Unit & integration tests covering leakage prevention, 1-minute vs. 2-second sampling compatibility, cold-start handling, and end-to-end execution.

## Feature Set (`FEATURE_COLUMNS`, 19 features)
1. **Electrical (8):** `voltage_v`, `current_a`, `power_w`, `frequency_hz`, `power_factor`, `apparent_power_va`, `reactive_power_var`, `power_per_voltage`
2. **Calendar / Time (4):** `hour`, `minute`, `day_of_week`, `is_weekend` (`is_weekend=1` for Friday `4` and Saturday `5`)
3. **Time-Based Historical (7):** `power_lag_1m`, `power_lag_5m`, `power_lag_10m`, `power_rolling_mean_5m`, `power_rolling_mean_10m`, `power_rolling_std_5m`, `power_change_1m`

## Sampling-Rate Compatibility (1-min Training vs. 2-sec Live Hardware)
- Instead of row-index shifts (`shift(1)`, `rolling(5)`), all historical features use `DatetimeIndex` time windows (`rolling("5min")`, `rolling("10min")`) and `pd.merge_asof` timestamp lookups (`1min`, `5min`, `10min` backward with `90s` tolerance).
- **Cold-start handling:** If a live 2-second buffer has `< 10` minutes of history, `rolling(..., min_periods=1)` uses available samples and `SimpleImputer(strategy="median")` (fit on `X_train` only) safely fills missing lag values.

## Leakage Prevention
- Explicitly excludes `energy_kwh`, `fan_rated_power_w`, `glue_gun_power_w`, `appliance_state`, `total_active_appliances`, `appliance_count`, and all `*_estimated` / `energy_increment_kwh` columns.
- `SimpleImputer` and `StandardScaler` are fit **only** on the chronological training split (`70%` train / `15%` val / `15%` test).
