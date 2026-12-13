"""Camera side of the bridge: frames in, QR texts out.

    RealCamera     USB webcam through OpenCV, read by a background thread that keeps only the
                   newest frame (no lag from queued frames); reopens on failure
    MockCamera     feeds saved QR images (--mock-camera <file|folder>) on a timer
    QrDecoder      pyzbar if it loads, otherwise OpenCV's built-in QR detector
    ScanDebouncer  the same QR is sent at most once per SCAN_DEBOUNCE_SEC
    SnapshotSaver  keeps a JPEG of every scan in SNAPSHOT_DIR (newest 200)
"""
import logging
import os
import sys
import threading
import time
from pathlib import Path

# Windows Media Foundation opens in about 1 s with this off; with it on, opening can hang for a minute.
# Must be set before cv2 is imported.
os.environ.setdefault("OPENCV_VIDEOIO_MSMF_ENABLE_HW_TRANSFORMS", "0")

import cv2  # noqa: E402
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


def _configure(cap, mjpg):
    cap.set(cv2.CAP_PROP_FRAME_WIDTH, 1280)
    cap.set(cv2.CAP_PROP_FRAME_HEIGHT, 720)
    cap.set(cv2.CAP_PROP_FPS, 30)
    if mjpg:  # after the size: compressed frames give 720p at more than 10 fps over USB 2
        cap.set(cv2.CAP_PROP_FOURCC, cv2.VideoWriter_fourcc(*"MJPG"))
    cap.set(cv2.CAP_PROP_BUFFERSIZE, 1)


def open_capture(index):
    """Open a webcam at 1280x720. Returns (cap, backend name); cap may be unopened.

    Windows: Media Foundation first (a Logi C270 gives 30 fps at 720p), then DirectShow with MJPG
    (15 fps). Plain DirectShow without MJPG only gives 10 fps at 720p: long exposure = blur + lag.
    """
    if sys.platform != "win32":
        cap = cv2.VideoCapture(index)
        if cap.isOpened():
            _configure(cap, mjpg=True)
        return cap, "V4L2"
    for backend, name, mjpg in ((cv2.CAP_MSMF, "Media Foundation", False), (cv2.CAP_DSHOW, "DirectShow", True)):
        cap = cv2.VideoCapture(index, backend)
        if cap.isOpened():
            _configure(cap, mjpg)
            ok, _ = cap.read()
            if ok:
                return cap, name
        cap.release()
    return cv2.VideoCapture(), "none"


class RealCamera:
    """Webcam read by a background thread. read() returns the newest frame only, so slow QR
    decoding or streaming never makes the picture fall behind real time."""

    def __init__(self, index=0):
        self.index = index
        self.name = f"webcam {index}"
        self._cond = threading.Condition()
        self._frame = None
        self._seq = 0
        self._taken = 0
        self._running = True
        self._thread = threading.Thread(target=self._grab_loop, name="camera", daemon=True)
        self._thread.start()

    def _grab_loop(self):
        warned = False
        while self._running:
            cap, backend = open_capture(self.index)
            if not cap.isOpened():
                if not warned:
                    log.warning("camera %d not available (unplugged or used by another app). Retrying...", self.index)
                    warned = True
                time.sleep(3.0)
                continue
            warned = False
            log.info("camera %d opened: %dx%d via %s", self.index,
                     int(cap.get(cv2.CAP_PROP_FRAME_WIDTH)), int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT)), backend)
            fails, count, t0 = 0, 0, time.monotonic()
            while self._running:
                try:
                    ok, frame = cap.read()
                except Exception:
                    ok, frame = False, None
                if not ok or frame is None:
                    fails += 1
                    if fails > 30:  # about 1-2 s without frames: reopen
                        log.warning("camera %d stopped delivering frames, reopening", self.index)
                        break
                    time.sleep(0.02)
                    continue
                fails = 0
                with self._cond:
                    self._frame = frame
                    self._seq += 1
                    self._cond.notify_all()
                count += 1
                if count == 60:
                    log.info("camera %d: %.0f fps", self.index, count / (time.monotonic() - t0))
            cap.release()

    def read(self, timeout=0.5):
        """Return the newest frame not returned before (waits up to `timeout`), or None. Never raises."""
        with self._cond:
            if self._seq == self._taken:
                self._cond.wait(timeout)
            if self._seq == self._taken:
                return None
            self._taken = self._seq
            return self._frame

    def release(self):
        self._running = False
        self._thread.join(timeout=2.0)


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


def preview_frame(frame, detections, width=960, quality=80):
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
        self._saves = 0

    def save_later(self, frame, label):
        """Save in a background thread, so a slow disk never delays the scan."""
        threading.Thread(target=self.save, args=(frame.copy(), label), daemon=True).start()

    def save(self, frame, label):
        """Save frame as <YYYYmmdd-HHMMSS>_<label>.jpg. Returns the path or None."""
        if frame is None:
            return None
        try:
            self.folder.mkdir(parents=True, exist_ok=True)
            safe = "".join(c for c in label if c.isalnum())[:24] or "scan"
            path = self.folder / f"{time.strftime('%Y%m%d-%H%M%S')}_{safe}.jpg"
            write_image(path, frame)
            self._saves += 1
            # Listing 200 files is slow on OneDrive folders, so prune every keep/10 saves (20 for 200).
            if self._saves % max(1, self.keep // 10) == 0:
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
