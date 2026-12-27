# Progress log

## Current phase: Phase 5 approved; kiosk live camera added (waiting for user check), then Phase 6

### Decisions (from the Phase 0 answers, 13 Dec 2026)
- Databases: `parking_dev` (development), `parking_test` (tests). Atlas IP access list believed OK.
- VPS: later. The code goes to GitHub, and the user pulls and deploys it manually in the final phase. The VPS runs Node v22.13.0.
- No domain: the VPS will be used by IP with a free SSL certificate.
- `RATE_PER_HOUR=100` (INR), `MINUTES_PER_BILLED_HOUR=1` (demo mode).
- Track: software first. Hardware boot-up (B0) is done when the user plugs the ESP32 in over USB.
- Node: laptop keeps v25; code targets Node 22.13+.
- `docs/RUNBOOK.md` holds the run/demo commands and is updated every phase.

### Done
- Phase 0: environment checked (`docs/environment.md`).
- Phase 1:
  - git repo (`main` branch) and `.gitignore` (all `.env*` except `.env.example` are ignored).
  - `server/`: Express 5, Mongoose 9, Socket.io 4, qrcode, dotenv, cors, express-rate-limit; vitest, supertest. Minimal `/api/health` + DB connect.
  - `client/`: Vite 8 + React 19 + react-router 7, routes `/`, `/kiosk`, `/admin` (placeholders). Dev server and production build verified.
  - `bridge/`: venv + requirements installed. OpenCV QR works, pyzbar DLL missing (fallback planned).
  - `server/.env` (parking_dev, random secrets) and `bridge/.env` (same gateway token) created, not committed.
  - arduino-cli 1.6.0 + ESP32Servo installed (ESP32 core 3.3.12 installed later via Espressif mirror, see environment.md).
  - `docs/RUNBOOK.md`, `README.md`.

- Phase 2 (backend core):
  - Models Slot / Booking / EventLog; `npm run seed` (`--reset` for a clean demo DB).
  - Services: HMAC QR token, billing, validation, event log, realtime emits, gateway liveness + commands, parking state machine (`server/src/services/parking.js`).
  - REST: public routes (Section 8.7) + `/api/config`; admin routes with `x-admin-key` + `/api/admin/status`; simulator routes (same handlers as the gateway).
  - Socket.io: browser namespace (kiosk/booking/admin rooms) and authenticated `/gateway` namespace (scan, events, heartbeats, command/ack).
  - Reservation expiry job, express-rate-limit on public writes, serves `client/dist` when built.
  - Additions beyond the spec: `MIN_STAY_SEC` (15 s; an exit scan right after entry is ignored), admin "buzzer off" stays silent until the wrong slot clears, scans are denied with GATE_OFFLINE when the bridge/ESP32 is offline (the simulator bypasses this).
  - Verified by hand on `parking_test` (simulator story + fake bridge over `/gateway`). Found and fixed a bug: kiosk sockets missed `kiosk:join` because listeners were registered after an await.

- Phase 3 (backend tests):
  - `server/tests/`: unit (QR, billing, validation), state machine, REST API (supertest), Socket.io (real server + fake bridge/browsers), e2e. **60/60 pass** (`npm test`, ~45 s, `parking_test` only).
  - `tools/e2e_sim.mjs`: full story over HTTP (18 steps), standalone or inside the tests. Passed standalone with real timings in 24 s.

- Phase 4 (React app, `client/`):
  - Driver (mobile first): home with live slots, booking form with live price and server-matched validation, simulated payment, QR pass (save/copy), live booking page (steps, timers, wrong-slot alert, bill), find booking.
  - Kiosk: dark full-screen display, banners Welcome/Goodbye/Denied/Wrong slot/Offline with voice + chimes, gate arm animation, slot tiles, recent activity, mute/fullscreen, Start overlay for audio.
  - Admin: key login, status chips, revenue/counts, slot sensors, gate/buzzer controls, simulator panel, bookings table, live event log.
  - Server tweaks: `/api/admin/status` returns slot sensor data; gateway emits status when the buzzer changes.
  - Verified with automated browser screenshots (phone + desktop) over the full story with a fake bridge: no page errors. Tests still 60/60.

