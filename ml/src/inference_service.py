"""
WattWise Phase 5: Lightweight FastAPI ML Inference Service

Loads the saved Phase 3 model and Phase 2 preprocessing pipeline, validates
incoming electrical readings, computes sampling-rate-aware features (with
optional recent history buffer for 2-second ESP32 streams), and returns
per-appliance detection, probability, and estimated power breakdown.
"""

from __future__ import annotations

from collections import defaultdict, deque
from datetime import datetime, timezone
import json
from pathlib import Path
from typing import Any

from fastapi import FastAPI, HTTPException
import joblib
import numpy as np
import pandas as pd
from pydantic import BaseModel, Field

from .features import FEATURE_COLUMNS, TARGET_COLUMNS, engineer_features

ARTIFACTS_DIR = Path(__file__).resolve().parents[1] / "artifacts"
HISTORY_BUFFER_MAX_SAMPLES = 450  # 15 minutes at 2-second cadence
UNCERTAIN_PROB_BAND = (0.35, 0.65)


class SensorSample(BaseModel):
    timestamp: str | None = None
    voltage_v: float = Field(..., ge=80.0, le=260.0)
    current_a: float = Field(..., ge=0.0, le=100.0)
    power_w: float = Field(..., ge=0.0, le=23000.0)
    power_factor: float = Field(..., ge=0.0, le=1.0)
    frequency_hz: float = Field(50.0, ge=45.0, le=65.0)


class PredictRequest(SensorSample):
    device_id: str = Field("wattwise-esp32", min_length=1, max_length=64)
    history: list[SensorSample] | None = None


class AppliancePrediction(BaseModel):
    detected: bool
    probability: float
    estimated_power_w: float


class PredictResponse(BaseModel):
    device_id: str
    timestamp: str
    bulb: AppliancePrediction
    fan: AppliancePrediction
    glue_gun: AppliancePrediction
    total_measured_power_w: float
    uncertain: bool
    model_version: str
    selected_model: str
    data_provenance: str


def _extract_positive_probabilities(model: Any, X: np.ndarray, n_targets: int) -> list[float]:
    """
    Extract positive-class probabilities across multi-output or classifier-chain models.
    """
    if not hasattr(model, "predict_proba"):
        preds = model.predict(X)[0]
        return [float(p) for p in preds]

    raw_proba = model.predict_proba(X)
    if isinstance(raw_proba, list):
        probs: list[float] = []
        for idx in range(n_targets):
            arr = np.asarray(raw_proba[idx])
            if arr.ndim == 2 and arr.shape[1] >= 2:
                probs.append(float(arr[0, 1]))
            else:
                probs.append(float(arr[0, 0]))
        return probs

    arr = np.asarray(raw_proba)
    if arr.ndim == 2 and arr.shape[1] == n_targets:
        return [float(arr[0, idx]) for idx in range(n_targets)]
    raise ValueError(f"Unexpected predict_proba output shape: {arr.shape}")


def _estimate_appliance_powers(
    total_power_w: float,
    bulb_on: bool,
    fan_on: bool,
    glue_gun_on: bool,
) -> tuple[float, float, float]:
    """
    Estimate individual appliance wattage from aggregate power.
    These are model-based estimates, NOT directly measured sub-metered values.
    """
    bulb_est = 5.0 if bulb_on else 0.0
    fan_est = 15.0 if fan_on else 0.0
    glue_est = 30.0 if glue_gun_on else 0.0

    raw_sum = bulb_est + fan_est + glue_est
    if raw_sum <= 0.0 or total_power_w <= 0.0:
        return (0.0, 0.0, 0.0)

    # Scale proportionally so estimated appliance shares do not exceed measured total
    scale = min(1.0, total_power_w / raw_sum) if raw_sum > total_power_w else 1.0
    # If glue gun + others are on and total exceeds nominal sum (e.g. Fan 20W), assign residual sensibly
    if total_power_w > raw_sum:
        if glue_gun_on:
            glue_est = min(35.0, glue_est + (total_power_w - raw_sum))
        elif fan_on:
            fan_est = min(22.0, fan_est + (total_power_w - raw_sum))
        return (round(bulb_est, 2), round(fan_est, 2), round(glue_est, 2))

    return (
        round(bulb_est * scale, 2),
        round(fan_est * scale, 2),
        round(glue_est * scale, 2),
    )


