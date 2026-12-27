"""SmartPark gate bridge: ESP32 (USB serial) + webcam (QR)  <->  server (/gateway).

It makes no business decisions. It only:
  - forwards ESP32 `EVT:` lines to the server (gw:event) and server commands to the ESP32,
  - decodes QR codes from the webcam and sends them to the server (gw:scan),
  - keeps both links alive (heartbeats, automatic reconnects).

Run (from the project root, with the venv active):
    python bridge\\bridge.py                                   real ESP32 + real webcam
    python bridge\\bridge.py --mock-serial --mock-camera bridge\\mock_qr
    python bridge\\bridge.py --help
"""
import argparse
import logging
import os
import sys
import threading
import time
from collections import deque
from pathlib import Path

import socketio
from dotenv import load_dotenv

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

from camera import MockCamera, QrDecoder, RealCamera, ScanDebouncer, SnapshotSaver, preview_frame  # noqa: E402
from protocol import booking_id_of, format_command, is_valid_command, parse_ack, parse_event  # noqa: E402
from serial_link import MockEsp32, RealSerial  # noqa: E402

NS = "/gateway"
HB_EVERY_SEC = 2.0
ESP_SILENT_SEC = 6.0  # no line from the ESP32 for this long = ESP32 offline
ACK_TIMEOUT_SEC = 3.0
OFFLINE_QUEUE_MAX = 50  # ESP32 events kept while the server is unreachable, replayed on reconnect
OFFLINE_QUEUE_SEC = 120.0  # older ones are dropped (the server has moved on by then)

log = logging.getLogger("bridge")


class PendingAcks:
    """Matches `ACK:<cmd>` lines from the ESP32 to the server's command reqIds (FIFO per command)."""

    def __init__(self):
        self._items = deque()
        self._lock = threading.Lock()

    def add(self, cmd, req_id):
        with self._lock:
            self._items.append((cmd, req_id, time.monotonic()))

    def match(self, cmd):
        with self._lock:
            for i, (c, req_id, _) in enumerate(self._items):
                if c == cmd:
                    del self._items[i]
                    return req_id
        return None

    def expired(self, timeout=ACK_TIMEOUT_SEC):
        now, out = time.monotonic(), []
        with self._lock:
            while self._items and now - self._items[0][2] > timeout:
                out.append(self._items.popleft())
        return out