- Phase 4 approved by the user (UI tested on their phone).
- Phase 5 (Python bridge, `bridge/`):
  - `protocol.py` (serial line parsing, command whitelist), `serial_link.py` (real serial with CP2102 auto-detect + reconnect, DTR/RTS released so the board is not reset; `MockEsp32` that behaves like the firmware incl. watchdog), `camera.py` (webcam via DirectShow with reopen, mock camera, QR decoder, 4 s debounce, snapshots), `bridge.py` (Socket.io `/gateway` client with reconnect, heartbeats, ESP32 ACK -> `gw:ack`).
  - Tools: `tools/camera_check.py` (list cameras, live QR window), `tools/make_test_qr.py` (book + pay via API, save the QR PNG).
  - QR decoder: OpenCV (`QRCodeDetectorAruco`). pyzbar is used automatically only if its DLL loads (needs the VC++ 2013 runtime, not installed: not needed).
  - Tests: `bridge/tests` 16/16 pass. Mock run against a local server: entry, exit, then ALREADY_USED denial; booking COMPLETED, slots free. Real ESP32 (B0 sketch) auto-detected on COM3; server showed bridge + ESP32 online.
  - Only the built-in "720p HD Camera" (index 0) is present; the C270 has not been plugged in yet.

- Phase 5 approved by the user (real QR read by the laptop camera via camera_check).
- Kiosk live camera (user request): the bridge sends a small JPEG preview (8 fps, 480 px) with the QR outline over `/gateway` (`gw:frame`, acked, only while a kiosk is open: server sends `gw:stream`); the server relays it to the kiosk room (volatile). Kiosk shows it left of the banner with scanning / QR detected / accepted / refused animations. Tests: server 61/61, bridge 17/17; verified with screenshots (idle, accepted, refused).
- **Booking rework (13 Dec 2026, user request): time-window bookings.** Rules in `docs/booking_rules.md`:
  - a booking is a paid window [start, end] on 15-minute steps, priced at ₹100/h;
  - one 5-min buffer: entry from start−5 until end, free exit until end+5, each booking blocks [start−5, end+5];
  - overstay is ₹25 per started 15 min from the end;
  - cancel before start → refund; never entered → EXPIRED;
  - slot status = sensor + clock.

  What changed:
  - Server: new demo clock (`clock.js`, admin +5/+15/+60 min and reset), `/api/schedule`, cancel endpoint, and `tick()` for expiry and slot status. The old "1 billed hour = 1 minute" mode and the unpaid hold were removed.
  - Client: new booking form (day chips, From/To, per-slot day timeline with the same overlap rule, payment in the same form). The pass page has phase countdowns, a live overstay estimate, cancel and the bill. Home and Kiosk slot cards show now/next windows. Admin has the window column, money columns and demo clock buttons. All pages follow the server clock.
  - `bridge/tools/make_test_qr.py` books a window starting now.

  Checks:
  - Server tests 78/78, client builds.
  - Browser screenshots of the full story (book, entry, grace, overstay ₹75 for 33 min, exit, cancel with refund): no page errors.
- **Performance fix (13 Dec 2026, user report: kiosk status/voice late, camera laggy and blurred).** Measured causes and fixes:
  - **Camera:** DirectShow gave the Logi C270 only 10 fps at 720p (uncompressed YUY2), which meant long exposure (blur) and stale frames. Now it uses Media Foundation with HW transforms off: opens in 0.9 s, 30 fps. The fallback is DirectShow + MJPG (15 fps). A grabber thread keeps only the newest frame, and the loop runs at 29 frames/s with decoding.
  - **Kiosk preview:** 960 px, JPEG q80, 15 fps (was 480 px / 8 fps). It now really delivers 14.8 frames/s (the timing round-up bug that caused 10 fps is fixed).
  - **Scan path:** The bridge sends the scan before saving the snapshot (saving is now in the background and prunes less often; the folder is on OneDrive). The server emits the kiosk event and the gate command before writing the log, runs the slot checks in parallel, and caches QR images. Measured: QR → server reply 135 ms; kiosk WELCOME 103 ms after the scan; DENIED 3 ms. Atlas round trip about 17 ms.
  - **Voice:** Prefers offline voices (online "Natural" voices add 0.5-2 s), starts speaking 0.3 s into the chime instead of after it, and resumes Chrome's paused speech engine.
  - Tests: server 78/78, bridge 17/17.
