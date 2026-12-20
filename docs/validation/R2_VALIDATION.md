# R2 Validation — Incident Prioritisation & Resource Allocation

**Requirement:** R2 (9 pts)  
**Team Code:** `HWA26-F5C9` · **Release Tag:** `phase2-final`  
**Status:** **PASS**

---

## 1. Acceptance Criteria & Evidence Matrix

| Check | Implementation | Verification Evidence |
| :--- | :--- | :--- |
| **1. Priority formula (type, people affected, waiting time)** | [`scripts/r2_engine.py`](../../scripts/r2_engine.py), [`R2PriorityService.ts`](../../backend/src/services/recommendations/R2PriorityService.ts), [`ML_validation_algo.pdf`](../../ML_validation_algo.pdf) | `S_i(t) = W_type(i) + 4 * min(P_i, 25) + 1.5 * min(W_i(t), 60)` (bounds `[18, 235]`; legacy P1 SOS `W_type = 40`). Verified by `r2PriorityAllocation.test.ts` (**5/5 PASS**). |
| **2. Nearest available suitable unit by travel time** | [`R2PriorityService.ts`](../../backend/src/services/recommendations/R2PriorityService.ts), [`scripts/r2_engine.py`](../../scripts/r2_engine.py) | Haversine (`R = 6,371,000 m`), road tortuosity (`τ = 1.30`), class speeds (`ambulance 42`, `patrol 40`, `general 36`, `rescue/fire 32 km/h`), binary suitability matrix, exact max-weight bipartite matching (OR-Tools CBC when installed). |
| **3. 30-incident, 6-unit simulation ≥ 20% better than FCFS** | [`scripts/r2_engine.py`](../../scripts/r2_engine.py), `POST /api/r2/simulate`, [`R2PriorityAllocationPanel.tsx`](../../frontend/src/components/city/R2PriorityAllocationPanel.tsx) | **41.75% faster** than FCFS (`seed=42`, Python), **34.91%** (TypeScript Mulberry32), **32.09%** (`ML_validation_algo.pdf` OR-Tools); 10-seed mean **30.36%** (`21.32%–41.73%`). All exceed `≥ 20%`. |
| **4. Duplicate detection (≤ 200 m & ≤ 10 min)** | [`scripts/r2_engine.py`](../../scripts/r2_engine.py), [`R2PriorityService.ts`](../../backend/src/services/recommendations/R2PriorityService.ts), [`R2PriorityAllocationPanel.tsx`](../../frontend/src/components/city/R2PriorityAllocationPanel.tsx) | Flags `SIM-12 ↔ SIM-13` (`111.2 m`, `4.0 min`). Live UI displays **Recommended Unit Assignments** and **Review / Merge** links to `/city/incidents/:id`. |

---

## 2. Reproducible Benchmark (`python3 scripts/r2_engine.py`)

- **Seed 42:** FCFS avg response `105.0 min` vs. R2 `61.16 min` (**41.75% improvement**, priority-weighted improvement **44.95%**, `30/30` assigned).
- **Charts:** [`r2_fcfs_vs_optimal_latency.png`](../assets/r2_fcfs_vs_optimal_latency.png), [`r2_improvement_distribution.png`](../assets/r2_improvement_distribution.png).

## 3. Known Limitations

- Travel-time estimation uses Haversine distance with a `1.30` road-tortuosity multiplier and fixed class speeds rather than live traffic routing.
