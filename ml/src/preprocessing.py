"""
WattWise Phase 2: Preprocessing & Chronological Splitting

Provides:
  - Chronological train / validation / test splitting (no random shuffling).
  - Scikit-learn Pipeline (SimpleImputer + StandardScaler) fit only on train.
  - End-to-end dataset preparation and artifact persistence.
"""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from typing import Any

import joblib
import numpy as np
import pandas as pd
from sklearn.impute import SimpleImputer
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import StandardScaler

from .features import FEATURE_COLUMNS, TARGET_COLUMNS, engineer_features


@dataclass
class PreparedDatasets:
    X_train: np.ndarray
    X_val: np.ndarray
    X_test: np.ndarray
    y_train: np.ndarray
    y_val: np.ndarray
    y_test: np.ndarray
    train_timestamps: pd.Series
    val_timestamps: pd.Series
    test_timestamps: pd.Series
    feature_names: list[str]
    target_names: list[str]
    preprocessor: Pipeline


def chronological_split(
    df: pd.DataFrame,
    train_ratio: float = 0.70,
    val_ratio: float = 0.15,
) -> tuple[pd.DataFrame, pd.DataFrame, pd.DataFrame]:
    """
    Split a time-ordered DataFrame into contiguous train / val / test segments.
    """
    if not (0.0 < train_ratio < 1.0) or not (0.0 <= val_ratio < 1.0):
        raise ValueError("train_ratio and val_ratio must be in (0, 1).")
    if train_ratio + val_ratio >= 1.0:
        raise ValueError("train_ratio + val_ratio must be < 1.0 so test set is non-empty.")

    n = len(df)
    train_end = int(n * train_ratio)
    val_end = int(n * (train_ratio + val_ratio))

    train_df = df.iloc[:train_end].copy()
    val_df = df.iloc[train_end:val_end].copy()
    test_df = df.iloc[val_end:].copy()
    return train_df, val_df, test_df


def build_preprocessor() -> Pipeline:
    """
    Build a reusable scikit-learn preprocessing pipeline.
    - SimpleImputer(median, keep_empty_features=True) handles cold-start lag NaNs safely
      without ever dropping columns.
    - StandardScaler normalizes features for distance-based models (e.g. KNN).
    """
    return Pipeline(
        steps=[
            ("imputer", SimpleImputer(strategy="median", keep_empty_features=True)),
            ("scaler", StandardScaler()),
        ]
    )


def prepare_datasets(
    raw_csv_path: str | Path,
    train_ratio: float = 0.70,
    val_ratio: float = 0.15,
    drop_warmup_rows: bool = True,
) -> PreparedDatasets:
    """
    Load raw dataset, engineer non-leaky features, split chronologically,
    and fit preprocessing only on the training split.
    """
    raw = pd.read_csv(raw_csv_path)
    raw["ts"] = pd.to_datetime(raw["timestamp"])
    raw = raw.sort_values("ts").reset_index(drop=True)

    X_df = engineer_features(raw)
    y_df = raw[TARGET_COLUMNS].astype(int)
    timestamps = raw["ts"]

    if drop_warmup_rows:
        valid_mask = ~X_df.isna().any(axis=1)
        X_df = X_df.loc[valid_mask].reset_index(drop=True)
        y_df = y_df.loc[valid_mask].reset_index(drop=True)
        timestamps = timestamps.loc[valid_mask].reset_index(drop=True)

    n = len(X_df)
    train_end = int(n * train_ratio)
    val_end = int(n * (train_ratio + val_ratio))

    X_train_df = X_df.iloc[:train_end]
    X_val_df = X_df.iloc[train_end:val_end]
    X_test_df = X_df.iloc[val_end:]

    preprocessor = build_preprocessor()
    X_train = preprocessor.fit_transform(X_train_df)
    X_val = preprocessor.transform(X_val_df)
    X_test = preprocessor.transform(X_test_df)

    return PreparedDatasets(
        X_train=X_train,
        X_val=X_val,
        X_test=X_test,
        y_train=y_df.iloc[:train_end].to_numpy(),
        y_val=y_df.iloc[train_end:val_end].to_numpy(),
        y_test=y_df.iloc[val_end:].to_numpy(),
        train_timestamps=timestamps.iloc[:train_end].reset_index(drop=True),
        val_timestamps=timestamps.iloc[train_end:val_end].reset_index(drop=True),
        test_timestamps=timestamps.iloc[val_end:].reset_index(drop=True),
        feature_names=list(FEATURE_COLUMNS),
        target_names=list(TARGET_COLUMNS),
        preprocessor=preprocessor,
    )


def save_preprocessor(preprocessor: Pipeline, output_path: str | Path) -> Path:
    """Persist fitted preprocessing pipeline to disk."""
    path = Path(output_path)
    path.parent.mkdir(parents=True, exist_ok=True)
    joblib.dump(
        {
            "preprocessor": preprocessor,
            "feature_names": list(FEATURE_COLUMNS),
            "target_names": list(TARGET_COLUMNS),
        },
        path,
    )
    return path


def load_preprocessor(artifact_path: str | Path) -> dict[str, Any]:
    """Load saved preprocessing pipeline and metadata."""
    return joblib.load(artifact_path)
