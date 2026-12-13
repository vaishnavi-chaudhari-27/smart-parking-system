"""Transport to the ESP32: the real USB serial port, or a simulated ESP32 (--mock-serial).

Both classes have the same interface, so the rest of the bridge does not care which
one it is talking to:
    link.start()              start the background thread
    link.write("CMD:PING\\n") send one line (returns False if not connected)
    link.connected            True while the port is open
    link.stop()
and they call on_line(text) for every line received from the ESP32.
"""
import heapq
import itertools
import logging
import threading
import time

log = logging.getLogger("serial")

# USB-to-serial chips used on ESP32 dev boards: CP2102 (ours), CH340 as a fallback.
KNOWN_USB_IDS = [(0x10C4, 0xEA60), (0x1A86, 0x7523), (0x1A86, 0x55D4)]


def find_esp32_port():
    """Return the COM port of the first ESP32-looking USB serial device, or None."""
    from serial.tools import list_ports

    ports = list(list_ports.comports())
    for vid, pid in KNOWN_USB_IDS:
        for p in ports:
            if p.vid == vid and p.pid == pid:
                return p.device
    for p in ports:
        text = f"{p.description} {p.manufacturer}".upper()
        if "CP210" in text or "CH340" in text or "SILICON LABS" in text:
            return p.device
    return None


class RealSerial:
    """The ESP32 over USB serial, with automatic (re)connect."""

    def __init__(self, port, on_line, baud=115200):
        self.port_setting = port  # "" means auto-detect
        self.on_line = on_line
        self.baud = baud
        self._ser = None
        self._lock = threading.Lock()
        self._running = False
        self._thread = None
        self.port = None

    @property
    def connected(self):
        return self._ser is not None

    def start(self):
        self._running = True
        self._thread = threading.Thread(target=self._run, name="serial", daemon=True)
        self._thread.start()

    def stop(self):
        self._running = False
        self._close()

    def write(self, text):
        with self._lock:
            if self._ser is None:
                return False
            try:
                self._ser.write(text.encode("ascii"))
                return True
            except Exception as exc:  # port vanished (cable pulled)
                log.warning("write failed: %s", exc)
                return False

    # ---------------- internals ----------------
    def _open(self):
        import serial

        port = self.port_setting or find_esp32_port()
        if not port:
            return False
        ser = serial.Serial()
        ser.port = port
        ser.baudrate = self.baud
        ser.timeout = 0.2
        # Keep DTR/RTS released: on ESP32 boards these lines drive EN/BOOT, and
        # asserting them on open would reset the board.
        ser.dtr = False
        ser.rts = False
        ser.open()
        with self._lock:
            self._ser = ser
        self.port = port
        log.info("ESP32 serial connected on %s at %d baud", port, self.baud)
        return True

    def _close(self):
        with self._lock:
            ser, self._ser = self._ser, None
        if ser is not None:
            try:
                ser.close()
            except Exception:
                pass

    def _run(self):
        backoff = 1.0
        warned = False
        buf = b""
        while self._running:
            if self._ser is None:
                try:
                    if self._open():
                        backoff, warned, buf = 1.0, False, b""
                        continue
                    if not warned:
                        log.warning("ESP32 not found (is it plugged in? is the Serial Monitor closed?). Retrying...")
                        warned = True
                except Exception as exc:
                    if not warned:
                        log.warning("cannot open serial port: %s. Retrying...", exc)
                        warned = True
                time.sleep(backoff)
                backoff = min(backoff * 2, 5.0)
                continue
            try:
                chunk = self._ser.read(self._ser.in_waiting or 1)
            except Exception as exc:
                log.warning("ESP32 serial disconnected: %s", exc)
                self._close()
                continue
            if not chunk:
                continue
            buf += chunk
            while b"\n" in buf:
                raw, buf = buf.split(b"\n", 1)
                text = raw.decode("utf-8", "replace").strip()
                if text:
                    self._deliver(text)
            if len(buf) > 4096:  # garbage without newlines (wrong baud rate)
                buf = b""

    def _deliver(self, text):
        try:
            self.on_line(text)
        except Exception:
            log.exception("error while handling line %r", text)


