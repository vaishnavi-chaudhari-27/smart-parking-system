"""Camera helper: find the webcam and check that it can read a QR code.

    python bridge\\tools\\camera_check.py               list cameras, then open a live window
    python bridge\\tools\\camera_check.py --index 1     open camera 1
    python bridge\\tools\\camera_check.py --list        only list cameras
    python bridge\\tools\\camera_check.py --snapshot out.jpg   grab one frame, no window

In the live window, hold a QR (phone screen or paper) 10-20 cm from the camera.
A green box and the decoded text appear when it is read. Press q to quit, s to save a frame.
"""
import argparse
import sys
import time
from pathlib import Path

import cv2

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from camera import QrDecoder, open_capture, write_image  # noqa: E402
from protocol import booking_id_of  # noqa: E402


def list_cameras(max_index=5):
    found = []
    for i in range(max_index):
        cap = open_capture(i)
        if cap.isOpened():
            ok, frame = cap.read()
            if ok and frame is not None:
                h, w = frame.shape[:2]
                found.append((i, w, h))
        cap.release()
    return found


def describe(text):
    """Short, safe description of a QR text (tokens are not printed in full)."""
    parts = text.split(".")
    if len(parts) == 3 and len(parts[0]) == 24:
        return f"SmartPark pass, booking {booking_id_of(text)}"
    return f"other QR: {text[:40]}"


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--index", type=int, default=None)
    ap.add_argument("--list", action="store_true")
    ap.add_argument("--snapshot", metavar="FILE")
    args = ap.parse_args()

    print("Looking for cameras (index 0-4)...")
    cams = list_cameras()
    if not cams:
        print("No camera found. Plug in the webcam, close other apps using it (Teams, Camera app), try again.")
        return 1
    for i, w, h in cams:
        print(f"  camera {i}: {w}x{h}")
    if args.list:
        return 0

    index = args.index if args.index is not None else cams[-1][0]  # an external USB webcam is usually the last one
    decoder = QrDecoder()
    print(f"Using camera {index}, QR decoder: {decoder.name}. Set CAMERA_INDEX={index} in bridge/.env to use it in the bridge.")
    cap = open_capture(index)
    if not cap.isOpened():
        print(f"Camera {index} cannot be opened.")
        return 1

    if args.snapshot:
        frame = None
        for _ in range(15):  # let auto-exposure settle
            ok, frame = cap.read()
        cap.release()
        if frame is None:
            print("No frame received.")
            return 1
        write_image(args.snapshot, frame)
        texts = decoder.decode(frame)
        print(f"Saved {args.snapshot}. QR found: {[describe(t) for t in texts] or 'none'}")
        return 0

    last_print = {}
    det = cv2.QRCodeDetectorAruco() if hasattr(cv2, "QRCodeDetectorAruco") else cv2.QRCodeDetector()
    while True:
        ok, frame = cap.read()
        if not ok or frame is None:
            time.sleep(0.05)
            continue
        view = frame.copy()
        ok_multi, texts, points = False, [], None
        try:
            ok_multi, texts, points, _ = det.detectAndDecodeMulti(frame)
        except Exception:
            pass
        if ok_multi and points is not None:
            for text, pts in zip(texts, points):
                color = (0, 200, 0) if text else (0, 165, 255)
                cv2.polylines(view, [pts.astype(int)], True, color, 3)
                if text:
                    label = describe(text)
                    x, y = pts[0].astype(int)
                    cv2.putText(view, label, (int(x), max(20, int(y) - 10)), cv2.FONT_HERSHEY_SIMPLEX, 0.6, color, 2)
                    if time.monotonic() - last_print.get(text, 0) > 3:
                        print(f"QR read: {label}")
                        last_print[text] = time.monotonic()
        cv2.putText(view, "Hold a QR 10-20 cm away. q = quit, s = save", (10, 25), cv2.FONT_HERSHEY_SIMPLEX, 0.6, (255, 255, 255), 2)
        cv2.imshow(f"Camera check (camera {index})", view)
        key = cv2.waitKey(1) & 0xFF
        if key == ord("q"):
            break
        if key == ord("s"):
            name = f"camera_check_{time.strftime('%H%M%S')}.jpg"
            write_image(name, frame)
            print(f"saved {name}")
    cap.release()
    cv2.destroyAllWindows()
    return 0


if __name__ == "__main__":
    sys.exit(main())