- **Logic fixes (13 Dec 2026, user report: "Wrong slot" on kiosk and phone after exiting).**
  - **Root cause:** a car seen in a slot with no INSIDE booking was WRONG_SLOT (as `context.md` 5.x said), so a sensor still reading the car after its exit raised the alarm. The mock ESP32 also freed the booked slot instead of the slot the car was really in.
  - **New rule** (user decision, deviates from `context.md` line 313): WRONG_SLOT only when a car arrives in a slot while a car that came in through the gate is missing from its own slot. Otherwise the slot is OCCUPIED, logged as UNKNOWN_CAR, with no alarm. The public home page shows WRONG_SLOT as Occupied.
  - **An independent review found 8 more issues, all fixed with tests:**
    1. One car at a time at the gate (GATE_BUSY).
    2. The ESP32 refusing to open clears the pending action.
    3. Stale pending actions are cleared after 60 s.
    4. Minimum stay runs on real time (the demo clock reset no longer traps a car).
    5. An already-occupied slot never turns WRONG_SLOT later.
    6. An overstaying car blocks the next 15 min, and a booking blocked by it is refunded at expiry.
    7. Overstay is billed at the exit-scan time.
    8. Admin "Mark exited" for a car that left without a scan. Also: the bridge queues ESP32 events while offline, and the buzzer state is re-sent on reconnect or ESP32 reboot.
  - Also: the slot card shows a started-but-unused booking as "next", and the kiosk stays silent when an alarm clears because the car drove out.
  - Tests: server 90/90, bridge 18/18. Browser replay of the user's story: after the exit, slot 1 shows OCCUPIED with no alarm, then AVAILABLE once the sensor clears.
- **Kiosk protected (13 Dec 2026, user request):** `/kiosk` asks for `ADMIN_KEY`, and the server only lets a kiosk join the live room (camera frames, gate events) with the key. The key is remembered on the kiosk device (localStorage) until Lock. Tests: server 91/91 (new: a kiosk without the key receives no frames or events); browser check of locked, wrong key, unlocked, reload and Lock.
- **Vehicle number off the kiosk (13 Dec 2026, user decision):** kept in booking, pass and admin; no longer sent to or shown on the kiosk (avoids the "why no number-plate recognition?" question next to the live camera). Deviates from `context.md` (kiosk showed a masked plate). Tests 91/91.

### Hardware
- B0 hardware side PASS: power LED on, CP210x driver installed, ESP32 on **COM3**, factory boot log read (chip rev 3, 4 MB flash). Details in `docs/wiring_notes.md`.
- **B0 PASS (13 Dec 2026):** ESP32 core 3.3.12 installed, B0 sketch flashed to COM3 and verified; serial shows `EVT:BOOT:bench-0.1`, chip ESP32-D0WD-V3, heartbeats every 2 s.

### Phase 1 verification
- Atlas: after the password reset, the server prints `connected to MongoDB database "parking_dev"` and `/api/health` returns `{"ok":true,"db":"connected","dbName":"parking_dev"}`.

### User must do next ([HUMAN])
1. Wire B1 (rail-check divider) and confirm the pre-power checklist. (JUMP cap photo already confirmed correct.)

### Next ([AUTO])
- [GATE] User checks the new booking flow (phone: book a window, admin demo clock), then continues Phase 6 B1 (wire the divider, pre-power checklist, reply "B1 wired, checklist OK").
- Before deploying: run the test suite under Node 22 too.

### Notes / discrepancies
- Kiosk no longer shows the masked vehicle number (user decision, 13 Dec 2026); first name only.
- Wrong-slot rule changed from `context.md` (line 313) on the user's request (13 Dec 2026): a car with no booking inside is OCCUPIED (admin log UNKNOWN_CAR), not WRONG_SLOT. See `docs/booking_rules.md`.
- `context.md` is authoritative. The PDF (logic-level converter, hotspot/offline, 30 cm jumpers) and the temporary circuit diagram are older or illustrative.

## 13 Dec 2026: B1 rail check PASS
- Shield 3-pin rows are printed S / V / G with S on the outer edge and G next to the ESP32 (B1 diagram updated to match).
- Flashed bench-0.2. Loose probe reads 0. VP-row V pin (TP-A) = 5 V, so JUMP on V+5V works.
- 2x4 power block: right column top two = 5 V, bottom two = 3.3 V; left column = GND. Details in docs/wiring_notes.md.
- Diagram: docs/wiring/B1_rail_check.png.
- [GATE] Next: B2 buzzer (needs the B2 diagram first).

## 13 Dec 2026: plan change (user decision) - B2..B7 compressed into 2 steps
- Discrepancy with context.md Section 9 / Phase 6 step 4 ("B0 to B7 one at a time"): the user chose to wire the full circuit once instead of one module per test.
- Step 1 "full build": one final circuit diagram, wire everything with USB unplugged, photo check against the diagram, pre-power checklist, then flash `bench-1.0` and test each part on its own command: BUZZ (B2), SERVO (B3), IR (B4), US (B5), ALL (B6). Wiring rules and the GPIO map are unchanged.
- B7 (gate state machine dry run) moves into Phase 7, since the production firmware contains the state machine.
- The B1 divider (1k rows 5-10, 2.2k rows 10-15, D34 S/G) becomes the S1 echo divider; the brown wire becomes the S1 Echo wire.
- `firmware/bench_test` is now bench-1.0 (compiled, not flashed). Waiting for photos of the buzzer, IR, HC-SR04 and servo pin labels.

