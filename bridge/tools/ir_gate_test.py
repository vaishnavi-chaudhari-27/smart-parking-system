# Simple IR + gate test (no server, no camera). Talks to the ESP32 (firmware main-1.x) on COM3.
# Rule: gate CLOSED and either IR sees something -> CMD:GATE:OPEN.
# The ESP32 then follows the car: outer->inner = ENTRY, inner->outer = EXIT, and closes
# 1.2 s after the car has cleared both sensors (or after 10 s if no car crosses).
import serial, time

import sys
PORT = sys.argv[1] if len(sys.argv) > 1 else 'COM3'   # usage: python ir_gate_test.py [COMx]  (stop the bridge first)
s = serial.Serial(PORT, 115200, timeout=0.1)
time.sleep(2.5)                      # the ESP32 restarts when the port opens
t0 = time.time(); last_ping = 0
gate = 'CLOSED'; ir = {'OUTER': 0, 'INNER': 0}

def log(msg): print(f"{time.time() - t0:7.2f}s  {msg}", flush=True)
def send(cmd): log(f">> {cmd}"); s.write((cmd + "\n").encode())

log("IR + gate test running. Block the OUTER or INNER sensor to open the gate.")
while True:
    if time.time() - last_ping > 3:  # keep the ESP32's 15 s host watchdog happy
        s.write(b"CMD:PING\n"); last_ping = time.time()

    raw = s.readline().decode('ascii', errors='replace').strip()
    if not raw:
        continue
    if raw.count('\ufffd') > 3:
        log("[unreadable bytes - ESP32 reset? check power / loose wires]"); gate = 'CLOSED'; continue
    if raw.startswith(('EVT:HB', 'ACK:PING', 'EVT:SLOT')):
        continue

    parts = raw.split(':')
    if raw.startswith('EVT:IR:') and len(parts) >= 4:
        ir[parts[2]] = int(parts[3])
        log(f"IR {parts[2]:5} = {'BLOCKED' if ir[parts[2]] else 'clear'}")
        if ir[parts[2]] == 1 and gate == 'CLOSED':
            direction = 'ENTRY (outer first)' if parts[2] == 'OUTER' else 'EXIT (inner first)'
            log(f"car detected at {parts[2]} -> opening for {direction}")
            send("CMD:GATE:OPEN"); gate = 'OPENING'
    elif raw.startswith('EVT:GATE:'):
        ev = parts[2]
        if ev == 'OPENED': gate = 'OPEN'
        elif ev == 'CLOSED': gate = 'CLOSED'
        notes = {'OPENED': 'gate is UP', 'ENTRY_DONE': 'car passed outer -> inner',
                 'EXIT_DONE': 'car passed inner -> outer', 'CLOSED': 'gate is DOWN, ready',
                 'TIMEOUT': 'no car crossed in 10 s, closing'}
        log(f"GATE {ev:10} {notes.get(ev, '')}")
    else:
        log(raw)
