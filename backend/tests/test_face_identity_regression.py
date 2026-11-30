"""
Regression tests for GATEWISE face identity mapping and matching thresholds.

Covers:
1. Exact 128-D L2-normalized embedding matching & immutable person_id attribution
2. Rejection of low-confidence / sub-threshold unknown faces (never force-matching)
3. Top-2 margin ambiguity guard (close candidates route to LOW_CONFIDENCE / manual review)
4. Multi-photo per person reinforcement (multiple templates for same person_id must not compete in Top-1 vs Top-2 margin)
5. Integrity guard against mismatched person_id vs joined person.id
6. Zero-variance / wrong-dimension embedding rejection
"""

import math
from typing import Any, Dict, List, Optional


EMBEDDING_DIM = 128
MATCH_COSINE = 0.900
CANDIDATE_COSINE = 0.850
MIN_TOP2_MARGIN = 0.015


def l2_normalize(vec: List[float]) -> List[float]:
    if len(vec) != EMBEDDING_DIM:
        return []
    norm_sq = sum(float(v) * float(v) for v in vec)
    if norm_sq < 1e-8:
        return []
    inv = 1.0 / math.sqrt(norm_sq)
    return [float(v) * inv for v in vec]


def cosine_similarity(a: List[float], b: List[float]) -> float:
    if not a or len(a) != len(b):
        return 0.0
    dot = sum(x * y for x, y in zip(a, b))
    na = math.sqrt(sum(x * x for x in a))
    nb = math.sqrt(sum(y * y for y in b))
    if na == 0.0 or nb == 0.0:
        return 0.0
    return dot / (na * nb)


def match_face_gallery(
    query_vector: List[float],
    biometrics: List[Dict[str, Any]],
) -> Dict[str, Any]:
    norm_q = l2_normalize(query_vector)
    if len(norm_q) != EMBEDDING_DIM:
        return {"status": "NOT_MATCHED", "matched_person_id": None, "reason": "invalid_dimensions"}

    best_by_person: Dict[str, Dict[str, Any]] = {}
    for bio in biometrics:
        if bio.get("is_active") is False:
            continue
        person_id = str(bio.get("person_id") or "").strip()
        person = bio.get("persons")
        if not person_id or not person:
            continue
        if person.get("id") and str(person["id"]) != person_id:
            continue

        norm_stored = l2_normalize(bio.get("embedding_json") or [])
        if len(norm_stored) != EMBEDDING_DIM:
            continue

        score = cosine_similarity(norm_q, norm_stored)
        existing = best_by_person.get(person_id)
        if not existing or score > existing["score"]:
            best_by_person[person_id] = {
                "person_id": person_id,
                "photo_id": bio.get("photo_id"),
                "person": person,
                "score": score,
            }

    ranked = sorted(best_by_person.values(), key=lambda x: -x["score"])
    if not ranked:
        return {"status": "NOT_MATCHED", "matched_person_id": None}

    top1 = ranked[0]
    top2 = ranked[1] if len(ranked) > 1 else None
    margin: Optional[float] = round(top1["score"] - top2["score"], 6) if top2 else None

    if top1["score"] < CANDIDATE_COSINE:
        return {
            "status": "NOT_MATCHED",
            "matched_person_id": None,
            "best_score": top1["score"],
            "margin": margin,
        }

    has_clear_margin = margin is None or margin >= MIN_TOP2_MARGIN
    if top1["score"] >= MATCH_COSINE and has_clear_margin:
        return {
            "status": "MATCHED",
            "matched_person_id": top1["person_id"],
            "matched_photo_id": top1["photo_id"],
            "best_score": top1["score"],
            "margin": margin,
        }

    return {
        "status": "LOW_CONFIDENCE",
        "matched_person_id": top1["person_id"],
        "best_score": top1["score"],
        "margin": margin,
    }


def _make_unit_vec(seed_idx: int, angle_offset: float = 0.0) -> List[float]:
    vec = [math.sin((i + 1) * (seed_idx + 1) * 0.37 + angle_offset) for i in range(EMBEDDING_DIM)]
    return l2_normalize(vec)


