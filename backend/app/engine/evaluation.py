from app.models import (
    AgentProfile,
    Decision,
    NegotiationContext,
    NegotiationIssue,
    SumConstraint,
    Terms,
)
from app.engine.constraint_validation import stated_constraint_errors

# How fast each personality gives ground (0 = never, 1 = jumps to the other side)
CONCESSION_RATE = {
    "aggressive": 0.10,
    "collaborative": 0.25,
    "risk_averse": 0.15,
}

# Base pressure per climate — higher pressure makes agents concede faster.
# Mirrors the frontend CLIMATES table (stable/volatile/crisis).
CLIMATE_PRESSURE = {
    "stable": 0.12,
    "volatile": 0.32,
    "crisis": 0.55,
}
# Faratin-Jennings time-dependent concession beta per personality:
#   beta < 1 (Boulware / aggressive): holds firm early, concedes near deadline
#   beta = 1 (Linear / risk_averse): steady concession over time
#   beta > 1 (Conceder / collaborative): concedes early to build momentum
CONCESSION_BETA = {
    "aggressive": 0.35,
    "risk_averse": 1.0,
    "collaborative": 2.2,
}


def concession_curve_factor(personality: str, round_no: int, max_rounds: int) -> float:
    """Faratin-Jennings time-dependent concession factor f(t) = (t / t_max)^(1 / beta)."""
    beta = CONCESSION_BETA.get(personality, 1.0)
    t = max(0.0, min(1.0, round_no / max(1, max_rounds)))
    return t ** (1.0 / beta)


def logrolling_weight_factor(weight: float) -> float:
    """Concede faster on low-priority issues and protect high-priority ones.

    Examples:
      weight = 0.10 -> 1.35x concession speed (give ground easily)
      weight = 0.50 -> 0.75x concession speed (protect priority)
      weight = 0.70 -> 0.45x concession speed (hold firm)
    """
    return max(0.35, min(1.5, 1.5 - 1.5 * weight))

def _score(value: float, worst: float, best: float) -> float:
    """Scale a value to 0..1 where 0 = walk-away point and 1 = ideal."""
    if best == worst:
        return 1.0
    s = (value - worst) / (best - worst)
    return max(0.0, min(1.0, s))


def _term_field(issue: NegotiationIssue) -> str:
    return {
        "price": "price",
        "delivery": "delivery_days",
        "warranty": "warranty_months",
        "payment": "payment_days",
        "salary": "salary",
        "bonus": "bonus",
        "start": "start",
        "remote": "remote",
        "eng": "eng",
        "mkt": "mkt",
        "ops": "ops",
        "timeline": "timeline",
    }[issue.id]


def utility(
    agent: AgentProfile,
    offer: Terms,
    issues: list[NegotiationIssue] | None = None,
) -> float:
    """How happy the agent is with an offer, from 0 (bad) to 1 (ideal)."""
    if issues is not None:
        score = 0.0
        for issue in issues:
            field = _term_field(issue)
            score += agent.weights.get(issue.id, 0.0) * _score(
                getattr(offer, field),
                getattr(agent.batna, field),
                getattr(agent.target, field),
            )
        return round(score, 3)

    w = agent.weights
    u = (
        w["price"] * _score(offer.price, agent.batna.price, agent.target.price)
        + w["delivery"] * _score(offer.delivery_days, agent.batna.delivery_days, agent.target.delivery_days)
        + w["warranty"] * _score(offer.warranty_months, agent.batna.warranty_months, agent.target.warranty_months)
        + w.get("payment", 0.0) * _score(offer.payment_days, agent.batna.payment_days, agent.target.payment_days)
    )
    return round(u, 3)


def _beyond_batna(
    agent: AgentProfile,
    offer: Terms,
    issues: list[NegotiationIssue] | None = None,
) -> bool:
    """True if any term is worse than the agent's walk-away point."""
    if issues is not None:
        return first_issue_beyond_batna(agent, offer, issues) is not None

    b = agent.batna
    if agent.wants_higher_price:
        price_bad = offer.price < b.price
    else:
        price_bad = offer.price > b.price
    payment_bad = (
        offer.payment_days > b.payment_days
        if agent.wants_higher_price
        else offer.payment_days < b.payment_days
    )
    # Lower delivery days is always better; more warranty is always better
    return (
        price_bad
        or offer.delivery_days > b.delivery_days
        or offer.warranty_months < b.warranty_months
        or payment_bad
    )


def first_issue_beyond_batna(
    agent: AgentProfile,
    offer: Terms,
    issues: list[NegotiationIssue],
) -> int | None:
    for index, issue in enumerate(issues):
        field = _term_field(issue)
        value = getattr(offer, field)
        target = getattr(agent.target, field)
        walk_away = getattr(agent.batna, field)
        if value is None or target is None or walk_away is None:
            continue
        if target > walk_away and value < walk_away:
            return index
        if target < walk_away and value > walk_away:
            return index
        if target == walk_away and value != walk_away:
            return index
    return None


