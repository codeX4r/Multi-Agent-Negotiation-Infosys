"""Validation for explicit numeric constraints stated by negotiation parties."""

from __future__ import annotations

import re
from collections.abc import Sequence


_CONSTRAINT_ALIASES = {
    "price": ("price", "budget", "cost", "spend"),
    "delivery": ("delivery", "deliver", "shipping"),
    "warranty": ("warranty", "repair", "repairs"),
    "payment": ("payment",),
    "salary": ("salary", "pay", "compensation"),
    "bonus": ("bonus",),
    "start": ("joining", "join", "start", "notice"),
    "remote": ("remote", "wfh"),
    "eng": ("engineering",),
    "mkt": ("marketing",),
    "ops": ("operations",),
    "timeline": ("timeline", "deadline", "schedule"),
}
_CONSTRAINT_NUMBERS = re.compile(
    r"(?<![a-z])(-?\d[\d,]*(?:\.\d+)?)\s*(crores?|cr|lakhs?|lacs?|lpa|l)?",
    re.IGNORECASE,
)


def stated_constraint_errors(
    constraints: Sequence[str],
    role: str,
    issue_id: str,
    value: float,
) -> list[str]:
    """Check a value against explicit numeric bounds in a party's constraints."""
    aliases = _CONSTRAINT_ALIASES.get(issue_id, (issue_id,))
    errors = []
    for constraint in constraints:
        text = constraint.casefold()
        mentions = [
            match.start()
            for alias in aliases
            for match in re.finditer(rf"\b{re.escape(alias)}\b", text)
        ]
        if not mentions:
            continue
        for number in _CONSTRAINT_NUMBERS.finditer(text):
            mention = min(mentions, key=lambda index: abs(index - number.start()))
            if abs(mention - number.start()) > 60:
                continue
            stated_value = float(number.group(1).replace(",", ""))
            unit = (number.group(2) or "").casefold()
            if issue_id == "price" and unit in ("lakh", "lakhs", "lac", "lacs", "l"):
                stated_value *= 100000
            elif issue_id == "price" and unit in ("crore", "crores", "cr"):
                stated_value *= 10000000

            preceding = text[max(0, number.start() - 70):number.start()]
            if re.search(r"≤|<=|at most|no more than|not exceed|below|under|beyond", preceding):
                if value > stated_value:
                    errors.append(f"terms exceed {role}'s stated {issue_id} constraint")
            elif re.search(r"≥|>=|at least|no less than|above|over|cannot be faster than", preceding):
                if value < stated_value:
                    errors.append(f"terms fall below {role}'s stated {issue_id} constraint")
            elif issue_id == "price" and "budget" in text:
                if value > stated_value:
                    errors.append(f"terms exceed {role}'s stated {issue_id} budget")
    return errors
