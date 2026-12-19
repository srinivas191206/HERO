#!/usr/bin/env python3
"""
HERO R2 Decision-Support Engine & 30-Incident Simulation
Implements:
  - Dynamic priority score: S_i(t) = W_type(i) + 4*min(P_i, 25) + 1.5*min(W_i(t), 60)
  - Haversine distance (R = 6,371,000 m) & road-adjusted travel time (tau = 1.30)
  - Category-level unit suitability matrix E_ui
  - Binary MILP optimal assignment (Google OR-Tools CBC if installed, exact pure-Python fallback)
  - Spatiotemporal duplicate detection (<= 200 m and <= 10 min)
  - 30-incident / 6-unit simulation comparing FCFS vs R2
"""

from __future__ import annotations

import json
import math
import random
import sys
from typing import Any, Dict, List, Optional, Tuple

try:
    from ortools.linear_solver import pywraplp  # type: ignore

    HAS_ORTOOLS = True
except Exception:
    pywraplp = None
    HAS_ORTOOLS = False

EARTH_RADIUS_M = 6_371_000.0
ROAD_TORTUOSITY = 1.30

INCIDENT_TYPE_WEIGHTS: Dict[str, float] = {
    "medical": 45.0,
    "collapse": 42.0,
    "fire": 40.0,
    "flood": 35.0,
    "landslide": 34.0,
    "accident": 30.0,
    "law_order": 24.0,
    "other": 18.0,
}

UNIT_SPEEDS_KMH: Dict[str, float] = {
    "ambulance": 42.0,
    "patrol": 40.0,
    "general": 36.0,
    "rescue": 32.0,
    "fire": 32.0,
}

UNIT_SUITABILITY: Dict[str, set] = {
    "ambulance": {"medical", "collapse", "flood", "landslide", "accident", "other"},
    "patrol": {"medical", "accident", "law_order", "other"},
    "general": set(INCIDENT_TYPE_WEIGHTS.keys()),
    "rescue": set(INCIDENT_TYPE_WEIGHTS.keys()),
    "fire": {"fire", "collapse", "flood", "landslide", "other"},
}