class Bridge:
    def __init__(self, args):
        self.args = args
        self.sio = socketio.Client(reconnection=True, reconnection_delay=1, reconnection_delay_max=10)
        self.server_ok = False
        self.last_esp_line = 0.0
        self.acks = PendingAcks()
        self.running = True
        self.last_result = ""  # shown in the preview window
        self._last_connect_error = None
        # Live preview for the kiosk: sent only while a kiosk is open (server says so with gw:stream),
        # at most stream_fps frames/s, and at most stream_inflight frames not yet confirmed by the server
        # (a far-away VPS takes ~0.2-0.3 s to confirm; waiting for each one capped the preview at ~3 fps).
        self.stream_on = False
        self._frames_in_flight = []  # send times of frames the server has not confirmed yet
        self._last_frame_sent = 0.0
        self._scan_sent_at = {}  # booking id -> time the scan was sent (to log how long the server took)
        self._offline_events = deque(maxlen=OFFLINE_QUEUE_MAX)  # (time, event) not delivered yet

        if args.mock_serial:
            self.link = MockEsp32(self.on_serial_line)
        else:
            self.link = RealSerial(args.serial_port, self.on_serial_line)

        self.camera = None
        if args.mock_camera:
            self.camera = MockCamera(args.mock_camera, every_sec=args.mock_camera_every)
        elif not args.no_camera:
            self.camera = RealCamera(args.camera_index)
        self.decoder = QrDecoder()
        self.debouncer = ScanDebouncer(args.debounce)
        self.snapshots = SnapshotSaver(args.snapshot_dir)
        self._setup_socket()

    # ---------------- server link ----------------
    def _setup_socket(self):
        sio = self.sio

        @sio.on("connect", namespace=NS)
        def _connect():
            self.server_ok = True
            self._last_connect_error = None
            log.info("connected to server %s", self.args.server)
            self._send_hb()
            self._replay_offline_events()

        @sio.on("disconnect", namespace=NS)
        def _disconnect(*_):
            self.server_ok = False
            self.stream_on = False
            log.warning("server connection lost, reconnecting...")

        @sio.on("connect_error", namespace=NS)
        def _connect_error(data=None):
            self.server_ok = False
            msg = data.get("message") if isinstance(data, dict) else data
            if msg == self._last_connect_error:
                return  # already reported; keep retrying quietly
            self._last_connect_error = msg
            if msg == "unauthorized":
                log.error("server rejected the bridge: GATEWAY_TOKEN in bridge/.env does not match server/.env")
            else:
                log.warning("cannot reach server (%s), retrying...", msg)

        @sio.on("gw:stream", namespace=NS)
        def _stream(data):
            on = bool((data or {}).get("on")) and self.args.stream_fps > 0 and self.camera is not None
            if on != self.stream_on:
                log.info("kiosk camera preview %s", "ON (a kiosk is open)" if on else "off")
            self.stream_on = on

        @sio.on("gw:cmd", namespace=NS)
        def _command(data):
            cmd, req_id = (data or {}).get("cmd"), (data or {}).get("reqId")
            if not is_valid_command(cmd):
                log.warning("ignored unknown command from server: %r", cmd)
                return
            if self.link.write(format_command(cmd)):
                self.acks.add(cmd, req_id)
                log.info("command -> ESP32: %s", cmd)
            else:
                log.warning("command %s NOT delivered: ESP32 not connected", cmd)

    def _connect_loop(self):
        while self.running:
            try:
                self.sio.connect(
                    self.args.server,
                    namespaces=[NS],
                    auth={"token": self.args.token},
                    wait_timeout=10,
                    retry=True,
                )
                self.sio.wait()  # returns when the client gives up or is disconnected for good
            except Exception as exc:
                if self.running:
                    log.warning("server connect failed (%s), retrying in 3 s", exc)
            if self.running:
                time.sleep(3)

    def _emit(self, event, data, callback=None):
        if not self.server_ok:
            return False
        try:
            self.sio.emit(event, data, namespace=NS, callback=callback)
            return True
        except Exception as exc:
            log.debug("emit %s failed: %s", event, exc)
            return False

    def esp_online(self):
        return self.link.connected and time.monotonic() - self.last_esp_line < ESP_SILENT_SEC

    def _send_hb(self):
        self._emit("gw:hb", {"espOnline": self.esp_online()})

    def _heartbeat_loop(self):
        was_online = None
        while self.running:
            self.link.write("CMD:PING\n")  # host heartbeat for the ESP32 watchdog
            self._send_hb()
            online = self.esp_online()
            if online != was_online:
                log.info("ESP32 %s", "online" if online else "OFFLINE (no data from the board)")
                was_online = online
            for cmd, _, _ in self.acks.expired():
                log.warning("no ACK from ESP32 for %s", cmd)
            time.sleep(HB_EVERY_SEC)

    # ---------------- ESP32 link ----------------
    def on_serial_line(self, line):
        self.last_esp_line = time.monotonic()
        ack = parse_ack(line)
        if ack is not None:
            if ack != "PING":
                req_id = self.acks.match(ack)
                if req_id:
                    self._emit("gw:ack", {"reqId": req_id})
            return
        if line.startswith("TEST:"):
            log.info("self-test: %s", line)
            return
        evt = parse_event(line)
        if evt is None:
            log.debug("serial: %s", line)  # boot ROM text, INFO lines, etc.
            return
        if evt["type"] != "HB":
            log.info("ESP32 -> %s", line)
        if evt["type"] == "HB":
            self._emit("gw:event", evt)
        elif not self._emit("gw:event", evt):
            # e.g. ENTRY_DONE or a slot change while the link is down: keep it, send it on reconnect.
            self._offline_events.append((time.monotonic(), evt))
            log.warning("server offline: event queued (%s)", line)

    def _replay_offline_events(self):
        now = time.monotonic()
        sent = 0
        while self._offline_events:
            at, evt = self._offline_events.popleft()
            if now - at <= OFFLINE_QUEUE_SEC and self._emit("gw:event", evt):
                sent += 1
        if sent:
            log.info("replayed %d ESP32 event(s) queued while the server was offline", sent)

    # ---------------- camera ----------------
    def on_qr(self, token, frame):
        if not self.debouncer.should_send(token):
            return
        bid = booking_id_of(token)
        if not self.server_ok:
            log.warning("QR %s seen, but the server is offline: not sent", bid)
            self.last_result = "Server offline"
        else:
            # Send first: the gate, kiosk and voice react as soon as possible.
            self._scan_sent_at[bid] = time.monotonic()
            self._emit("gw:scan", {"token": token}, callback=lambda res=None: self.on_scan_result(bid, res))
            log.info("QR scanned (booking %s) -> server", bid)
        self.snapshots.save_later(frame, bid)

    def on_scan_result(self, bid, res):
        res = res or {}
        result, reason, slot = res.get("result"), res.get("reason"), res.get("slot")
        text = f"{result}" + (f" slot {slot}" if slot else "") + (f" ({reason})" if reason else "")
        sent = self._scan_sent_at.pop(bid, None)
        took = f" in {(time.monotonic() - sent) * 1000:.0f} ms" if sent else ""
        log.info("scan result for %s: %s%s", bid, text, took)
        self.last_result = text
        if isinstance(self.link, MockEsp32) and result in ("ENTRY", "EXIT"):
            self.link.expect_car(result, slot)

    def camera_loop(self):
        if self.camera is None:
            while self.running:
                time.sleep(0.5)
            return
        log.info("camera: %s, QR decoder: %s", self.camera.name, self.decoder.name)
        show = self.args.show
        if show:
            import cv2
        while self.running:
            frame = self.camera.read()
            if frame is None:
                continue
            detections = self.decoder.detect(frame)
            for text, _ in detections:
                if text:
                    self.on_qr(text, frame)
            self._maybe_stream(frame, detections)
            if show:
                view = frame.copy()
                status = f"server {'OK' if self.server_ok else 'OFFLINE'} | ESP32 {'OK' if self.esp_online() else 'OFFLINE'}"
                cv2.putText(view, status, (10, 28), cv2.FONT_HERSHEY_SIMPLEX, 0.7, (0, 140, 0), 2)
                if self.last_result:
                    cv2.putText(view, f"last scan: {self.last_result}", (10, 58), cv2.FONT_HERSHEY_SIMPLEX, 0.7, (200, 60, 0), 2)
                cv2.imshow("SmartPark bridge (press q to quit)", view)
                if cv2.waitKey(1) & 0xFF == ord("q"):
                    self.running = False

    def _maybe_stream(self, frame, detections):
        if not (self.stream_on and self.server_ok):
            return
        now = time.monotonic()
        # 0.85: the camera loop ticks every ~33 ms, so an exact 66.7 ms wait would round up to 100 ms (10 fps).
        if now - self._last_frame_sent < 0.85 / self.args.stream_fps:
            return
        self._frames_in_flight = [t for t in self._frames_in_flight if now - t < 2.0]  # forget lost ones
        if len(self._frames_in_flight) >= self.args.stream_inflight:
            return  # too many frames not confirmed yet: skip this one (slow network)
        payload = preview_frame(frame, detections, width=self.args.stream_width, quality=self.args.stream_quality)
        if payload is None:
            return
        self._last_frame_sent = now
        self._frames_in_flight.append(now)

        def done(*_, sent=now):  # runs on the Socket.io thread
            try:
                self._frames_in_flight.remove(sent)
            except ValueError:
                pass  # already forgotten (older than 2 s)

        if not self._emit("gw:frame", payload, callback=done):
            done()

    # ---------------- console (mock helpers) ----------------
    def _console_loop(self):
        for line in sys.stdin:
            if not self.running:
                break
            reply = self.link.handle_console(line)
            if reply:
                log.info("mock: %s", reply)

    # ---------------- lifecycle ----------------
    def run(self):
        log.info("SmartPark bridge starting: server %s, serial %s, camera %s",
                 self.args.server,
                 "MOCK" if self.args.mock_serial else (self.args.serial_port or "auto-detect"),
                 "MOCK" if self.args.mock_camera else ("off" if self.args.no_camera else self.args.camera_index))
        self.link.start()
        threading.Thread(target=self._connect_loop, name="server", daemon=True).start()
        threading.Thread(target=self._heartbeat_loop, name="heartbeat", daemon=True).start()
        if self.args.mock_serial and sys.stdin and sys.stdin.isatty():
            log.info("mock ESP32 console: type park N | leave N | wrong N | nocar | status, then Enter")
            threading.Thread(target=self._console_loop, name="console", daemon=True).start()
        try:
            self.camera_loop()
        except KeyboardInterrupt:
            pass
        finally:
            self.shutdown()

    def shutdown(self):
        self.running = False
        log.info("stopping bridge")
        try:
            self.sio.disconnect()
        except Exception:
            pass
        self.link.stop()
        if self.camera is not None:
            self.camera.release()


