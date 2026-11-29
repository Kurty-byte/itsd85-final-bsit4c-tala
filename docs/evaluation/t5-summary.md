# T5 Technology Integration Evaluation Summary

> **Generated:** 2026-11-29T15:07:49.848Z  
> **Script:** `backend/scripts/eval-t5.ts` (`npm run eval:t5`)  
> **Raw Datasets:** `docs/evaluation/t5-geofence-eval.csv`, `docs/evaluation/t5-classification-eval.csv`, `docs/evaluation/t5-iot-latency.csv`

---

## 1. Geofence Verification Accuracy (Haversine, 50 m Radius)

| Metric | Measured Result |
| :--- | ---: |
| Test Set Size ($n$) | 30 labeled GPS points (15 inside, 15 outside) |
| True Positives / True Negatives | 15 / 15 |
| False Positives / False Negatives | 0 / 0 |
| **Accuracy** | **100.00%** |
| **Precision / Recall / F1-Score** | **100.00% / 100.00% / 100.00%** |
| Mean Computation Time | 3.49 µs |

---

## 2. Attendance Classification & State-Machine Accuracy

| Sub-Suite | Test Cases ($n$) | Correct | Accuracy |
| :--- | ---: | ---: | ---: |
| Late / Absent Classification (`classify`) | 15 | 15 | **100.00%** |
| Session State-Machine Decisions (`decide`) | 15 | 15 | **100.00%** |
| **Combined** | **30** | **30** | **100.00%** |

---

## 3. End-to-End IoT MQTT Tap → Backend → ACK Latency (NFR-01 Target: <= 250 ms)

| Metric | Measured Result |
| :--- | ---: |
| Live Rounds ($n$) | 30 |
| **Mean Latency** | **89.18 ms** |
| **Median (p50) / p95 Latency** | **88.48 ms / 95.27 ms** |
| Min / Max Latency | 50.28 ms / 121.82 ms |
| **Within 250 ms Budget** | **100.00%** |
