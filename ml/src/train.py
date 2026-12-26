"""
WattWise Phase 3: Multi-Label Model Training, Comparison & Artifact Export

Trains and compares:
  1. Decision Tree (native multi-output)
  2. Random Forest (native multi-output)
  3. K-Nearest Neighbors (native multi-output)
  4. MultiOutputClassifier(RandomForestClassifier, class_weight="balanced")
  5. ClassifierChain(RandomForestClassifier, class_weight="balanced")
  6. MultiOutputClassifier(HistGradientBoostingClassifier)

Uses chronological train/val/test splits from Phase 2 (no shuffling).
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import joblib
import numpy as np
from sklearn.ensemble import HistGradientBoostingClassifier, RandomForestClassifier
from sklearn.metrics import (
    accuracy_score,
    confusion_matrix,
    f1_score,
    hamming_loss,
    precision_score,
    recall_score,
)
from sklearn.multioutput import ClassifierChain, MultiOutputClassifier
from sklearn.neighbors import KNeighborsClassifier
from sklearn.tree import DecisionTreeClassifier

from .features import FEATURE_COLUMNS, TARGET_COLUMNS
from .preprocessing import prepare_datasets, save_preprocessor


def evaluate_multilabel(
    y_true: np.ndarray,
    y_pred: np.ndarray,
    target_names: list[str] = TARGET_COLUMNS,
) -> dict[str, Any]:
    """Compute multi-label and per-appliance classification metrics."""
    metrics: dict[str, Any] = {
        "subset_accuracy": float(accuracy_score(y_true, y_pred)),
        "hamming_loss": float(hamming_loss(y_true, y_pred)),
        "micro_precision": float(precision_score(y_true, y_pred, average="micro", zero_division=0)),
        "micro_recall": float(recall_score(y_true, y_pred, average="micro", zero_division=0)),
        "micro_f1": float(f1_score(y_true, y_pred, average="micro", zero_division=0)),
        "macro_precision": float(precision_score(y_true, y_pred, average="macro", zero_division=0)),
        "macro_recall": float(recall_score(y_true, y_pred, average="macro", zero_division=0)),
        "macro_f1": float(f1_score(y_true, y_pred, average="macro", zero_division=0)),
        "per_appliance": {},
    }

    for idx, name in enumerate(target_names):
        yt = y_true[:, idx]
        yp = y_pred[:, idx]
        cm = confusion_matrix(yt, yp, labels=[0, 1]).tolist()
        metrics["per_appliance"][name] = {
            "accuracy": float(accuracy_score(yt, yp)),
            "precision": float(precision_score(yt, yp, zero_division=0)),
            "recall": float(recall_score(yt, yp, zero_division=0)),
            "f1": float(f1_score(yt, yp, zero_division=0)),
            "confusion_matrix": cm,
        }
    return metrics


def build_candidate_models(random_state: int = 42) -> dict[str, Any]:
    """Define candidate multi-label models."""
    return {
        "DecisionTree": DecisionTreeClassifier(
            max_depth=12, min_samples_leaf=5, random_state=random_state
        ),
        "RandomForest": RandomForestClassifier(
            n_estimators=150, max_depth=16, min_samples_leaf=3, n_jobs=-1, random_state=random_state
        ),
        "KNN": KNeighborsClassifier(n_neighbors=7, weights="distance", n_jobs=-1),
        "MultiOutput_RF_Balanced": MultiOutputClassifier(
            RandomForestClassifier(
                n_estimators=150,
                max_depth=16,
                min_samples_leaf=3,
                class_weight="balanced",
                n_jobs=-1,
                random_state=random_state,
            )
        ),
        "ClassifierChain_RF_Balanced": ClassifierChain(
            RandomForestClassifier(
                n_estimators=150,
                max_depth=16,
                min_samples_leaf=3,
                class_weight="balanced",
                n_jobs=-1,
                random_state=random_state,
            ),
            order=[1, 0, 2],  # fan_on -> bulb_on -> glue_gun_on
            random_state=random_state,
        ),
        "MultiOutput_HistGB": MultiOutputClassifier(
            HistGradientBoostingClassifier(
                max_iter=200,
                max_depth=8,
                learning_rate=0.08,
                random_state=random_state,
            )
        ),
    }


def train_and_evaluate(
    raw_csv_path: str | Path,
    artifacts_dir: str | Path,
    model_version: str = "1.0.0",
) -> dict[str, Any]:
    """Run chronological training, validation selection, test evaluation, and artifact saving."""
    data = prepare_datasets(raw_csv_path)
    models = build_candidate_models()

    results: dict[str, Any] = {}
    best_name = None
    best_val_macro_f1 = -1.0
    best_model = None

    for name, model in models.items():
        model.fit(data.X_train, data.y_train)
        val_pred = model.predict(data.X_val)
        test_pred = model.predict(data.X_test)

        val_metrics = evaluate_multilabel(data.y_val, val_pred)
        test_metrics = evaluate_multilabel(data.y_test, test_pred)

        results[name] = {
            "val": val_metrics,
            "test": test_metrics,
            "supports_predict_proba": hasattr(model, "predict_proba"),
        }

        if val_metrics["macro_f1"] > best_val_macro_f1:
            best_val_macro_f1 = val_metrics["macro_f1"]
            best_name = name
            best_model = model

    out_dir = Path(artifacts_dir)
    out_dir.mkdir(parents=True, exist_ok=True)

    save_preprocessor(data.preprocessor, out_dir / "preprocessor.joblib")
    joblib.dump(best_model, out_dir / "model.joblib")

    metadata = {
        "model_version": model_version,
        "selected_model": best_name,
        "selection_criterion": "validation macro_f1 (accounts for glue_gun_on class imbalance)",
        "feature_names": list(FEATURE_COLUMNS),
        "target_names": list(TARGET_COLUMNS),
        "data_source": "synthetic_1min_wattwise_raw_dataset",
        "splits": {
            "train_rows": int(len(data.X_train)),
            "val_rows": int(len(data.X_val)),
            "test_rows": int(len(data.X_test)),
        },
        "results": results,
    }
    (out_dir / "metadata.json").write_text(json.dumps(metadata, indent=2), encoding="utf-8")
    return metadata


if __name__ == "__main__":
    ml_root = Path(__file__).resolve().parents[1]
    raw_csv = Path(r"c:\Users\Susmita\Downloads\wattwise_raw_dataset.csv")
    summary = train_and_evaluate(raw_csv, ml_root / "artifacts")
    print(f"Selected model: {summary['selected_model']}")
    for name, res in summary["results"].items():
        v = res["val"]
        t = res["test"]
        print(
            f"{name:28s} | VAL macroF1={v['macro_f1']:.4f} subset={v['subset_accuracy']:.4f} hamming={v['hamming_loss']:.4f}"
            f" | TEST macroF1={t['macro_f1']:.4f} subset={t['subset_accuracy']:.4f} hamming={t['hamming_loss']:.4f}"
        )