def haversine_meters(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    phi1, lam1 = math.radians(lat1), math.radians(lng1)
    phi2, lam2 = math.radians(lat2), math.radians(lng2)
    dphi = phi2 - phi1
    dlam = lam2 - lam1
    a = math.sin(dphi / 2.0) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(dlam / 2.0) ** 2
    return 2.0 * EARTH_RADIUS_M * math.atan2(math.sqrt(a), math.sqrt(max(0.0, 1.0 - a)))


def estimate_travel_time_min(distance_m: float, unit_type: str) -> float:
    speed = UNIT_SPEEDS_KMH.get(unit_type, 36.0)
    return 60.0 * (((distance_m / 1000.0) * ROAD_TORTUOSITY) / speed)


def is_unit_suitable(unit_type: str, incident_type: str) -> bool:
    allowed = UNIT_SUITABILITY.get(unit_type, UNIT_SUITABILITY["general"])
    norm_type = incident_type if incident_type in INCIDENT_TYPE_WEIGHTS else "other"
    return norm_type in allowed


def compute_priority_score(
    incident_type: Optional[str],
    people_affected: int,
    created_at_ms: float,
    now_ms: float,
    priority_hint: Optional[str] = None,
    category_hint: Optional[str] = None,
) -> Dict[str, float]:
    raw_type = (incident_type or "").strip().lower()
    if raw_type in INCIDENT_TYPE_WEIGHTS:
        w_type = INCIDENT_TYPE_WEIGHTS[raw_type]
    elif (priority_hint or "").upper() == "P1" and (
        not raw_type or raw_type == "sos" or (category_hint or "").strip().lower() == "sos"
    ):
        w_type = 40.0
    else:
        w_type = INCIDENT_TYPE_WEIGHTS["other"]

    p_clamped = min(max(0, int(people_affected)), 25)
    c_people = 4.0 * p_clamped

    wait_min = max(0.0, (now_ms - created_at_ms) / 60_000.0)
    c_wait = 1.5 * min(wait_min, 60.0)
    score = w_type + c_people + c_wait
    return {
        "score": round(score, 2),
        "typeWeight": w_type,
        "peopleTerm": round(c_people, 2),
        "waitingTerm": round(c_wait, 2),
        "waitingMinutes": round(wait_min, 2),
    }


def find_duplicate_candidates(
    incidents: List[Dict[str, Any]],
    max_distance_m: float = 200.0,
    max_time_diff_min: float = 10.0,
) -> List[Dict[str, Any]]:
    candidates: List[Dict[str, Any]] = []
    n = len(incidents)
    for i in range(n):
        a = incidents[i]
        if a.get("lat") is None or a.get("lng") is None:
            continue
        for j in range(i + 1, n):
            b = incidents[j]
            if b.get("lat") is None or b.get("lng") is None:
                continue
            dist_m = haversine_meters(a["lat"], a["lng"], b["lat"], b["lng"])
            if dist_m > max_distance_m:
                continue
            time_diff_min = abs(a["createdAtMs"] - b["createdAtMs"]) / 60_000.0
            if time_diff_min > max_time_diff_min:
                continue
            candidates.append(
                {
                    "incidentAId": a["id"],
                    "incidentBId": b["id"],
                    "distanceMeters": round(dist_m, 1),
                    "timeDiffMinutes": round(time_diff_min, 2),
                    "reason": f"Within {round(dist_m, 1)} m (<= {int(max_distance_m)} m) and {round(time_diff_min, 1)} min (<= {int(max_time_diff_min)} min)",
                }
            )
    return candidates


def solve_optimal_assignment(
    units: List[Dict[str, Any]],
    incidents: List[Dict[str, Any]],
    now_ms: float,
) -> Tuple[List[Dict[str, Any]], str]:
    if not units or not incidents:
        return [], "ortools_cbc" if HAS_ORTOOLS else "exact_bipartite"

    if HAS_ORTOOLS and pywraplp is not None:
        solver = pywraplp.Solver.CreateSolver("CBC")
        if solver is not None:
            x: Dict[Tuple[int, int], Any] = {}
            edge_meta: Dict[Tuple[int, int], Dict[str, Any]] = {}
            for ui, u in enumerate(units):
                for ii, inc in enumerate(incidents):
                    if not is_unit_suitable(u["unitType"], inc["incidentType"]):
                        continue
                    dist_m = haversine_meters(u["lat"], u["lng"], inc["lat"], inc["lng"])
                    t_min = estimate_travel_time_min(dist_m, u["unitType"])
                    s_val = inc["priorityScore"]
                    util = 1.5 * s_val - 8.0 * t_min + 250.0
                    x[(ui, ii)] = solver.BoolVar(f"x_{ui}_{ii}")
                    edge_meta[(ui, ii)] = {
                        "distanceMeters": dist_m,
                        "travelTimeMinutes": t_min,
                        "utility": util,
                    }

            for ui in range(len(units)):
                vars_u = [x[(ui, ii)] for ii in range(len(incidents)) if (ui, ii) in x]
                if vars_u:
                    solver.Add(solver.Sum(vars_u) <= 1)

            for ii in range(len(incidents)):
                vars_i = [x[(ui, ii)] for ui in range(len(units)) if (ui, ii) in x]
                if vars_i:
                    solver.Add(solver.Sum(vars_i) <= 1)

            solver.Maximize(solver.Sum(edge_meta[k]["utility"] * var for k, var in x.items()))
            status = solver.Solve()
            if status in (pywraplp.Solver.OPTIMAL, pywraplp.Solver.FEASIBLE):
                out: List[Dict[str, Any]] = []
                for (ui, ii), var in x.items():
                    if var.solution_value() > 0.5:
                        meta = edge_meta[(ui, ii)]
                        out.append(
                            {
                                "unitId": units[ui]["id"],
                                "unitType": units[ui]["unitType"],
                                "incidentId": incidents[ii]["id"],
                                "distanceMeters": round(meta["distanceMeters"], 1),
                                "travelTimeMinutes": round(meta["travelTimeMinutes"], 2),
                                "utility": round(meta["utility"], 2),
                            }
                        )
                return out, "ortools_cbc"

    # Exact maximum-weight bipartite matching via successive shortest augmenting paths (SPFA)
    nu, ni = len(units), len(incidents)
    source = 0
    u_off = 1
    i_off = 1 + nu
    sink = 1 + nu + ni
    n_nodes = sink + 1

    # Graph adjacency: [to, cap, cost, rev_idx]
    adj: List[List[List[Any]]] = [[] for _ in range(n_nodes)]

    def add_edge(fr: int, to: int, cap: int, cost: float) -> int:
        adj[fr].append([to, cap, cost, len(adj[to])])
        adj[to].append([fr, 0, -cost, len(adj[fr]) - 1])
        return len(adj[fr]) - 1

    for ui in range(nu):
        add_edge(source, u_off + ui, 1, 0.0)
    for ii in range(ni):
        add_edge(i_off + ii, sink, 1, 0.0)

    pair_edges: List[Tuple[int, int, int, Dict[str, Any]]] = []
    for ui, u in enumerate(units):
        for ii, inc in enumerate(incidents):
            if not is_unit_suitable(u["unitType"], inc["incidentType"]):
                continue
            dist_m = haversine_meters(u["lat"], u["lng"], inc["lat"], inc["lng"])
            t_min = estimate_travel_time_min(dist_m, u["unitType"])
            util = 1.5 * inc["priorityScore"] - 8.0 * t_min + 250.0
            if util <= 0:
                continue
            e_idx = add_edge(u_off + ui, i_off + ii, 1, -util)
            pair_edges.append((ui, ii, e_idx, {"distanceMeters": dist_m, "travelTimeMinutes": t_min, "utility": util}))

    inf = 1e18
    while True:
        dist = [inf] * n_nodes
        parent_node = [-1] * n_nodes
        parent_edge = [-1] * n_nodes
        in_q = [False] * n_nodes
        queue = [source]
        dist[source] = 0.0
        head = 0
        while head < len(queue):
            v = queue[head]
            head += 1
            in_q[v] = False
            for idx, (to, cap, cost, _) in enumerate(adj[v]):
                if cap > 0 and dist[v] + cost < dist[to] - 1e-9:
                    dist[to] = dist[v] + cost
                    parent_node[to] = v
                    parent_edge[to] = idx
                    if not in_q[to]:
                        queue.append(to)
                        in_q[to] = True

        if dist[sink] >= -1e-9:
            break

        cur = sink
        while cur != source:
            p = parent_node[cur]
            e = parent_edge[cur]
            rev = adj[p][e][3]
            adj[p][e][1] -= 1
            adj[cur][rev][1] += 1
            cur = p

    assignments: List[Dict[str, Any]] = []
    for ui, ii, e_idx, meta in pair_edges:
        if adj[u_off + ui][e_idx][1] == 0:
            assignments.append(
                {
                    "unitId": units[ui]["id"],
                    "unitType": units[ui]["unitType"],
                    "incidentId": incidents[ii]["id"],
                    "distanceMeters": round(meta["distanceMeters"], 1),
                    "travelTimeMinutes": round(meta["travelTimeMinutes"], 2),
                    "utility": round(meta["utility"], 2),
                }
            )
    return assignments, "exact_bipartite"


def generate_scenario(incident_count: int = 30, unit_count: int = 6, seed: int = 42) -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
    rng = random.Random(seed)
    base_time_ms = 1_766_100_000_000

    unit_templates = [
        ("UNIT-AMB-1", "ambulance", 16.968, 82.238),
        ("UNIT-PAT-1", "patrol", 16.952, 82.225),
        ("UNIT-FIRE-1", "fire", 16.985, 82.248),
        ("UNIT-RES-1", "rescue", 17.015, 82.210),
        ("UNIT-GEN-1", "general", 17.055, 82.125),
        ("UNIT-AMB-2", "ambulance", 17.082, 82.075),
    ]
    units: List[Dict[str, Any]] = []
    for idx in range(unit_count):
        tpl = unit_templates[idx % len(unit_templates)]
        units.append(
            {
                "id": tpl[0] if idx < len(unit_templates) else f"UNIT-EXTRA-{idx+1}",
                "unitType": tpl[1],
                "lat": tpl[2] + (0.0 if idx < len(unit_templates) else rng.uniform(-0.02, 0.02)),
                "lng": tpl[3] + (0.0 if idx < len(unit_templates) else rng.uniform(-0.02, 0.02)),
            }
        )

    types_pool = ["medical", "collapse", "fire", "flood", "landslide", "accident", "law_order", "other"]
    incidents: List[Dict[str, Any]] = []
    for idx in range(incident_count):
        # Burst of incidents arriving in waves over 0..24 minutes
        arrived_min = round((idx // 5) * 3.5 + rng.uniform(0.0, 2.8), 2)
        if idx == 12:
            # Duplicate pair partner within ~110 m & 4.0 min of SIM-12
            prev = incidents[11]
            lat = prev["lat"] + 0.00085
            lng = prev["lng"] + 0.00055
            arrived_min = prev["arrivedMin"] + 4.0
            inc_type = prev["incidentType"]
            people = prev["peopleAffected"]
        else:
            lat = 16.935 + rng.uniform(0.0, 0.155)
            lng = 82.070 + rng.uniform(0.0, 0.190)
            inc_type = types_pool[rng.randrange(len(types_pool))]
            people = rng.randint(1, 22)

        incidents.append(
            {
                "id": f"SIM-{idx+1:02d}",
                "incidentType": inc_type,
                "peopleAffected": people,
                "lat": round(lat, 6),
                "lng": round(lng, 6),
                "arrivedMin": arrived_min,
                "createdAtMs": base_time_ms + int(arrived_min * 60_000),
                "serviceMin": 12.0 + (idx % 4) * 2.0,
            }
        )

    incidents.sort(key=lambda x: x["arrivedMin"])
    return units, incidents


def run_policy_simulation(
    units_init: List[Dict[str, Any]],
    incidents_init: List[Dict[str, Any]],
    policy: str,
) -> Dict[str, Any]:
    units = [{**u, "freeAtMin": 0.0} for u in units_init]
    pending = [dict(inc) for inc in incidents_init]
    pending.sort(key=lambda x: x["arrivedMin"])
    base_ms = min(inc["createdAtMs"] for inc in pending) if pending else 0

    completed: List[Dict[str, Any]] = []
    solver_used = "fcfs"

    t_now = 0.0
    while pending:
        # Advance clock to earliest moment at least one incident has arrived AND one suitable unit is free
        arrived = [inc for inc in pending if inc["arrivedMin"] <= t_now + 1e-9]
        free_units = [u for u in units if u["freeAtMin"] <= t_now + 1e-9]

        has_eligible_pair = any(
            is_unit_suitable(u["unitType"], inc["incidentType"]) for u in free_units for inc in arrived
        )
        if not has_eligible_pair:
            next_arrival = min((inc["arrivedMin"] for inc in pending if inc["arrivedMin"] > t_now + 1e-9), default=None)
            next_free = min((u["freeAtMin"] for u in units if u["freeAtMin"] > t_now + 1e-9), default=None)
            candidates = [t for t in (next_arrival, next_free) if t is not None]
            if not candidates:
                break
            t_now = min(candidates)
            continue

        if policy == "fcfs":
            # Pure FCFS: take earliest-arrived incident that has a free eligible unit, assign first free eligible unit
            assigned_any = False
            for inc in list(arrived):
                eligible = [u for u in free_units if is_unit_suitable(u["unitType"], inc["incidentType"])]
                if not eligible:
                    continue
                chosen_u = eligible[0]
                dist_m = haversine_meters(chosen_u["lat"], chosen_u["lng"], inc["lat"], inc["lng"])
                travel_min = estimate_travel_time_min(dist_m, chosen_u["unitType"])
                wait_min = max(0.0, t_now - inc["arrivedMin"])
                resp_min = wait_min + travel_min
                score_info = compute_priority_score(
                    inc["incidentType"], inc["peopleAffected"], inc["createdAtMs"], base_ms + t_now * 60_000
                )
                completed.append(
                    {
                        "incidentId": inc["id"],
                        "unitId": chosen_u["id"],
                        "priorityScore": score_info["score"],
                        "waitMinutes": round(wait_min, 2),
                        "travelMinutes": round(travel_min, 2),
                        "responseMinutes": round(resp_min, 2),
                    }
                )
                chosen_u["freeAtMin"] = t_now + travel_min + inc["serviceMin"]
                chosen_u["lat"] = inc["lat"]
                chosen_u["lng"] = inc["lng"]
                free_units.remove(chosen_u)
                pending.remove(inc)
                assigned_any = True
            if not assigned_any:
                t_now += 0.5
        else:
            now_ms = base_ms + t_now * 60_000
            scored_arrived = []
            for inc in arrived:
                s = compute_priority_score(inc["incidentType"], inc["peopleAffected"], inc["createdAtMs"], now_ms)
                scored_arrived.append({**inc, "priorityScore": s["score"]})

            matches, solver_used = solve_optimal_assignment(free_units, scored_arrived, now_ms)
            if not matches:
                next_free = min((u["freeAtMin"] for u in units if u["freeAtMin"] > t_now + 1e-9), default=None)
                if next_free is None:
                    break
                t_now = next_free
                continue

            unit_map = {u["id"]: u for u in units}
            inc_map = {inc["id"]: inc for inc in scored_arrived}
            for m in matches:
                u = unit_map[m["unitId"]]
                inc_scored = inc_map[m["incidentId"]]
                wait_min = max(0.0, t_now - inc_scored["arrivedMin"])
                travel_min = m["travelTimeMinutes"]
                resp_min = wait_min + travel_min
                completed.append(
                    {
                        "incidentId": inc_scored["id"],
                        "unitId": u["id"],
                        "priorityScore": inc_scored["priorityScore"],
                        "waitMinutes": round(wait_min, 2),
                        "travelMinutes": round(travel_min, 2),
                        "responseMinutes": round(resp_min, 2),
                    }
                )
                u["freeAtMin"] = t_now + travel_min + inc_scored["serviceMin"]
                u["lat"] = inc_scored["lat"]
                u["lng"] = inc_scored["lng"]
                pending = [p for p in pending if p["id"] != inc_scored["id"]]

    avg_resp = sum(c["responseMinutes"] for c in completed) / max(1, len(completed))
    total_w = sum(c["priorityScore"] for c in completed) or 1.0
    weighted_resp = sum(c["responseMinutes"] * c["priorityScore"] for c in completed) / total_w
    return {
        "policy": policy,
        "solver": solver_used,
        "assignedCount": len(completed),
        "avgResponseMinutes": round(avg_resp, 2),
        "priorityWeightedResponseMinutes": round(weighted_resp, 2),
        "assignments": completed,
    }


def simulate(incident_count: int = 30, unit_count: int = 6, seed: int = 42) -> Dict[str, Any]:
    units, incidents = generate_scenario(incident_count, unit_count, seed)
    fcfs = run_policy_simulation(units, incidents, "fcfs")
    r2 = run_policy_simulation(units, incidents, "r2")
    duplicates = find_duplicate_candidates(incidents)

    fcfs_avg = fcfs["avgResponseMinutes"] or 1.0
    r2_avg = r2["avgResponseMinutes"]
    improvement_pct = ((fcfs_avg - r2_avg) / fcfs_avg) * 100.0

    fcfs_w = fcfs["priorityWeightedResponseMinutes"] or 1.0
    r2_w = r2["priorityWeightedResponseMinutes"]
    weighted_improvement_pct = ((fcfs_w - r2_w) / fcfs_w) * 100.0

    return {
        "incidentCount": incident_count,
        "unitCount": unit_count,
        "seed": seed,
        "ortoolsAvailable": HAS_ORTOOLS,
        "solver": r2["solver"],
        "fcfs": {
            "avgResponseMinutes": fcfs_avg,
            "priorityWeightedResponseMinutes": fcfs_w,
            "assignedCount": fcfs["assignedCount"],
        },
        "r2": {
            "avgResponseMinutes": r2_avg,
            "priorityWeightedResponseMinutes": r2_w,
            "assignedCount": r2["assignedCount"],
        },
        "improvementPct": round(improvement_pct, 2),
        "weightedImprovementPct": round(weighted_improvement_pct, 2),
        "targetMet": improvement_pct >= 20.0,
        "duplicateCandidates": duplicates,
        "sampleAssignments": r2["assignments"][:10],
    }


if __name__ == "__main__":
    if len(sys.argv) > 1 and sys.argv[1] == "--json":
        payload = json.loads(sys.stdin.read() or "{}")
        mode = payload.get("mode", "simulate")
        if mode == "simulate":
            res = simulate(
                int(payload.get("incidentCount", 30)),
                int(payload.get("unitCount", 6)),
                int(payload.get("seed", 42)),
            )
        else:
            res = {"error": "Unsupported mode"}
        print(json.dumps(res))
    else:
        print(json.dumps(simulate(30, 6, 42), indent=2))