def test_exact_identity_match_returns_immutable_person_id():
    v1 = _make_unit_vec(1)
    v2 = _make_unit_vec(2)
    gallery = [
        {"person_id": "p-001", "photo_id": "ph-1", "embedding_json": v1, "is_active": True, "persons": {"id": "p-001", "full_name": "Alice"}},
        {"person_id": "p-002", "photo_id": "ph-2", "embedding_json": v2, "is_active": True, "persons": {"id": "p-002", "full_name": "Bob"}},
    ]
    res = match_face_gallery(v1, gallery)
    assert res["status"] == "MATCHED"
    assert res["matched_person_id"] == "p-001"
    assert res["matched_photo_id"] == "ph-1"


def test_unknown_face_never_force_matches():
    v1 = _make_unit_vec(1)
    v2 = _make_unit_vec(2)
    unknown = _make_unit_vec(99)
    gallery = [
        {"person_id": "p-001", "photo_id": "ph-1", "embedding_json": v1, "is_active": True, "persons": {"id": "p-001"}},
        {"person_id": "p-002", "photo_id": "ph-2", "embedding_json": v2, "is_active": True, "persons": {"id": "p-002"}},
    ]
    res = match_face_gallery(unknown, gallery)
    assert res["status"] == "NOT_MATCHED"
    assert res["matched_person_id"] is None


def test_ambiguous_top2_margin_forces_manual_review():
    base = _make_unit_vec(5)
    # Create a second person whose embedding is ~0.975 similar to base, and query in between
    near = l2_normalize([b + 0.15 * d for b, d in zip(base, _make_unit_vec(6))])
    query = l2_normalize([0.52 * b + 0.48 * n for b, n in zip(base, near)])
    gallery = [
        {"person_id": "p-A", "photo_id": "ph-A", "embedding_json": base, "is_active": True, "persons": {"id": "p-A"}},
        {"person_id": "p-B", "photo_id": "ph-B", "embedding_json": near, "is_active": True, "persons": {"id": "p-B"}},
    ]
    res = match_face_gallery(query, gallery)
    assert res["status"] == "LOW_CONFIDENCE"
    assert res["margin"] is not None and res["margin"] < MIN_TOP2_MARGIN


def test_multiple_photos_same_person_reinforce_not_compete():
    v1_a = _make_unit_vec(10, 0.0)
    v1_b = _make_unit_vec(10, 0.05)  # second photo of same person
    v2 = _make_unit_vec(20, 0.0)
    gallery = [
        {"person_id": "p-010", "photo_id": "ph-10a", "embedding_json": v1_a, "is_active": True, "persons": {"id": "p-010"}},
        {"person_id": "p-010", "photo_id": "ph-10b", "embedding_json": v1_b, "is_active": True, "persons": {"id": "p-010"}},
        {"person_id": "p-020", "photo_id": "ph-20", "embedding_json": v2, "is_active": True, "persons": {"id": "p-020"}},
    ]
    res = match_face_gallery(v1_b, gallery)
    assert res["status"] == "MATCHED"
    assert res["matched_person_id"] == "p-010"
    assert res["matched_photo_id"] == "ph-10b"


def test_corrupted_join_mismatch_is_rejected():
    v1 = _make_unit_vec(1)
    gallery = [
        {"person_id": "p-001", "photo_id": "ph-1", "embedding_json": v1, "is_active": True, "persons": {"id": "p-999"}},
    ]
    res = match_face_gallery(v1, gallery)
    assert res["status"] == "NOT_MATCHED"


def test_zero_variance_and_bad_dimension_rejected():
    v1 = _make_unit_vec(1)
    gallery = [
        {"person_id": "p-001", "photo_id": "ph-1", "embedding_json": v1, "is_active": True, "persons": {"id": "p-001"}},
    ]
    assert match_face_gallery([0.0] * 128, gallery)["status"] == "NOT_MATCHED"
    assert match_face_gallery([0.1] * 64, gallery)["status"] == "NOT_MATCHED"
