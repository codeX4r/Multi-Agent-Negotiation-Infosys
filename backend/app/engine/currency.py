"""Currency normalization helpers for negotiation messages."""

import re
import unicodedata


_CURRENCY_CODES = r"INR|USD|EUR|GBP|JPY|CAD|AUD"
_CURRENCY_WORDS = r"rupees?|dollars?|euros?|pounds?|yen"
_AMOUNT = r"\d[\d,]*(?:\.\d+)?"


def _format_indian_amount(amount: str) -> str:
    integer, decimal, fraction = amount.partition(".")
    digits = integer.replace(",", "")
    if len(digits) <= 3:
        grouped = digits
    else:
        groups = [digits[-3:]]
        remaining = digits[:-3]
        while remaining:
            groups.insert(0, remaining[-2:])
            remaining = remaining[:-2]
        grouped = ",".join(groups)
    return grouped + (decimal + fraction if decimal else "")


def normalize_inr_message(message: str) -> str:
    """Normalize currency symbols and labels in generated text to INR."""
    message = "".join(
        "₹" if unicodedata.category(char) == "Sc" and char != "₹" else char
        for char in message
    )
    currency_label = rf"(?:{_CURRENCY_CODES}|{_CURRENCY_WORDS})"
    message = re.sub(
        rf"\b{currency_label}\.?\s*(?={_AMOUNT}\b)",
        "₹",
        message,
        flags=re.IGNORECASE,
    )
    message = re.sub(
        rf"(?P<amount>{_AMOUNT})\s+{currency_label}\b",
        r"₹\g<amount>",
        message,
        flags=re.IGNORECASE,
    )
    return re.sub(
        rf"₹(?P<amount>{_AMOUNT})",
        lambda match: "₹" + _format_indian_amount(match.group("amount")),
        message,
    )