class MockEsp32:
    """A simulated ESP32 that behaves like the production firmware (context.md Section 7).

    - EVT:BOOT on start, EVT:HB every 2 s, ACK for every command.
    - CMD:GATE:OPEN -> OPENED, a car drives through the IR pair, ENTRY_DONE/EXIT_DONE, CLOSED.
    - The bridge tells it which way the next car goes and which slot it parks in
      (expect_car), so a full entry/exit story runs with no hardware.
    - Host watchdog: no command for 15 s -> refuses GATE:OPEN until a PING arrives.
    - Console helpers for demos: park/leave/wrong/nocar (see handle_console).

    time_scale < 1 makes everything faster (used by the tests).
    """

    VERSION = "mock-1.0"

    def __init__(self, on_line, time_scale=1.0):
        self.on_line = on_line
        self.k = time_scale
        self._events = []  # heap of (due, seq, fn)
        self._seq = itertools.count()
        self._cv = threading.Condition()
        self._running = False
        self._thread = None
        self.connected = False
        self.port = "MOCK"
        self.gate = "CLOSED"
        self.slots = {1: False, 2: False}
        self.buzzer = False
        self.last_cmd_at = time.monotonic()
        self.host_offline = False
        # What the next car through the gate does.
        self.next_direction = "ENTRY"
        self.next_slot = None
        self.override_slot = None  # "wrong N": park the next entering car in slot N
        self.parked_in = {}  # booked slot -> slot the car really parked in (differs after "wrong N")
        self.next_no_car = False

    # ---------------- interface ----------------
    def start(self):
        self._running = True
        self.connected = True
        self._thread = threading.Thread(target=self._run, name="mock-esp32", daemon=True)
        self._thread.start()
        self._after(0.3, lambda: self._emit(f"EVT:BOOT:{self.VERSION}"))
        self._after(0.4, self._heartbeat)
        self._after(1.0, self._watchdog)

    def stop(self):
        self._running = False
        self.connected = False
        with self._cv:
            self._cv.notify_all()

    def write(self, text):
        if not self.connected:
            return False
        for line in text.splitlines():
            line = line.strip()
            if line.startswith("CMD:"):
                self._after(0.02, lambda c=line[4:]: self._command(c))
        return True

    def expect_car(self, direction, slot):
        """Called by the bridge after a scan: the next gate opening is this car."""
        self.next_direction = direction
        self.next_slot = slot

    def handle_console(self, text):
        """Demo helpers typed in the bridge window. Returns a reply string."""
        words = text.strip().lower().split()
        if not words:
            return ""
        cmd, arg = words[0], (words[1] if len(words) > 1 else "")
        if cmd in ("park", "leave") and arg in ("1", "2"):
            n = int(arg)
            self._set_slot(n, cmd == "park")
            return f"slot {n} {'occupied' if cmd == 'park' else 'free'}"
        if cmd == "wrong" and arg in ("1", "2"):
            self.override_slot = int(arg)
            return f"the next car that enters will park in slot {arg}"
        if cmd == "nocar":
            self.next_no_car = True
            return "the next gate opening will time out (no car)"
        if cmd == "status":
            return f"gate={self.gate} slots={self.slots} buzzer={'ON' if self.buzzer else 'off'}"
        return "mock commands: park N | leave N | wrong N | nocar | status"

    # ---------------- simulated firmware ----------------
    def _command(self, cmd):
        self.last_cmd_at = time.monotonic()
        if cmd == "PING":
            if self.host_offline:
                self.host_offline = False
            self._emit("ACK:PING")
            return
        self._emit(f"ACK:{cmd}")
        if cmd == "GATE:OPEN":
            if self.host_offline:
                self._emit("EVT:ERR:HOST_OFFLINE")
            elif self.gate == "CLOSED":
                self._open_gate()
        elif cmd == "GATE:CLOSE":
            if self.gate != "CLOSED":
                self._after(0.4, self._closed)
        elif cmd == "BUZZ:ON":
            self.buzzer = True
        elif cmd == "BUZZ:OFF":
            self.buzzer = False
        elif cmd == "TEST:ALL":
            for name in ("SERIAL", "BUZZER", "SERVO", "IR_OUTER", "IR_INNER", "US_SLOT1", "US_SLOT2"):
                self._emit(f"TEST:{name}:PASS:mock")

    def _open_gate(self):
        self.gate = "OPENING"

        def opened():
            self.gate = "OPEN"
            self._emit("EVT:GATE:OPENED")

        self._after(0.4, opened)
        # The car reaches the gate 1.5 s later. Its direction and slot are read then,
        # because the server answers the scan (expect_car) just after sending GATE:OPEN.
        self._after(1.5, self._car_arrives)

    def _car_arrives(self):
        direction, slot = self.next_direction, self.next_slot
        booked = slot
        self.next_direction, self.next_slot = "ENTRY", None
        if direction == "ENTRY" and self.override_slot:
            slot, self.override_slot = self.override_slot, None
        if self.next_no_car:
            self.next_no_car = False
            self._after(10.0 - 1.5, lambda: self._finish("EVT:GATE:TIMEOUT"))
            return
        if direction == "EXIT" and slot:
            # The car leaves the slot it really parked in (unless it was moved there by hand since).
            real = self.parked_in.pop(slot, slot)
            self._set_slot(real if self.slots.get(real) else slot, False)
        first, second = ("OUTER", "INNER") if direction == "ENTRY" else ("INNER", "OUTER")
        t = 0.0
        for sensor, value in ((first, 1), (second, 1), (first, 0), (second, 0)):
            self._after(t, lambda s=sensor, v=value: self._emit(f"EVT:IR:{s}:{v}"))
            t += 0.5
        # The gate closes 1.2 s after the rear of the car clears the last sensor (at t - 0.5).
        done = "EVT:GATE:ENTRY_DONE" if direction == "ENTRY" else "EVT:GATE:EXIT_DONE"
        self._after(t - 0.5 + 1.2, lambda: self._finish(done))
        if direction == "ENTRY" and slot:
            self.parked_in[booked] = slot
            self._after(t + 3.0, lambda: self._set_slot(slot, True))  # the car reaches its slot

    def _finish(self, line):
        self._emit(line)
        self.gate = "CLOSING"
        self._after(0.4, self._closed)

    def _closed(self):
        self.gate = "CLOSED"
        self._emit("EVT:GATE:CLOSED")

    def _set_slot(self, n, occupied):
        if self.slots[n] == occupied:
            return
        self.slots[n] = occupied
        self._emit(f"EVT:SLOT:{n}:{'OCCUPIED' if occupied else 'FREE'}:{6.5 if occupied else 80.0}")

    def _heartbeat(self):
        self._emit(f"EVT:HB:{int(time.monotonic() * 1000) % 10**9}")
        self._after(2.0, self._heartbeat)

    def _watchdog(self):
        if not self.host_offline and time.monotonic() - self.last_cmd_at > 15.0 * self.k:
            self.host_offline = True
            self._emit("EVT:ERR:HOST_TIMEOUT")
        self._after(1.0, self._watchdog)

    # ---------------- tiny scheduler ----------------
    def _emit(self, line):
        if not self.connected:
            return
        try:
            self.on_line(line)
        except Exception:
            log.exception("error while handling mock line %r", line)

    def _after(self, seconds, fn):
        with self._cv:
            heapq.heappush(self._events, (time.monotonic() + seconds * self.k, next(self._seq), fn))
            self._cv.notify()

    def _run(self):
        while self._running:
            with self._cv:
                if not self._events:
                    self._cv.wait(0.5)
                    continue
                due, _, fn = self._events[0]
                wait = due - time.monotonic()
                if wait > 0:
                    self._cv.wait(wait)
                    continue
                heapq.heappop(self._events)
            fn()