def _issue_agent_bounds(agent: AgentProfile, issue: NegotiationIssue) -> tuple[float, float]:
    """Return [lo, hi] allowed for an issue respecting both issue bounds and agent BATNA."""
    field = _term_field(issue)
    target = getattr(agent.target, field)
    walk_away = getattr(agent.batna, field)
    lo, hi = float(issue.min), float(issue.max)
    if target > walk_away:
        lo = max(lo, float(walk_away))
    elif target < walk_away:
        hi = min(hi, float(walk_away))
    else:
        lo = hi = float(walk_away)
    return lo, hi


def _snap_issue_value(issue: NegotiationIssue, raw: float) -> int | float:
    units = round((raw - issue.min) / issue.step)
    val = issue.min + units * issue.step
    val = max(issue.min, min(issue.max, val))
    return int(val) if float(val).is_integer() else val


def _apply_sum_constraint(
    agent: AgentProfile,
    values: dict[str, int | float],
    current: Terms,
    issues: list[NegotiationIssue],
    constraint: SumConstraint,
) -> None:
    """Enforce sum constraint (e.g. eng + mkt + ops = 50) while keeping all issues in bounds and BATNA."""
    issues_by_id = {issue.id: issue for issue in issues}
    fields_by_id = {issue.id: _term_field(issue) for issue in issues}
    derived_issue = issues_by_id[constraint.derived]
    derived_field = fields_by_id[constraint.derived]

    for iid in constraint.of:
        f = fields_by_id[iid]
        if f not in values:
            values[f] = getattr(current, f)

    d_lo, d_hi = _issue_agent_bounds(agent, derived_issue)
    of_sum = sum(values[fields_by_id[iid]] for iid in constraint.of)
    raw_derived = constraint.total - of_sum

    if d_lo <= raw_derived <= d_hi:
        snapped_d = _snap_issue_value(derived_issue, raw_derived)
        if d_lo <= snapped_d <= d_hi and abs(snapped_d - raw_derived) < 1e-8:
            values[derived_field] = snapped_d
            return

    target_derived = _snap_issue_value(derived_issue, max(d_lo, min(d_hi, raw_derived)))
    if target_derived < d_lo:
        target_derived = _snap_issue_value(derived_issue, d_lo + derived_issue.step * 0.5)
    elif target_derived > d_hi:
        target_derived = _snap_issue_value(derived_issue, d_hi - derived_issue.step * 0.5)

    desired_of_sum = constraint.total - target_derived
    delta = desired_of_sum - of_sum

    # Adjust lowest-weight 'of' issues first so high-priority allocations stay protected
    adjustable = sorted(constraint.of, key=lambda iid: agent.weights.get(iid, 0.25))
    for iid in adjustable:
        if abs(delta) < 1e-8:
            break
        issue = issues_by_id[iid]
        field = fields_by_id[iid]
        lo, hi = _issue_agent_bounds(agent, issue)
        cur = float(values[field])
        candidate = max(lo, min(hi, cur + delta))
        snapped = _snap_issue_value(issue, candidate)
        if snapped < lo:
            snapped = _snap_issue_value(issue, lo + issue.step * 0.5)
        elif snapped > hi:
            snapped = _snap_issue_value(issue, hi - issue.step * 0.5)
        delta -= (snapped - cur)
        values[field] = snapped

    final_derived = constraint.total - sum(values[fields_by_id[iid]] for iid in constraint.of)
    values[derived_field] = int(final_derived) if float(final_derived).is_integer() else round(final_derived, 4)


