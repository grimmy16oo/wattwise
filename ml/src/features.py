"""
WattWise Phase 2: Sampling-Rate-Aware Feature Engineering

Engineers non-leaky electrical, calendar, and time-based historical features
from raw PZEM-004T readings. Designed to produce identical feature semantics on:
  - 1-minute synthetic training data (wattwise_raw_dataset.csv)
  - 2-second live ESP32 hardware readings (WattWiseDemo.ino)
"""

from __future__ import annotations

import numpy as np
import pandas as pd

# Required raw sensor inputs (no ground-truth labels or cumulative energy counter)
RAW_SENSOR_COLUMNS: list[str] = [
    "timestamp",
    "voltage_v",
    "current_a",
    "power_w",
    "frequency_hz",
    "power_factor",
]

# Multi-label classification targets
TARGET_COLUMNS: list[str] = [
    "bulb_on",
    "fan_on",
    "glue_gun_on",
]

# Columns that must NEVER enter X (targets, metadata, or cumulative counter)
FORBIDDEN_COLUMNS: set[str] = {
    "bulb_on",
    "fan_on",
    "glue_gun_on",
    "fan_rated_power_w",
    "glue_gun_power_w",
    "appliance_state",
    "energy_kwh",
    "total_active_appliances",
    "appliance_count",
    "bulb_power_estimated",
    "fan_power_estimated",
    "glue_gun_power_estimated",
    "estimated_energy_consumption",
    "energy_increment_kwh",
}

ELECTRICAL_FEATURES: list[str] = [
    "voltage_v",
    "current_a",
    "power_w",
    "frequency_hz",
    "power_factor",
    "apparent_power_va",
    "reactive_power_var",
    "power_per_voltage",
]

TIME_FEATURES: list[str] = [
    "hour",
    "minute",
    "day_of_week",
    "is_weekend",
]

TEMPORAL_FEATURES: list[str] = [
    "power_lag_1m",
    "power_lag_5m",
    "power_lag_10m",
    "power_rolling_mean_5m",
    "power_rolling_mean_10m",
    "power_rolling_std_5m",
    "power_change_1m",
]

# Canonical ordered feature list used across training and inference
FEATURE_COLUMNS: list[str] = (
    ELECTRICAL_FEATURES + TIME_FEATURES + TEMPORAL_FEATURES
)


def _lookup_time_lag(
    timestamps: pd.Series,
    values: pd.Series,
    lag: pd.Timedelta,
    tolerance: pd.Timedelta,
) -> pd.Series:
    """
    Look up the reading closest to (timestamp - lag) at or before that target time.
    Works regardless of whether the underlying stream is 1-minute or 2-second data.
    """
    current = pd.DataFrame({"target_ts": timestamps - lag, "_row_order": np.arange(len(timestamps))})
    history = pd.DataFrame({"hist_ts": timestamps, "hist_val": values})

    # merge_asof requires sorted keys on both frames
    current_sorted = current.sort_values("target_ts")
    history_sorted = history.sort_values("hist_ts")

    merged = pd.merge_asof(
        current_sorted,
        history_sorted,
        left_on="target_ts",
        right_on="hist_ts",
        direction="backward",
        tolerance=tolerance,
    )
    merged = merged.sort_values("_row_order")
    return pd.Series(merged["hist_val"].to_numpy(), index=timestamps.index)


def engineer_features(
    df: pd.DataFrame,
    weekend_days: tuple[int, ...] = (4, 5),
    lag_tolerance_seconds: int = 90,
) -> pd.DataFrame:
    """
    Compute WattWise features from raw sensor readings.

    Parameters
    ----------
    df : pd.DataFrame
        Must contain RAW_SENSOR_COLUMNS. May be 1-minute or 2-second readings.
    weekend_days : tuple[int, ...]
        Day-of-week integers (Monday=0 .. Sunday=6) treated as weekend.
        Defaults to (4, 5) for Friday/Saturday to match the dataset's convention.
    lag_tolerance_seconds : int
        Maximum allowed gap when matching historical lag timestamps.
        90s handles both 1-minute data and minor jitter on 2-second streams.

    Returns
    -------
    pd.DataFrame
        DataFrame with exact columns in FEATURE_COLUMNS order, aligned to sorted timestamps.
    """
    missing = [col for col in RAW_SENSOR_COLUMNS if col not in df.columns]
    if missing:
        raise ValueError(f"Missing required sensor columns: {missing}")

    work = df[RAW_SENSOR_COLUMNS].copy()
    work["ts"] = pd.to_datetime(work["timestamp"], utc=False)
    work = work.sort_values("ts").reset_index(drop=True)

    # 1. Electrical features
    apparent = work["voltage_v"].astype(float) * work["current_a"].astype(float)
    power = work["power_w"].astype(float)
    reactive_sq = np.maximum(0.0, np.square(apparent) - np.square(power))

    work["apparent_power_va"] = apparent
    work["reactive_power_var"] = np.sqrt(reactive_sq)
    work["power_per_voltage"] = power / np.maximum(work["voltage_v"].astype(float), 1e-6)

    # 2. Calendar / time features
    work["hour"] = work["ts"].dt.hour.astype(int)
    work["minute"] = work["ts"].dt.minute.astype(int)
    work["day_of_week"] = work["ts"].dt.dayofweek.astype(int)
    work["is_weekend"] = work["day_of_week"].isin(weekend_days).astype(int)

    # 3. Time-based historical features (sampling-rate agnostic)
    ts_indexed_power = pd.Series(power.to_numpy(), index=work["ts"])
    work["power_rolling_mean_5m"] = (
        ts_indexed_power.rolling("5min", min_periods=1).mean().to_numpy()
    )
    work["power_rolling_mean_10m"] = (
        ts_indexed_power.rolling("10min", min_periods=1).mean().to_numpy()
    )
    work["power_rolling_std_5m"] = (
        ts_indexed_power.rolling("5min", min_periods=1).std(ddof=0).fillna(0.0).to_numpy()
    )

    tol = pd.Timedelta(seconds=lag_tolerance_seconds)
    work["power_lag_1m"] = _lookup_time_lag(work["ts"], power, pd.Timedelta(minutes=1), tol)
    work["power_lag_5m"] = _lookup_time_lag(work["ts"], power, pd.Timedelta(minutes=5), tol)
    work["power_lag_10m"] = _lookup_time_lag(work["ts"], power, pd.Timedelta(minutes=10), tol)

    # Change over the last 1 minute (NaN if < 1m history, handled by imputer/cold-start)
    work["power_change_1m"] = power - work["power_lag_1m"]

    # Safety assertion: ensure no forbidden/leaky columns are included
    assert not (set(FEATURE_COLUMNS) & FORBIDDEN_COLUMNS), "Leakage detected in FEATURE_COLUMNS!"

    return work[FEATURE_COLUMNS].copy()
