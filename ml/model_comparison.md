# WattWise — Phase 3: Model Comparison & Limitations

**Training Script:** [train.py](file:///d:/3.2/iot/singlepoint/WattWise/ml/src/train.py)  
**Notebooks:** [wattwise_model_training.ipynb](file:///d:/3.2/iot/singlepoint/WattWise/ml/notebooks/wattwise_model_training.ipynb), [wattwise_model_evaluation.ipynb](file:///d:/3.2/iot/singlepoint/WattWise/ml/notebooks/wattwise_model_evaluation.ipynb)  
**Saved Artifacts:** `ml/artifacts/model.joblib`, `ml/artifacts/preprocessor.joblib`, `ml/artifacts/metadata.json` (`model_version: 1.0.0`)

---

## 1. Chronological Split Setup

- **Train (`14,105` rows):** `2026-11-01 00:10:00` → `2026-11-10 19:14:00` (`bulb_on`: 42.88%, `fan_on`: 56.48%, `glue_gun_on`: 9.93%)
- **Validation (`3,022` rows):** `2026-11-10 19:15:00` → `2026-11-12 21:36:00` (`bulb_on`: 50.40%, `fan_on`: 45.47%, `glue_gun_on`: 6.39%)
- **Test (`3,023` rows):** `2026-11-12 21:37:00` → `2026-11-14 23:59:00` (`bulb_on`: 40.56%, `fan_on`: 67.15%, `glue_gun_on`: 8.44%)

---

## 2. Model Comparison (Validation & Test)

| Model | Val Macro F1 | Val Subset Acc | Val Hamming Loss | Test Macro F1 | Test Subset Acc | Test Hamming Loss |
|---|---:|---:|---:|---:|---:|---:|
| **RandomForest** *(Selected)* | **0.9996** | **0.9987** | **0.0004** | **0.9953** | **0.9931** | **0.0025** |
| MultiOutput_HistGB | 0.9972 | 0.9960 | 0.0013 | 0.9935 | 0.9924 | 0.0028 |
| ClassifierChain_RF_Balanced | 0.9961 | 0.9974 | 0.0009 | 0.9892 | 0.9891 | 0.0039 |
| MultiOutput_RF_Balanced | 0.9953 | 0.9970 | 0.0010 | 0.9887 | 0.9891 | 0.0039 |
| DecisionTree | 0.9699 | 0.9835 | 0.0087 | 0.9838 | 0.9878 | 0.0054 |
| KNN (`k=7`, distance) | 0.9835 | 0.9795 | 0.0082 | 0.9660 | 0.9477 | 0.0185 |

### Selected Model Per-Appliance Test Metrics (`RandomForest`)
| Target | Accuracy | Precision | Recall | F1-Score | Confusion Matrix `[[TN, FP], [FN, TP]]` |
|---|---:|---:|---:|---:|---|
| `bulb_on` | 0.9934 | 1.0000 | 0.9837 | 0.9918 | `[[1797, 0], [20, 1206]]` |
| `fan_on` | 1.0000 | 1.0000 | 1.0000 | 1.0000 | `[[993, 0], [0, 2030]]` |
| `glue_gun_on` | 0.9990 | 0.9884 | 1.0000 | 0.9942 | `[[2765, 3], [0, 255]]` |

---

## 3. Model Limitations & Critical Caveats

1. **Synthetic Data Ceiling (`~0.995` Macro F1 is NOT real-world accuracy):**
   - `wattwise_raw_dataset.csv` is synthetic 1-minute data with clean noise bounds and regular schedules. Real PZEM-004T V3.0 hardware readings on AC mains will have higher noise, voltage sags, inductive motor transients, and unscheduled usage.
2. **Calendar Features (`hour`, `minute`, `day_of_week`, `is_weekend`):**
   - If the synthetic generator used time-of-day usage patterns, tree models can partially rely on clock time. Real-world retraining (Phase 4) should evaluate electrical+temporal features without strict clock dependence if users operate appliances at arbitrary hours.
3. **2-Second Hardware vs. 1-Minute Training:**
   - Although Phase 2 aligns lag/rolling windows by elapsed time, real 2-second hardware streams exhibit sub-minute switching transients and faster glue-gun thermostat edges that 1-minute synthetic data does not contain.
4. **Class Imbalance:**
   - `glue_gun_on` represents only `~9.17%` of all rows, and combinations like `Bulb_GlueGun` (`101` rows) are rare. Collecting balanced real-world labelled combinations in **Phase 4** is essential before trusting production predictions.