### 14 Dec 2026 — Full build powered (bench-1.1)
- Full circuit wired. Results: IR ✅, US S2 ✅, buzzer idle-silent ✅. **US S1 sensor faulty** (proved by a sensor swap). The user will replace it later; for now we continue with one ultrasonic sensor.
- bench-1.1 adds a `PINS` command (voltages at both divider midpoints).
- Pending: BUZZ beep confirmation, SERVO test, D32 wiring check with a new HC-SR04.

### 26 Dec 2026 — Rewire, new S1, all parts individually verified
- New HC-SR04 on S1 works; S2, IR idle, buzzer, servo all OK.
- Found: ultrasonic fails while the servo is attached (5 V rail noise). Proven by unplugging the servo. Fix = detach-when-idle + skip US during gate moves (context.md §7), to be verified in Phase 7. No wiring change.
- Pending: IR hand-wave confirmation after rewire.

### 26 Dec 2026 — Pin map v2 (user decision)
- The left header was too congested, so IR / buzzer / servo moved to the right header: IR_OUTER D19, IR_INNER D18, buzzer D22, servo D23. Ultrasonic stays on D32/D33/D34/D35. context.md §4.2, §4.6, §7 updated. Discrepancy with the original spec is intentional (user request).
- bench-1.2 uses the new pins (still holds D25 HIGH temporarily so a not-yet-moved buzzer stays silent). Compiled; upload pending (COM3 absent, USB unplugged during rewire).
- Pending: confirm right-header V = 5 V and S/G order, move the parts one at a time, regenerate the full_circuit diagram.

### 26 Dec 2026 — Bench bring-up COMPLETE on pin map v2 (bench-1.4)
- All parts verified on the new pins: US S1/S2, IR OUTER (D19) / INNER (D18), buzzer (D22), servo (D23). bench-1.4 adds IRDIAG and drops the temporary D25 hold.
- Known item carried into Phase 7: ultrasonic must be ignored while the servo is attached (5 V noise); detach when idle.
- Next: [GATE] user confirmation → Phase 7 production firmware.

### 26 Dec 2026 — Phase 7 production firmware (main-1.3) — awaiting [GATE]
- `firmware/main/main.ino` + `types.h` per context.md §6/§7: slots (median of 3, 12/14 cm hysteresis, 3 confirms, 250 ms staggered polling, readings skipped while the servo is powered), debounced IR, gate state machine (CLOSED→OPENING→OPEN_WAIT_CAR→CAR_TRANSIT→CLEARING→CLOSING, plus HOLD_OPEN safety re-open), buzzer, 15 s host watchdog, CMD:TEST:ALL, CMD:STATUS debug.
- Design fix during review: a car already covering a sensor when OPEN arrives counts as the first sensor crossed (otherwise an entry waiting at OUTER would be read as an exit).
- Bugs found by bench tests and fixed: (1) mixed clock readings caused false HOST_TIMEOUT and could fire gate timers early → one `nowMs` per loop (main-1.1); (2) ESP32Servo attach failed after ~12 cycles, which stuck the gate in HOLD_OPEN → direct LEDC PWM (main-1.2); (3) each LEDC duty write takes ~40 ms → 10 × 9° steps, 0.4 s moves (main-1.3).
- Bench results: watchdog ✅, buzzer/self-test ✅, no-car TIMEOUT ✅, ENTRY ✅, EXIT ✅ (1.2 s close after clear), safety re-open ✅ (main-1.1), 15-cycle stress ✅ (main-1.2), 0.4 s moves ✅, slot OCCUPIED/FREE for both sensors ✅ (main-1.3).

