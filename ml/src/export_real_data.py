"""
Export collected real-world labelled readings from the WattWise backend
into a CSV compatible with the Phase 2 preprocessing pipeline.

Usage:
  python -m src.export_real_data --api http://localhost:5000
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path
from urllib.request import urlopen

import pandas as pd


def export_from_api(api_base: str, output_csv: Path, limit: int = 5000) -> Path:
    url = f"{api_base.rstrip('/')}/api/appliances/labels?limit={limit}"
    with urlopen(url, timeout=10) as resp:
        payload = json.loads(resp.read().decode("utf-8"))

    rows = payload.get("data", [])
    if not rows:
        raise RuntimeError("No real_hardware labelled readings available yet.")

    df = pd.DataFrame(rows)
    mapped = pd.DataFrame(
        {
            "timestamp": df["timestamp"],
            "device_id": df["deviceId"],
            "voltage_v": df["voltage"],
            "current_a": df["current"],
            "power_w": df["power"],
            "energy_kwh": df["energy"],
            "frequency_hz": df["frequency"],
            "power_factor": df["powerFactor"],
            "bulb_on": df["bulbState"],
            "fan_on": df["fanOn"],
            "fan_state": df["fanState"],
            "glue_gun_on": df["glueGunState"],
            "scenario": df["scenario"],
            "data_source": df["dataSource"],
            "label_quality": df["labelQuality"],
        }
    )

    # Strictly enforce real_hardware provenance
    mapped = mapped[mapped["data_source"] == "real_hardware"].copy()
    mapped = mapped.sort_values("timestamp").reset_index(drop=True)

    output_csv.parent.mkdir(parents=True, exist_ok=True)
    mapped.to_csv(output_csv, index=False)
    return output_csv


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--api", default="http://localhost:5000")
    parser.add_argument(
        "--out",
        default=str(Path(__file__).resolve().parents[1] / "data" / "wattwise_real_labelled_dataset.csv"),
    )
    parser.add_argument("--limit", type=int, default=5000)
    args = parser.parse_args()
    out = export_from_api(args.api, Path(args.out), args.limit)
    print(f"Exported real-world labelled dataset to {out}")
