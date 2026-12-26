import sys
from pathlib import Path
import unittest

from fastapi.testclient import TestClient

ML_ROOT = Path(__file__).resolve().parents[1]
if str(ML_ROOT) not in sys.path:
    sys.path.insert(0, str(ML_ROOT))

from src.inference_service import app, engine


class TestInferenceService(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        engine.load()
        cls.client = TestClient(app)

    def test_health_endpoint(self):
        res = self.client.get("/health")
        self.assertEqual(res.status_code, 200)
        body = res.json()
        self.assertEqual(body["status"], "ok")
        self.assertTrue(body["model_loaded"])
        self.assertEqual(body["feature_count"], 19)

    def test_predict_valid_reading(self):
        res = self.client.post(
            "/predict",
            json={
                "device_id": "wattwise-esp32",
                "voltage_v": 230.1,
                "current_a": 0.16,
                "power_w": 35.0,
                "power_factor": 0.95,
                "frequency_hz": 50.0,
                "timestamp": "2026-11-14T18:00:00",
            },
        )
        self.assertEqual(res.status_code, 200)
        data = res.json()
        for key in ("bulb", "fan", "glue_gun"):
            self.assertIn("detected", data[key])
            self.assertIn("probability", data[key])
            self.assertGreaterEqual(data[key]["probability"], 0.0)
            self.assertLessEqual(data[key]["probability"], 1.0)
        self.assertEqual(data["model_version"], "1.0.0")
        self.assertEqual(data["total_measured_power_w"], 35.0)

    def test_predict_rejects_invalid_voltage(self):
        res = self.client.post(
            "/predict",
            json={
                "voltage_v": 500.0,
                "current_a": 0.1,
                "power_w": 10.0,
                "power_factor": 0.9,
            },
        )
        self.assertEqual(res.status_code, 422)


if __name__ == "__main__":
    unittest.main()