### 26 Dec 2026 — Phase 8 local integration (in progress)
- Running: `npm run dev` (server on parking_dev + client) and the bridge with the real ESP32 (main-1.x) and the laptop camera (`--camera-index 0`; the C270 was not plugged in).
- Real-hardware story runs: entry (QR → ENTRY in 230–320 ms → gate opens, OUTER→INNER, ENTRY_DONE, closes 1.2 s after clear), exit (EXIT in 170–510 ms, INNER→OUTER, EXIT_DONE), booking COMPLETED, wrong-slot buzzer ON/OFF follows the S1 sensor, right slot silent, both slots back to AVAILABLE.
- User asked for a DB reset (`npm run seed -- --reset`: 5 bookings, 154 events deleted) after a glitch; server restarted.
- Bug found by the user: a slot stayed OCCUPIED after the car left. Cause: the firmware skipped no-echo readings, so FREE was never sent when nothing was within 1 m. Fixed in main-1.4 (no echo = empty reading); verified FREE:100.0 events.
- Kiosk "not asking for the key" is by design (key remembered per device until the lock button). No code changed.
- Still to do: 3 clean runs in a row without DB edits, offline behaviour (bridge/ESP32 unplugged → kiosk OFFLINE, gate stays closed), replayed-QR rejection, then [GATE].
- Paused 26 Dec 2026: the user will run the 3 remaining acceptance tests (3 clean runs, replayed QR, offline) after mounting everything on the actual model board. Server and bridge stopped.

### 26 Dec 2026 — Model layout
- `docs/wiring/model_layout.png` made as a suggested plan. The user will design the physical model themselves.
- User decision: ultrasonic sensors face the car from the slot wall (~2 cm high, wheel stop ~3 cm), recorded in context.md §4.7. Firmware thresholds (12 / 14 cm) unchanged.

### 26 Dec 2026 — Kiosk light theme (before Phase 9)
- User asked for a light kiosk screen. Only `client/src/styles.css` (kiosk block) changed; no JS or logic changes.
- Each banner state = light tinted panel + dark text + one strong accent (icon disc, border, progress bar): idle indigo, welcome green, goodbye blue, denied red, timeout amber, wrong slot magenta (still flashes), offline slate.
- Tiles are white cards; slot tiles keep green/amber/red/magenta tones; activity tags use the same pastel badges as the admin pages. The camera video area stays dark (it shows the picture), with a coloured frame. Start/key overlay is now a white card.
- The admin top-bar chips keep their dark style (kiosk chip overrides are scoped under `.kiosk`).
- Checked: screenshots of all 7 banner states + camera + key screen (static mock using the real CSS); `vite build` OK.

### 27 Dec 2026 — Lost booking reply fixed
- User report: "Pay and book" showed an error, but the slot became Taken. Server log: the booking was saved and paid, then `node --watch` restarted the server (no file had actually changed; OneDrive is the likely trigger) before the reply was sent, so the browser got ECONNRESET.
- Fix: the booking page sends a random `requestId` with each booking and retries for ~10 s if the reply is lost (button shows "Reconnecting to the server…"). The server returns the existing booking for a `requestId` it has already seen (unique index on `Booking.requestId`), so a retry can never book or charge twice. If all retries fail, the page asks the user to press again; the same id is reused.
- Demo runs now use `cd server; npm start` (no auto-restart) + `cd client; npm run dev` (RUNBOOK §2).
- Checked: server tests 92/92 (new test: same requestId returns the same booking). Browser test against a throwaway server on parking_test: first reply dropped after the server saved it → page retried with the same id → landed on the booking; 1 booking in the DB.

### 27 Dec 2026 — Phase 9 live on the VPS + gate/camera tuning
- Deployed by the user with PM2 (docs/DEPLOYMENT.md): http://188.245.114.184:4100 (port 4100; other projects on the VPS). Uses the same `parking_dev` Atlas database as the laptop. Checked from outside: health OK, pages 200, Socket.io OK, admin without key 401.
- Bridge now runs against the VPS from `bridge\.env` (`SERVER_URL`, `CAMERA_INDEX=1` = C270).
- Gate arm direction (user request): firmware main-1.5 → 1.7. Final: closed 85° (arm level across the road), open 180° (arm swings up). Self-test wiggle follows the configured direction.
- New tool `bridge/tools/ir_gate_test.py` (gate opens when either IR sees the car; ESP32 closes after it passes). Entry, exit and 10 s timeout verified.
- Snapshots: keep newest 20 (was 200).
- Camera over the VPS: preview capped at ~3 fps (one frame in flight, 175 ms link) → up to 4 frames in flight; preview 800 px q75 (~10 fps). Raw C270 frames measured bright (141/255) and 30 fps; QR is read from the full frame. Kiosk camera vignette removed.
- Live run on the VPS: QR → ENTRY in 886 ms, gate ENTRY_DONE; QR → EXIT in 773 ms, gate EXIT_DONE. User: "everything is perfect now".
- Still to record for the Phase 8/9 gate: 3 clean runs in a row, replayed-QR rejection, offline test.
