import json
import pytest
from unittest.mock import Mock
import app.engine.llm_provider as llm_provider
import app.engine.llm_wording as llm_wording
import llm_wording_engine.engine as wording_engine_mod

STEPS = {"price": 10000, "delivery_days": 1, "warranty_months": 6, "payment_days": 15, "salary": 0.5, "bonus": 0.25, "start": 1, "remote": 1, "eng": 1, "mkt": 1, "ops": 1, "timeline": 1}

def _num(raw: str):
    cleaned = "".join(ch for ch in raw if ch.isdigit() or ch in ".-")
    return float(cleaned) if "." in cleaned else int(cleaned)

def _parse_issues(system: str) -> tuple[dict, dict]:
    targets, limits = {}, {}
    for line in system.splitlines():
        if "): ideal=" in line and ", limit=" in line and ", range=" in line:
            field = line.split("(", 1)[1].split(")", 1)[0].split(";", 1)[0].strip()
            ideal_s = line.split("): ideal=", 1)[1].split(", limit=", 1)[0].strip()
            limit_s = line.split(", limit=", 1)[1].split(", range=", 1)[0].strip()
            targets[field] = _num(ideal_s)
            limits[field] = _num(limit_s)
    return targets, limits

def _zopa_terms(targets: dict, limits: dict, shift: bool = False) -> dict:
    if "eng" in targets and "mkt" in targets and "ops" in targets:
        return {"eng": 19, "mkt": 18, "ops": 13, "timeline": 6} if shift else {"eng": 20, "mkt": 17, "ops": 13, "timeline": 6}
    out = {}
    for k, t in targets.items():
        w = limits.get(k, t)
        step = STEPS.get(k, 1)
        mid = (t + w) / 2.0
        snapped = round(mid / step) * step
        if shift and k in ("payment_days", "remote", "warranty_months") and t != w:
            snapped += step if t > w else -step
        out[k] = round(snapped, 2) if isinstance(step, float) else int(round(snapped))
    return out

def _extract_round(user: str) -> int:
    low = user.lower()
    idx = low.find("round")
    if idx != -1:
        digits = ""
        for ch in low[idx + 5:]:
            if ch.isdigit():
                digits += ch
            elif digits:
                break
        if digits:
            return int(digits)
    return 0 if "opening" in low else 1

def _build_provider():
    c = {"n": 0}
    def _call(system: str, user: str):
        c["n"] += 1
        idx = c["n"]
        r = _extract_round(user)
        is_agg = "aggressive" in system.lower()
        pers = "aggressive" if is_agg else "collaborative"
        targets, limits = _parse_issues(system)
        is_rigid = bool(targets and limits and targets == limits)
        if r == 0:
            terms = targets or {"price": 1120000, "delivery_days": 20, "warranty_months": 12, "payment_days": 30}
            rep = {"action": "open", "reasoning_summary": f"Open ({pers})", "message": f"Opening #{idx} ({pers}).", "proposed_terms": terms, "concessions": [], "confidence": 0.9}
        elif is_rigid:
            rep = {"action": "counter", "reasoning_summary": "Hold", "message": f"Holding #{idx}.", "proposed_terms": targets, "concessions": [], "confidence": 0.9}
        elif r == 1 or (r == 2 and is_agg):
            terms = _zopa_terms(targets, limits, shift=(r == 2)) if targets else {"price": 1060000, "delivery_days": 25, "warranty_months": 18, "payment_days": 30}
            rep = {"action": "counter", "reasoning_summary": f"Counter #{idx} ({pers})", "message": f"Counter #{idx} ({pers}).", "proposed_terms": terms, "concessions": [], "confidence": 0.85}
        else:
            rep = {"action": "accept", "reasoning_summary": "Accept", "message": f"Deal accepted #{idx}.", "proposed_terms": None, "concessions": [], "confidence": 0.95}
        return (json.dumps(rep), 25, 15)
    p = Mock()
    p.complete_with_tokens.side_effect = _call
    p.complete.side_effect = lambda s, u: _call(s, u)[0]
    p.get_provider_info.return_value = {"provider": "mock-test", "model": "test"}
    p.get_token_usage.return_value = {"input": 25, "output": 15}
    return p

@pytest.fixture(autouse=True)
def _mock_llm(monkeypatch):
    monkeypatch.setattr(llm_provider, "create_provider", _build_provider)
    llm_wording._ENGINE = None
    fake_wc = Mock()
    fake_wc.provider = "mock-test"
    fake_wc.model = "test"
    fake_wc.complete.return_value = Mock(text=json.dumps({"decision": "open", "message": "Proposing balanced terms within agreed bounds."}), input_tokens=15, output_tokens=10)
    monkeypatch.setattr(wording_engine_mod, "make_client", lambda *a, **kw: fake_wc)
