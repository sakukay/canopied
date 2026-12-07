"""Sri Lankan NIC and phone number masking utilities (F-17)."""

from __future__ import annotations

import logging
import re
from typing import Any

# Order matters: mask 12-digit NICs before 10-digit local phones.
_NIC_12_RE = re.compile(r"(?<!\d)((?:19|20)\d{2})\d{6}(\d{2})(?!\d)")
_NIC_9_RE = re.compile(r"(?<!\d)(\d{2})\d{5}(\d{2})([VvXx])(?![A-Za-z0-9])")
_PHONE_INTL_RE = re.compile(
    r"(?<!\d)(\+94|0094)[-\s]?0?(?:\d[-\s]?){7}(\d{2})(?!\d)"
)
_PHONE_LOCAL_RE = re.compile(
    r"(?<!\d)(0\d)[-\s]?(?:\d[-\s]?){6}(\d{2})(?!\d)"
)


def redact_pii_in_text(text: str) -> str:
    """Mask 9-digit/12-digit Sri Lankan NICs and phone numbers in text."""
    if not text:
        return text
    masked = _NIC_12_RE.sub(r"\1******\2", text)
    masked = _NIC_9_RE.sub(r"\1*****\2\3", masked)
    masked = _PHONE_INTL_RE.sub(r"\1*******\2", masked)
    masked = _PHONE_LOCAL_RE.sub(r"\1******\2", masked)
    return masked


def redact_pii(value: Any) -> Any:
    """Recursively mask NICs and phone numbers without mutating the input."""
    if isinstance(value, str):
        return redact_pii_in_text(value)
    if isinstance(value, dict):
        return {k: redact_pii(v) for k, v in value.items()}
    if isinstance(value, list):
        return [redact_pii(item) for item in value]
    if isinstance(value, tuple):
        return tuple(redact_pii(item) for item in value)
    return value


def contains_unmasked_pii(text: str) -> bool:
    """Return True if text still contains an unmasked Sri Lankan NIC or phone."""
    if not text:
        return False
    return any(
        pattern.search(text) is not None
        for pattern in (_NIC_12_RE, _NIC_9_RE, _PHONE_INTL_RE, _PHONE_LOCAL_RE)
    )


class PIIRedactingLogFilter(logging.Filter):
    """Logging filter that masks Sri Lankan NICs and phone numbers in log records."""

    def filter(self, record: logging.LogRecord) -> bool:
        if isinstance(record.msg, str):
            record.msg = redact_pii_in_text(record.msg)
        if record.args:
            if isinstance(record.args, dict):
                record.args = {k: redact_pii(v) for k, v in record.args.items()}
            elif isinstance(record.args, tuple):
                record.args = tuple(redact_pii(arg) for arg in record.args)
            else:
                record.args = redact_pii(record.args)
        return True
