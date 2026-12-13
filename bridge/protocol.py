"""Serial protocol between the ESP32 and the bridge (context.md Section 6).

ESP32 -> bridge:  EVT:<TYPE>:...  ACK:<command>  TEST:<name>:<PASS|FAIL>:<detail>
bridge -> ESP32:  CMD:<command>\\n

This module only turns text into dicts and back. It has no I/O, so it is easy to test.
"""
import re

GATE_STATES = {"OPENED", "CLOSED", "ENTRY_DONE", "EXIT_DONE", "TIMEOUT"}
SLOT_STATES = {"OCCUPIED", "FREE"}
IR_SENSORS = {"OUTER", "INNER"}

# Commands the server may send. Anything else is refused, so a bad message can never
# reach the hardware as an unexpected command.
_COMMAND_RE = re.compile(r"^(GATE:(OPEN|CLOSE)|BUZZ:(ON|OFF)|BUZZ:BEEP:\d{1,4}|PING|TEST:ALL)$")


def _int(text):
    try:
        return int(text)
    except (TypeError, ValueError):
        return None


def _float(text):
    try:
        return float(text)
    except (TypeError, ValueError):
        return None


def parse_event(line):
    """Turn one `EVT:` line into the event dict the server expects (gw:event).

    Returns None for lines that are not events (ACK/TEST lines, boot ROM noise).
    A malformed EVT line becomes {"type": "MALFORMED", "raw": line} so the server
    still logs it, and the bridge never crashes on a bad line.
    """
    line = line.strip()
    if not line.startswith("EVT:"):
        return None
    parts = line.split(":")
    kind = parts[1] if len(parts) > 1 else ""
    bad = {"type": "MALFORMED", "raw": line}

    if kind == "HB":
        return {"type": "HB", "uptimeMs": _int(parts[2]) if len(parts) > 2 else None}

    if kind == "BOOT":
        return {"type": "BOOT", "version": ":".join(parts[2:]), "raw": line}

    if kind == "SLOT":
        if len(parts) < 4:
            return bad
        slot, state = _int(parts[2]), parts[3]
        if slot not in (1, 2) or state not in SLOT_STATES:
            return bad
        dist = _float(parts[4]) if len(parts) > 4 else None
        return {"type": "SLOT", "slot": slot, "state": state, "dist": dist, "raw": line}

    if kind == "GATE":
        if len(parts) < 3 or parts[2] not in GATE_STATES:
            return bad
        return {"type": "GATE", "state": parts[2], "raw": line}

    if kind == "IR":
        if len(parts) < 4 or parts[2] not in IR_SENSORS or parts[3] not in ("0", "1"):
            return bad
        return {"type": "IR", "sensor": parts[2], "state": int(parts[3]), "raw": line}

    if kind == "ERR":
        return {"type": "ERR", "code": ":".join(parts[2:]), "raw": line}

    return {"type": kind or "MALFORMED", "raw": line}


def parse_ack(line):
    """`ACK:GATE:OPEN` -> "GATE:OPEN" (also accepts `ACK:CMD:GATE:OPEN`). Else None."""
    line = line.strip()
    if not line.startswith("ACK:"):
        return None
    cmd = line[4:]
    if cmd.startswith("CMD:"):
        cmd = cmd[4:]
    return cmd or None


def is_valid_command(cmd):
    return isinstance(cmd, str) and bool(_COMMAND_RE.match(cmd))


def format_command(cmd):
    """"GATE:OPEN" -> "CMD:GATE:OPEN\\n". Raises ValueError for unknown commands."""
    if not is_valid_command(cmd):
        raise ValueError(f"refusing unknown command {cmd!r}")
    return f"CMD:{cmd}\n"


def booking_id_of(token):
    """First part of a QR token (`<bookingId>.<nonce>.<sig>`), safe to print in logs."""
    head = str(token).split(".", 1)[0]
    return head[:24] if head else "?"