def parse_args(argv=None):
    load_dotenv(HERE / ".env")
    env = os.environ.get
    p = argparse.ArgumentParser(description="SmartPark gate bridge (ESP32 + webcam <-> server)")
    p.add_argument("--server", default=env("SERVER_URL", "http://localhost:3000"), help="server URL (default from bridge/.env)")
    p.add_argument("--serial-port", default=env("SERIAL_PORT", ""), help="COM port, empty = auto-detect the ESP32")
    p.add_argument("--camera-index", type=int, default=int(env("CAMERA_INDEX", "0") or 0))
    p.add_argument("--debounce", type=float, default=float(env("SCAN_DEBOUNCE_SEC", "4") or 4))
    p.add_argument("--snapshot-dir", default=str((HERE / env("SNAPSHOT_DIR", "./snapshots")).resolve()))
    p.add_argument("--mock-serial", action="store_true", help="simulate the ESP32 (no hardware)")
    p.add_argument("--mock-camera", metavar="PATH", help="feed QR images from a file or folder instead of the webcam")
    p.add_argument("--mock-camera-every", type=float, default=25.0, metavar="SEC", help="mock camera: show the next QR every SEC seconds")
    p.add_argument("--no-camera", action="store_true", help="run without any camera")
    p.add_argument("--show", action="store_true", help="also show a local camera window (the kiosk shows the camera anyway)")
    p.add_argument("--stream-fps", type=float, default=float(env("KIOSK_STREAM_FPS", "15") or 0), metavar="N",
                   help="camera preview frames per second sent to the kiosk (0 = off, default 15)")
    p.add_argument("--stream-width", type=int, default=int(env("KIOSK_STREAM_WIDTH", "800") or 800), metavar="PX",
                   help="width of the kiosk preview in pixels (default 800)")
    p.add_argument("--stream-quality", type=int, default=int(env("KIOSK_STREAM_QUALITY", "75") or 75), metavar="Q",
                   help="JPEG quality of the kiosk preview, 1-100 (default 75, ~30 KB per frame)")
    p.add_argument("--stream-inflight", type=int, default=int(env("KIOSK_STREAM_INFLIGHT", "4") or 4), metavar="N",
                   help="preview frames allowed on the way before the server confirms (default 4; 1 = wait for each)")
    p.add_argument("--verbose", action="store_true", help="also print raw serial lines")
    args = p.parse_args(argv)
    args.token = env("GATEWAY_TOKEN", "")
    return args


def main(argv=None):
    args = parse_args(argv)
    logging.basicConfig(
        level=logging.DEBUG if args.verbose else logging.INFO,
        format="%(asctime)s %(name)-7s %(message)s",
        datefmt="%H:%M:%S",
    )
    for noisy in ("socketio", "engineio", "urllib3", "websocket"):
        logging.getLogger(noisy).setLevel(logging.WARNING)
    if not args.token or args.token == "change-me":
        log.error("GATEWAY_TOKEN is missing: copy bridge/.env.example to bridge/.env and set it to the server's value")
        return 2
    Bridge(args).run()
    return 0


if __name__ == "__main__":
    sys.exit(main())
