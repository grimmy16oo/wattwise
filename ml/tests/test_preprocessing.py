import sys
from pathlib import Path
import unittest

import numpy as np
import pandas as pd

ML_ROOT = Path(__file__).resolve().parents[1]
if str(ML_ROOT) not in sys.path:
    sys.path.insert(0, str(ML_ROOT))

from src.features import FEATURE_COLUMNS, FORBIDDEN_COLUMNS, engineer_features
from src.preprocessing import build_preprocessor, chronological_split, prepare_datasets

RAW_CSV = Path(r"c:\Users\Susmita\Downloads\wattwise_raw_dataset.csv")


class TestPreprocessingPipeline(unittest.TestCase):
    def test_no_forbidden_or_leaky_features(self):
        overlap = set(FEATURE_COLUMNS) & FORBIDDEN_COLUMNS
        self.assertEqual(overlap, set())
        self.assertEqual(len(FEATURE_COLUMNS), 19)

    def test_1min_and_2sec_sampling_compatibility(self):
        # 15 minutes at 1-minute intervals (15 rows)
        ts_1m = pd.date_range("2026-11-01 12:00:00", periods=15, freq="1min")
        df_1m = pd.DataFrame(
            {
                "timestamp": ts_1m.astype(str),
                "voltage_v": 230.0,
                "current_a": 0.10,
                "power_w": np.linspace(5.0, 20.0, 15),
                "frequency_hz": 50.0,
                "power_factor": 0.90,
            }
        )
        feat_1m = engineer_features(df_1m)
        self.assertEqual(list(feat_1m.columns), FEATURE_COLUMNS)
        # At row 10 (t=12:10), 1m/5m/10m lags should all be populated
        self.assertFalse(feat_1m.iloc[10].isna().any())

        # 15 minutes at 2-second intervals (450 rows, matching ESP32 hardware)
        ts_2s = pd.date_range("2026-11-01 12:00:00", periods=450, freq="2s")
        df_2s = pd.DataFrame(
            {
                "timestamp": ts_2s.astype(str),
                "voltage_v": 230.0,
                "current_a": 0.10,
                "power_w": np.linspace(5.0, 20.0, 450),
                "frequency_hz": 50.0,
                "power_factor": 0.90,
            }
        )
        feat_2s = engineer_features(df_2s)
        self.assertEqual(list(feat_2s.columns), FEATURE_COLUMNS)
        # At t=12:10 (index 300), physical 1m/5m/10m lags should be ~19.0, 15.0, 10.0-ish and non-NaN
        self.assertFalse(feat_2s.iloc[300].isna().any())
        self.assertAlmostEqual(
            feat_2s.iloc[300]["power_lag_1m"],
            feat_1m.iloc[10]["power_lag_1m"],
            delta=1.5,
        )

    def test_cold_start_single_2s_reading_handled_safely(self):
        # Fit preprocessor on small 2s stream, then transform a single cold-start row
        ts_2s = pd.date_range("2026-11-01 12:00:00", periods=60, freq="2s")
        df = pd.DataFrame(
            {
                "timestamp": ts_2s.astype(str),
                "voltage_v": 230.0,
                "current_a": 0.05,
                "power_w": 10.0,
                "frequency_hz": 50.0,
                "power_factor": 0.87,
            }
        )
        X_df = engineer_features(df)
        prep = build_preprocessor().fit(X_df)

        single_row = engineer_features(df.iloc[[0]])
        transformed = prep.transform(single_row)
        self.assertEqual(transformed.shape, (1, len(FEATURE_COLUMNS)))
        self.assertTrue(np.isfinite(transformed).all())

    def test_chronological_split_no_overlap(self):
        df = pd.DataFrame({"ts": pd.date_range("2026-11-01", periods=100, freq="1min")})
        tr, va, te = chronological_split(df, 0.7, 0.15)
        self.assertEqual((len(tr), len(va), len(te)), (70, 15, 15))
        self.assertLess(tr["ts"].max(), va["ts"].min())
        self.assertLess(va["ts"].max(), te["ts"].min())

    def test_raw_dataset_end_to_end(self):
        if not RAW_CSV.exists():
            self.skipTest("Raw dataset not present at expected Downloads path")
        data = prepare_datasets(RAW_CSV)
        total = len(data.X_train) + len(data.X_val) + len(data.X_test)
        self.assertEqual(total, 20150)  # 20160 - 10 warmup minutes
        self.assertEqual(data.X_train.shape[1], len(FEATURE_COLUMNS))
        self.assertEqual(data.y_train.shape[1], 3)
        self.assertTrue(np.isfinite(data.X_train).all())
        self.assertTrue(np.isfinite(data.X_val).all())
        self.assertTrue(np.isfinite(data.X_test).all())
        self.assertLess(data.train_timestamps.max(), data.val_timestamps.min())
        self.assertLess(data.val_timestamps.max(), data.test_timestamps.min())


if __name__ == "__main__":
    unittest.main()