class InferenceEngine:
    def __init__(self, artifacts_dir: Path = ARTIFACTS_DIR) -> None:
        self.artifacts_dir = artifacts_dir
        self.model: Any = None
        self.preprocessor: Any = None
        self.feature_names: list[str] = list(FEATURE_COLUMNS)
        self.metadata: dict[str, Any] = {}
        self.device_buffers: dict[str, deque[dict[str, Any]]] = defaultdict(
            lambda: deque(maxlen=HISTORY_BUFFER_MAX_SAMPLES)
        )

    def load(self) -> None:
        model_path = self.artifacts_dir / "model.joblib"
        prep_path = self.artifacts_dir / "preprocessor.joblib"
        meta_path = self.artifacts_dir / "metadata.json"

        if not model_path.exists() or not prep_path.exists():
            raise FileNotFoundError(
                f"Model or preprocessor artifacts missing in {self.artifacts_dir}"
            )

        self.model = joblib.load(model_path)
        prep_bundle = joblib.load(prep_path)
        self.preprocessor = prep_bundle["preprocessor"]
        self.feature_names = prep_bundle.get("feature_names", list(FEATURE_COLUMNS))
        if meta_path.exists():
            self.metadata = json.loads(meta_path.read_text(encoding="utf-8"))

    @property
    def is_loaded(self) -> bool:
        return self.model is not None and self.preprocessor is not None

    def predict(self, req: PredictRequest) -> PredictResponse:
        if not self.is_loaded:
            raise RuntimeError("Model artifacts are not loaded.")

        now_iso = req.timestamp or datetime.now(timezone.utc).isoformat()
        current_row = {
            "timestamp": now_iso,
            "voltage_v": req.voltage_v,
            "current_a": req.current_a,
            "power_w": req.power_w,
            "frequency_hz": req.frequency_hz,
            "power_factor": req.power_factor,
        }

        if req.history:
            rows = [
                {
                    "timestamp": item.timestamp or now_iso,
                    "voltage_v": item.voltage_v,
                    "current_a": item.current_a,
                    "power_w": item.power_w,
                    "frequency_hz": item.frequency_hz,
                    "power_factor": item.power_factor,
                }
                for item in req.history
            ]
            rows.append(current_row)
        else:
            buf = self.device_buffers[req.device_id]
            buf.append(current_row)
            rows = list(buf)

        raw_df = pd.DataFrame(rows)
        features_df = engineer_features(raw_df)[self.feature_names]
        latest_features = features_df.iloc[[-1]]
        X_scaled = self.preprocessor.transform(latest_features)

        preds = self.model.predict(X_scaled)[0]
        probs = _extract_positive_probabilities(self.model, X_scaled, len(TARGET_COLUMNS))

        bulb_on = bool(preds[0])
        fan_on = bool(preds[1])
        glue_gun_on = bool(preds[2])

        est_bulb, est_fan, est_glue = _estimate_appliance_powers(
            req.power_w, bulb_on, fan_on, glue_gun_on
        )
        uncertain = any(UNCERTAIN_PROB_BAND[0] <= p <= UNCERTAIN_PROB_BAND[1] for p in probs)

        return PredictResponse(
            device_id=req.device_id,
            timestamp=now_iso,
            bulb=AppliancePrediction(
                detected=bulb_on, probability=round(probs[0], 4), estimated_power_w=est_bulb
            ),
            fan=AppliancePrediction(
                detected=fan_on, probability=round(probs[1], 4), estimated_power_w=est_fan
            ),
            glue_gun=AppliancePrediction(
                detected=glue_gun_on, probability=round(probs[2], 4), estimated_power_w=est_glue
            ),
            total_measured_power_w=round(req.power_w, 2),
            uncertain=uncertain,
            model_version=str(self.metadata.get("model_version", "1.0.0")),
            selected_model=str(self.metadata.get("selected_model", "RandomForest")),
            data_provenance=str(self.metadata.get("data_source", "synthetic_1min_wattwise_raw_dataset")),
        )


engine = InferenceEngine()
app = FastAPI(title="WattWise ML Inference Service", version="1.0.0")


@app.on_event("startup")
def startup_load_model() -> None:
    engine.load()


@app.get("/health")
def health() -> dict[str, Any]:
    if not engine.is_loaded:
        return {"status": "degraded", "model_loaded": False}
    return {
        "status": "ok",
        "model_loaded": True,
        "model_version": engine.metadata.get("model_version", "1.0.0"),
        "selected_model": engine.metadata.get("selected_model", "RandomForest"),
        "feature_count": len(engine.feature_names),
    }


@app.post("/predict", response_model=PredictResponse)
def predict(req: PredictRequest) -> PredictResponse:
    if not engine.is_loaded:
        raise HTTPException(status_code=503, detail="ML model is not loaded.")
    try:
        return engine.predict(req)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail="Inference failed.") from exc
