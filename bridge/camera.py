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
        images = [img for img in (read_image(p) for p in files) if img is not None]
        if not images:
            raise SystemExit(f"--mock-camera: no readable images in {source}")
        # Place each QR in the middle of a camera-sized frame, like a phone held up to the camera.
        self.images = [self._in_frame(img) for img in images]
        self.every = max(every_sec, show_sec + 1)
        self.show = show_sec
        # The first QR appears after `first_after` seconds, once the server and ESP32 links are up.
        self.start = time.monotonic() + first_after
        self.blank = np.full((480, 640, 3), 60, np.uint8)
        cv2.putText(self.blank, "MOCK CAMERA", (150, 250), cv2.FONT_HERSHEY_SIMPLEX, 1.4, (150, 150, 150), 3)
        self.name = f"mock camera ({len(self.images)} image{'s' if len(self.images) > 1 else ''}, every {self.every:g} s)"

    @staticmethod
    def _in_frame(img, size=(640, 480), qr_height=270):
        canvas = np.full((size[1], size[0], 3), 60, np.uint8)
        scale = qr_height / img.shape[0]
        qr = cv2.resize(img, (int(img.shape[1] * scale), qr_height), interpolation=cv2.INTER_AREA)
        qh, qw = qr.shape[:2]
        if qw > size[0]:
            return cv2.resize(img, size)
        y, x = (size[1] - qh) // 2, (size[0] - qw) // 2
        canvas[y:y + qh, x:x + qw] = qr
        return canvas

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

    def detect(self, frame):
        """Return [(text, points)] for every QR seen. text is "" when a QR is visible but
        could not be read yet; points is a 4x2 float array in pixels. Never raises."""
        if frame is None:
            return []
        try:
            if self._zbar is not None:
                gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
                out = []
                for r in self._zbar.decode(gray):
                    if r.type != "QRCODE":
                        continue
                    pts = np.array([(p.x, p.y) for p in r.polygon], np.float32)
                    if len(pts) != 4:
                        x, y, w, h = r.rect
                        pts = np.array([(x, y), (x + w, y), (x + w, y + h), (x, y + h)], np.float32)
                    out.append((r.data.decode("utf-8", "replace"), pts))
                return out
            ok, texts, points, _ = self._cv.detectAndDecodeMulti(frame)
            if not ok or points is None:
                return []
            return [(t or "", np.asarray(p, np.float32).reshape(4, 2)) for t, p in zip(texts, points)]
        except Exception:
            return []

    def decode(self, frame):
        """Return the list of QR texts found in the frame (usually 0 or 1). Never raises."""
        return [t for t, _ in self.detect(frame) if t]


def preview_frame(frame, detections, width=480, quality=70):
    """Small JPEG of the frame for the kiosk, plus the QR outlines scaled to 0..1.

    Returns {"jpg": bytes, "w", "h", "boxes": [{"pts", "read"}]} or None.
    """
    try:
        h, w = frame.shape[:2]
        if w > width:
            small = cv2.resize(frame, (width, int(h * width / w)), interpolation=cv2.INTER_AREA)
        else:
            small = frame
        ok, buf = cv2.imencode(".jpg", small, [cv2.IMWRITE_JPEG_QUALITY, quality])
        if not ok:
            return None
        boxes = [
            {"pts": [[round(float(x) / w, 4), round(float(y) / h, 4)] for x, y in pts], "read": bool(text)}
            for text, pts in detections[:4]
        ]
        return {"jpg": buf.tobytes(), "w": int(small.shape[1]), "h": int(small.shape[0]), "boxes": boxes}
    except Exception:
        return None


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
