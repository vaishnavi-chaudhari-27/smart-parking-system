"""Camera side of the bridge: frames in, QR texts out.

    RealCamera     USB webcam through OpenCV (DirectShow on Windows), reopens on failure
    MockCamera     feeds saved QR images (--mock-camera <file|folder>) on a timer
    QrDecoder      pyzbar if it loads, otherwise OpenCV's built-in QR detector
    ScanDebouncer  the same QR is sent at most once per SCAN_DEBOUNCE_SEC
    SnapshotSaver  keeps a JPEG of every scan in SNAPSHOT_DIR (newest 200)
"""
import logging
import os
import sys
import time
from pathlib import Path

import cv2
import numpy as np

log = logging.getLogger("camera")

IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".bmp"}


def read_image(path):
    """cv2.imread that also works with non-ASCII Windows paths."""
    data = np.fromfile(str(path), dtype=np.uint8)
    return cv2.imdecode(data, cv2.IMREAD_COLOR) if data.size else None


def write_image(path, frame):
    ok, buf = cv2.imencode(Path(path).suffix or ".jpg", frame)
    if ok:
        buf.tofile(str(path))
    return ok


def open_capture(index):
    """Open a webcam. DirectShow opens fast and reliably on Windows."""
    if sys.platform == "win32":
        cap = cv2.VideoCapture(index, cv2.CAP_DSHOW)
    else:
        cap = cv2.VideoCapture(index)
    if cap.isOpened():
        cap.set(cv2.CAP_PROP_FRAME_WIDTH, 1280)
        cap.set(cv2.CAP_PROP_FRAME_HEIGHT, 720)
    return cap


class RealCamera:
    def __init__(self, index=0):
        self.index = index
        self.cap = None
        self._fails = 0
        self._next_try = 0.0
        self._warned = False
        self.name = f"webcam {index}"

    def read(self):
        """Return a BGR frame, or None (camera missing or a bad frame). Never raises."""
        now = time.monotonic()
        if self.cap is None:
            if now < self._next_try:
                time.sleep(0.05)
                return None
            self.cap = open_capture(self.index)
            if not self.cap.isOpened():
                self.cap.release()
                self.cap = None
                self._next_try = now + 3.0
                if not self._warned:
                    log.warning("camera %d not available (unplugged or used by another app). Retrying...", self.index)
                    self._warned = True
                return None
            w = int(self.cap.get(cv2.CAP_PROP_FRAME_WIDTH))
            h = int(self.cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
            log.info("camera %d opened (%dx%d)", self.index, w, h)
            self._warned, self._fails = False, 0
        try:
            ok, frame = self.cap.read()
        except Exception:
            ok, frame = False, None
        if ok and frame is not None:
            self._fails = 0
            return frame
        self._fails += 1
        if self._fails > 30:  # about 1-2 s of failures: reopen
            log.warning("camera %d stopped delivering frames, reopening", self.index)
            self.release()
        return None

    def release(self):
        if self.cap is not None:
            self.cap.release()
            self.cap = None


class MockCamera:
    """Shows each QR image for `show_sec`, then an empty frame for `every_sec - show_sec`.

    With one image and every_sec=25 this gives (after a 5 s start delay): entry scan, 25 s later exit scan
    (the server ignores an exit within 15 s of entry), then entry again, and so on.
    """

    def __init__(self, source, every_sec=25.0, show_sec=2.0, first_after=5.0):
        path = Path(source)
        files = sorted(p for p in path.iterdir() if p.suffix.lower() in IMAGE_EXTS) if path.is_dir() else [path]
        self.images = [img for img in (read_image(p) for p in files) if img is not None]
        if not self.images:
            raise SystemExit(f"--mock-camera: no readable images in {source}")
        self.every = max(every_sec, show_sec + 1)
        self.show = show_sec
        # The first QR appears after `first_after` seconds, once the server and ESP32 links are up.
        self.start = time.monotonic() + first_after
        self.blank = np.full((480, 640, 3), 235, np.uint8)
        self.name = f"mock camera ({len(self.images)} image{'s' if len(self.images) > 1 else ''}, every {self.every:g} s)"

    def read(self):
        time.sleep(0.1)  # about 10 fps is plenty
        t = time.monotonic() - self.start
        if t < 0:
            return self.blank
        cycle = int(t // self.every)
        if t % self.every < self.show:
            return self.images[cycle % len(self.images)]
        return self.blank

    def release(self):
        pass


class QrDecoder:
    def __init__(self):
        self._zbar = None
        try:
            from pyzbar import pyzbar  # needs the zbar DLL (VC++ 2013 runtime on Windows)

            pyzbar.decode(np.zeros((10, 10), np.uint8))
            self._zbar = pyzbar
            self.name = "pyzbar"
        except Exception:
            self.name = "OpenCV"
        if hasattr(cv2, "QRCodeDetectorAruco"):
            self._cv = cv2.QRCodeDetectorAruco()
        else:
            self._cv = cv2.QRCodeDetector()

    def decode(self, frame):
        """Return the list of QR texts found in the frame (usually 0 or 1). Never raises."""
        if frame is None:
            return []
        try:
            if self._zbar is not None:
                gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
                found = self._zbar.decode(gray)
                return [r.data.decode("utf-8", "replace") for r in found if r.type == "QRCODE" and r.data]
            ok, texts, points, _ = self._cv.detectAndDecodeMulti(frame)
            return [t for t in texts if t] if ok else []
        except Exception:
            return []


class ScanDebouncer:
    """Lets each distinct QR text through at most once per `window` seconds."""

    def __init__(self, window=4.0):
        self.window = window
        self._last = {}

    def should_send(self, token, now=None):
        now = time.monotonic() if now is None else now
        last = self._last.get(token)
        if last is not None and now - last < self.window:
            return False
        self._last[token] = now
        if len(self._last) > 500:  # forget old entries
            self._last = {k: v for k, v in self._last.items() if now - v < self.window}
        return True


class SnapshotSaver:
    def __init__(self, folder, keep=200):
        self.folder = Path(folder)
        self.keep = keep

    def save(self, frame, label):
        """Save frame as <YYYYmmdd-HHMMSS>_<label>.jpg. Returns the path or None."""
        if frame is None:
            return None
        try:
            self.folder.mkdir(parents=True, exist_ok=True)
            safe = "".join(c for c in label if c.isalnum())[:24] or "scan"
            path = self.folder / f"{time.strftime('%Y%m%d-%H%M%S')}_{safe}.jpg"
            write_image(path, frame)
            self._prune()
            return path
        except Exception as exc:
            log.warning("snapshot not saved: %s", exc)
            return None

    def _prune(self):
        files = sorted(self.folder.glob("*.jpg"), key=os.path.getmtime)
        for old in files[: max(0, len(files) - self.keep)]:
            try:
                old.unlink()
            except OSError:
                pass
