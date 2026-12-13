"""Create a paid booking through the public API and save its QR pass as a PNG.

The booking starts now (the current 15-minute step, server clock) and lasts --minutes.
Used to feed the bridge's mock camera:
    python bridge\\tools\\make_test_qr.py                 slot 1, 60 min, saves bridge\\mock_qr\\<bookingId>.png
    python bridge\\tools\\make_test_qr.py --slot 2 --minutes 30 --server http://localhost:3000

The PNG is a real, valid pass for that server's database (bridge/mock_qr is git-ignored).
"""
import argparse
import base64
import datetime as dt
import json
import os
import random
import sys
import urllib.error
import urllib.request
from pathlib import Path

from dotenv import load_dotenv

HERE = Path(__file__).resolve().parents[1]


def call(method, url, body=None):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(url, data=data, method=method, headers={"content-type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=15) as res:
            return json.loads(res.read())
    except urllib.error.HTTPError as err:
        detail = err.read().decode("utf-8", "replace")
        raise SystemExit(f"{method} {url} failed: HTTP {err.code} {detail}")
    except urllib.error.URLError as err:
        raise SystemExit(f"cannot reach {url}: {err.reason}. Is the server running?")


def main():
    load_dotenv(HERE / ".env")
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--server", default=os.environ.get("SERVER_URL", "http://localhost:3000"))
    ap.add_argument("--slot", type=int, choices=(1, 2), default=1)
    ap.add_argument("--minutes", type=int, default=60, help="length of the booking (multiple of 15, at least 30)")
    ap.add_argument("--name", default="Test Driver")
    ap.add_argument("--out", default=str(HERE / "mock_qr"))
    args = ap.parse_args()

    api = args.server.rstrip("/") + "/api"
    vehicle = f"MH12QR{random.randint(1000, 9999)}"
    cfg = call("GET", f"{api}/config")
    now = dt.datetime.fromisoformat(cfg["now"].replace("Z", "+00:00"))
    step = cfg["stepMin"] * 60
    start = dt.datetime.fromtimestamp(int(now.timestamp()) // step * step, dt.timezone.utc)
    end = start + dt.timedelta(minutes=args.minutes)
    iso = lambda d: d.isoformat().replace("+00:00", "Z")
    booking = call("POST", f"{api}/bookings", {
        "name": args.name, "mobile": "9876543210", "email": "test@example.com", "vehicleNo": vehicle,
        "slot": args.slot, "startAt": iso(start), "endAt": iso(end), "payMethod": "UPI",
    })
    bid = booking["id"]
    data_url = booking.get("qrDataUrl")
    if not data_url:
        raise SystemExit("payment did not return a QR (unexpected server response)")
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    path = out / f"{bid}.png"
    path.write_bytes(base64.b64decode(data_url.split(",", 1)[1]))
    print(f"Booking {bid} (slot {args.slot}, {vehicle}, {args.minutes} min, Rs {booking['amount']}) paid. QR saved to {path}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