def _concede(
    agent: AgentProfile,
    current: Terms,
    round_no: int,
    max_rounds: int,
    issues: list[NegotiationIssue] | None = None,
    constraint: SumConstraint | None = None,
    climate: str = "volatile",
    incoming: Terms | None = None,
) -> Terms:
    """Move the agent's position toward its walk-away point using
    Faratin-Jennings concession curves and weight-sensitive logrolling.
    """
    rate = CONCESSION_RATE[agent.personality]
    curve = concession_curve_factor(agent.personality, round_no, max_rounds)
    climate_pressure = 1 + CLIMATE_PRESSURE.get(climate, 0.32)
    base_step = min(1.0, rate * (0.4 + 1.6 * curve) * climate_pressure)

    if issues is not None:
        values = {}
        for issue in issues:
            field = _term_field(issue)
            now = getattr(current, field)
            if constraint is not None and issue.id == constraint.derived:
                continue
            walk_away = getattr(agent.batna, field)
            weight = agent.weights.get(issue.id, 0.25)

            # For zero-weight issues (without a sum constraint), accept the incoming table value
            # if it is already within this agent's allowed bounds instead of drifting worse.
            if weight == 0 and constraint is None and incoming is not None:
                inc_val = getattr(incoming, field)
                lo, hi = _issue_agent_bounds(agent, issue)
                if inc_val is not None and lo <= inc_val <= hi:
                    values[field] = int(inc_val) if float(inc_val).is_integer() else inc_val
                    continue

            if now == walk_away:
                values[field] = now
                continue

            issue_step = min(1.0, base_step * logrolling_weight_factor(weight))
            raw = now + (walk_away - now) * issue_step * 0.5
            units = round((raw - issue.min) / issue.step)
            value = issue.min + units * issue.step
            value = max(issue.min, min(issue.max, value))
            if walk_away > now:
                value = min(value, walk_away)
                if value <= now and weight <= 0.35:
                    value = min(walk_away, now + issue.step)
            else:
                value = max(value, walk_away)
                if value >= now and weight <= 0.35:
                    value = max(walk_away, now - issue.step)
            value = max(issue.min, min(issue.max, value))
            values[field] = int(value) if float(value).is_integer() else value

        if constraint is not None:
            _apply_sum_constraint(agent, values, current, issues, constraint)
        return Terms.model_validate({**current.model_dump(), **values})

    specs = (
        ("price", "price", 900000, 1300000, 10000),
        ("delivery", "delivery_days", 10, 45, 1),
        ("warranty", "warranty_months", 6, 36, 6),
        ("payment", "payment_days", 0, 60, 15),
    )

    def snap(value: float, minimum: int, issue_step: int) -> int:
        return int(minimum + round((value - minimum) / issue_step) * issue_step)

    def move(issue_id: str, now: int | float, batna: int | float,
             minimum: int, maximum: int, issue_step: int) -> int:
        weight = agent.weights.get(issue_id, 0.25)
        step = min(1.0, base_step * logrolling_weight_factor(weight))
        raw = now + (batna - now) * step * 0.5
        value = snap(raw, minimum, issue_step)
        value = max(minimum, min(maximum, value))

        if batna > now:
            value = max(value, min(int(now) + issue_step, int(batna)))
            value = min(value, int(batna))
        elif batna < now:
            value = min(value, max(int(now) - issue_step, int(batna)))
            value = max(value, int(batna))
        return int(value)

    values = {
        field: move(issue_id, getattr(current, field), getattr(agent.batna, field), minimum, maximum, issue_step)
        for issue_id, field, minimum, maximum, issue_step in specs
    }

    # Ensure at least one issue moves per round, prioritizing lowest-weight issues first (logrolling)
    if all(values[field] == getattr(current, field) for _, field, _, _, _ in specs):
        ordered = sorted(specs, key=lambda s: agent.weights.get(s[0], 0.25))
        for _, field, minimum, maximum, issue_step in ordered:
            now = getattr(current, field)
            batna = getattr(agent.batna, field)
            if now != batna:
                moved = min(int(batna), int(now) + issue_step) if batna > now else max(int(batna), int(now) - issue_step)
                values[field] = max(minimum, min(maximum, moved))
                break

    return Terms(
        price=values["price"],
        delivery_days=values["delivery_days"],
        warranty_months=values["warranty_months"],
        payment_days=values["payment_days"],
    )


def evaluate_offer(agent: AgentProfile, incoming: Terms, my_last: Terms | None,
                   round_no: int, max_rounds: int = 12, *,
                   context: NegotiationContext | None = None,
                   issues: list[NegotiationIssue] | None = None,
                   constraint: SumConstraint | None = None,
                   climate: str = "volatile") -> Decision:
    if context is not None:
        incoming = context.current_offer
        my_last = context.previous_offer
        round_no = context.round_number
        max_rounds = context.max_rounds

    u = utility(agent, incoming, issues)

    hard_constraint_errors = [
        error
        for issue in issues or []
        for error in stated_constraint_errors(
            agent.constraints,
            agent.role,
            issue.id,
            getattr(incoming, _term_field(issue)),
        )
    ]
    if _beyond_batna(agent, incoming, issues) or hard_constraint_errors:
        # Still counter if time remains, otherwise reject outright
        if round_no >= max_rounds:
            return Decision(decision="reject", utility=u,
                            reasoning=(
                                "Offer violates my hard constraints and time is up."
                                if hard_constraint_errors
                                else "Offer is worse than my walk-away point and time is up."
                            ))
        mine = _concede(
            agent, my_last or agent.target, round_no, max_rounds, issues, constraint, climate, incoming=incoming
        )
        return Decision(decision="counter", utility=u, counter_offer=mine,
                        reasoning=(
                            f"Offer violates my hard constraints (utility {u}). Countering."
                            if hard_constraint_errors
                            else f"Offer is outside my limits (utility {u}). Countering with a small concession."
                        ))

    # Accept threshold: aggressive agents demand more, collaborative accept sooner
    threshold = {"aggressive": 0.75, "collaborative": 0.55, "risk_averse": 0.65}[agent.personality]
    if issues is not None:
        threshold += {"novice": -0.03, "skilled": 0.0, "expert": 0.02}[agent.skill]
    threshold -= 0.02 * round_no               # willingness to settle grows each round

    if u >= threshold:
        return Decision(decision="accept", utility=u,
                        reasoning=f"Utility {u} meets my threshold {round(threshold, 2)}. Accepting.")

    mine = _concede(
        agent, my_last or agent.target, round_no, max_rounds, issues, constraint, climate, incoming=incoming
    )
    return Decision(decision="counter", utility=u, counter_offer=mine,
                    reasoning=f"Utility {u} is below my threshold {round(threshold, 2)}. Countering.")