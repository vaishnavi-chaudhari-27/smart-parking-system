# Smart Car Parking System (QR + IoT Prototype) - Project Context for Claude Code

Last updated: 13 Dec 2026. This file is the single source of truth for the project. Read all of it before doing anything.

---

## 0. How to work on this project (read first)

You are Claude Code running in VS Code, opened in the project folder. Follow these rules:

1. **Work phase by phase** (Section 12). Do not jump ahead. At the end of each phase, summarize what you did, show the evidence that it works (test output, logs), and **stop at every `[GATE]`** until the user confirms.
2. **You cannot see or touch hardware.** Anything physical is a `[HUMAN]` step. Tell the user exactly what to do (pin by pin, in plain language), then wait for their observation. Never assume a physical step succeeded.
3. **Do not change the GPIO map or the wiring rules** in Section 4. If you believe something is wrong, explain why and ask first.
4. **Do not flash firmware or move the servo** until the user has confirmed the pre-power checklist (Section 4.8).
5. **Ask before** installing global software, opening firewall ports, changing system settings, or touching the VPS.
6. **Secrets:** never commit `.env`. Create `.env.example` with placeholder values. Never print secrets in logs.
7. **Keep it simple.** This is a demo-able prototype for a college viva, not a production system. Prefer clear, readable code over clever code. No unnecessary libraries.
8. **The developer** is an experienced web/backend engineer (Node, databases, APIs). Electronics is the weaker area, so explain physical steps explicitly and in plain language.
9. Use git: `git init` if needed, commit after each working step with a clear message.
10. Keep a running log in `docs/progress.md` (what is done, what is pending, what the user must do next).

Legend used in the plan: `[AUTO]` you can do it, `[HUMAN]` the user must do it physically, `[GATE]` stop and wait for confirmation.

---

## 1. Project summary

A functional **2-slot smart car parking prototype** built on a tabletop thermocol model, for a college B.Tech final-year viva (ENTC). Features:

- Online slot availability and booking (name, mobile, email, vehicle number, duration)
- Mock payment (prepaid, based on the booked duration), then a **QR pass** is generated
- **QR-based gate entry and exit** using one webcam and one servo-barrier gate
- **Anti-tailgating:** the gate closes shortly after the car clears, using two IR sensors
- **Slot occupancy** detection with two ultrasonic sensors, and **wrong-slot detection** (buzzer + kiosk warning)
- **Gate kiosk** screen with a welcome message by name and **voice prompts**
- **Admin dashboard** with live status, logs, manual overrides and a hardware simulator

---

## 2. Decisions already made (do not re-ask)

| Topic | Decision |
|---|---|
| Hosting | Whole MERN app deployed on a **VPS** (cloud). No laptop hotspot needed. |
| Database | **MongoDB Atlas** (cloud). Do NOT install local MongoDB. Node.js is already installed on the laptop. |
| Offline | The original "100% offline" idea is dropped. Laptop needs internet. Keep `MONGODB_URI` in `.env` so a local MongoDB can be swapped in later as a viva-day backup, without code changes. |
| Gate | **One webcam and one gate** serve both entry and exit. Direction is decided by the backend from the booking state (`RESERVED` = entry, `INSIDE` = exit) and confirmed by the ESP32 from the IR sensor order. |
| Payment | **Prepaid mock payment** by chosen duration (amount = hours x rate per hour). QR is shown only after payment. Overstay billing is an optional later stretch. |
| Login | **No login in v1.** User finds a booking later with mobile number + booking ID. |
| Frontend | **One React app** with routes: `/` (driver), `/kiosk`, `/admin`. |
| Laptop role | Thin hardware gateway: runs the **Python bridge** (USB serial to ESP32 + USB webcam) and the **kiosk browser tab**. |
| Bridge connection | The bridge **dials out** to the VPS over Socket.io (wss). The VPS can never call the laptop (NAT). |
| Editor | VS Code with the Claude Code extension. |
| Jumper wires | Only **female-female (F-F)** and **male-female (M-F)**. No male-male. |
| Test tools | The user has **no multimeter**. Use ESP32 ADC-based checks (Section 9) instead. |

---

## 3. Equipment inventory

All parts are procured. Details below come from the user's photos and notes.

| Item | Qty | Details |
|---|---|---|
| ESP32 dev board | 1 | ESP32-WROOM-32, USB Type-C, SILABS CP2102 USB-UART chip, 30-pin (2x15). Left column (USB up): 3V3, GND, D15, D2, D4, RX2, TX2, D5, D18, D19, D21, RX0, TX0, D22, D23. Right column: VIN, GND, D13, D12, D14, D27, D26, D25, D33, D32, D35, D34, VN, VP, EN. Has BOOT and EN buttons. |
| ESP32 expansion shield (30-pin) | 1 | Breaks out every GPIO as S/V/G (Signal/V-rail/Ground) rows. Left header rows top to bottom: EN, VP, VN, D34, D35, D32, D33, D25, D26, D27, D14, D12, D13. Right header: D23 down to D15. Bottom: **JUMP header** (pins 5V, V, 3.3V), USB5V Type-C power input, a micro-USB, DC jack (6.5-16V), PWR LED, and a 2x4 **power block** labelled GND / 5V / 3.3V (exact pin-to-label mapping NOT verified, see Section 4.3). |
| HC-SR04 ultrasonic | 2 | Pins in order: Vcc, Trig, Echo, Gnd. 5V device, Echo outputs 5V. |
| HW-201 IR obstacle sensor | 2 | Pins: OUT, GND, VCC. LM393 comparator, blue sensitivity potentiometer, power LED and output LED. **Reflective type** (IR LED + receiver side by side), NOT a beam-break. OUT goes **LOW** when an object reflects IR back. |
| MH-FMD buzzer module | 1 | Pins in order: VCC, I/O, GND. Active buzzer with PNP transistor, **active-LOW** (silkscreen: low level trigger). I/O LOW = buzzer ON, HIGH = OFF. Must be powered from **3.3V** (not 5V). |
| SG90 micro servo | 1 | Wires: brown = GND, red = 5V, orange = signal. 0 deg = gate closed, 90 deg = open. |
| Electrolytic capacitor | 2 | LH.NOVA **470 uF, 25 V**. Polarity: pale stripe on the body = **negative**. Used across the 5V and GND rails to absorb servo current spikes. |
| Resistors | ~16 | Two taped bunches. Bunch A (~8): **1 kOhm** (brown-black-red). Bunch B (~8): **2.2 kOhm** (red-red-red). Identified from photos, not measured. |
| Solderless breadboard | 1 | 400 tie-point, with power rails along the long edges. |
| Jumper wires | ~80+ | Dupont ribbon packs (~20 cm). **F-F** and **M-F** only. |
| Webcam | 1 | Logitech C270 (USB). |
| Laptop | 1 | Runs VS Code, Python bridge, kiosk browser tab. Windows is assumed (COM ports); verify in Phase 0. |
| Thermocol model | 1 | To be assembled after electronics work. Toy cars. |

Not in the photos / unverified: USB Type-C **data** cable (some are charge-only), black tape or heat-shrink tubes (to shield IR sensors), a toy car with a light-coloured body or a white sticker (IR reflection), a 10k resistor (optional buzzer pull-up).

---

## 4. Wiring spec (authoritative)

### 4.1 ESP32 on the shield, and the JUMP cap

- The ESP32 plugs into the two long black socket strips of the shield. **Orientation check:** the ESP32's **EN** pin must land in the shield's **EN row** (top of the left header), and the **D13** row ends up at the bottom. The ESP32's USB-C end points toward the shield's power ports.
- **JUMP cap:** the shield's V pins output whatever the JUMP cap selects. The cap must sit on **5V + V** (the left two pins, labelled 5V and V, with the 3.3V pin left bare). Then every V pin on the shield is **5V**.
- **Current status `[HUMAN]`:** photos suggest the cap is on **V + 3.3V** (wrong). The user must unplug USB, move it to 5V + V, and send a photo to confirm. Do not connect the sensors or servo until the rail check in Section 9 (B1) passes.
- Do NOT bridge 5V to a V pin with a wire. The cap does that job.

### 4.2 Pin map (v2, user decision 26 Dec 2026: ultrasonic on the LEFT header, IR / buzzer / servo moved to the RIGHT header to reduce wire congestion)

| GPIO | Shield row | Function | Notes |
|---|---|---|---|
| 32 | D32 | S1 TRIG | HC-SR04 Vcc to this row's V (5V), Gnd to this row's G |
| 34 | D34 | S1 ECHO | via 1k + 2.2k divider. Input-only pin (no pull-up). |
| 33 | D33 | S2 TRIG | HC-SR04 Vcc to this row's V (5V), Gnd to this row's G |
| 35 | D35 | S2 ECHO | via 1k + 2.2k divider. Input-only pin. |
| 19 | D19 (right) | IR_OUTER OUT | 4 cm before the barrier. VCC to 3.3V rail, GND to this row's G, V pin empty |
| 18 | D18 (right) | IR_INNER OUT | 4 cm after the barrier. VCC to 3.3V rail, GND to this row's G, V pin empty |
| 22 | D22 (right) | Buzzer I/O | VCC to 3.3V rail, GND to this row's G, V pin empty. Active-LOW |
| 23 | D23 (right) | Servo signal | Servo plug goes straight onto this row's S-V-G pins, **orange on S**, red on V, brown on G |

Right-header rows TX0, RX0 (USB serial) and the strapping pins D5, D2, D15 stay unused. D21 is left empty as a spacer. v1 map (before 26 Dec 2026) used D27 / D26 / D25 / D13 for these four. None of these are ESP32 strapping pins. Wi-Fi is not used, so ADC2 pins are fine for digital use.

### 4.3 Power rails

- **5V:** the shield's V pins (after the JUMP cap fix). Sensor Vcc and servo red wire connect directly to V pins of their own rows.
- **GND:** the G pins of each row.
- **3.3V:** comes only from the shield **power block** (2x4 header labelled GND / 5V / 3.3V). The exact pin that is 3.3V is **not verified**. Identify it with the ADC test (Section 9, B1) before wiring anything to it. It feeds a breadboard rail that powers IR_OUTER VCC, IR_INNER VCC and buzzer VCC.
- **Breadboard rails:** left outer rail (red) = 3.3V. Left inner rail (blue) unused. Right inner rail (blue) = GND. Right outer rail (red) = 5V. The 5V and GND rails are fed from the shield's unused **VP row**: its V pin to the 5V rail, its G pin to the GND rail.
- **Capacitor:** 470 uF across the right rails, **stripe (negative) leg in the GND rail**, other leg in the 5V rail.
- **Power source:** start with the laptop USB cable on the **ESP32 Type-C port only** (never into the shield's power-only ports at the start). If the ESP32 resets or browns out when the servo moves, report it to the user before adding any second supply (see Section 14 risks).

### 4.4 Echo voltage divider (per ultrasonic sensor)

HC-SR04 Echo outputs 5V, ESP32 pins tolerate 3.3V. Divider: Echo -> **1k** -> midpoint -> **2.2k** -> GND. Midpoint -> ESP32 pin. Output = 5 x 2.2 / 3.2 = **about 3.4V**.

### 4.5 Breadboard layout (rows 5, 6, 7 only; columns A-E share a strip per row, F-J share a separate strip per row)

```
Sensor S1 divider (left half)             Sensor S2 divider (right half)
row 5: A5 = S1 Echo wire, C5 = 1k leg     row 5: J5 = S2 Echo wire, H5 = 1k leg
row 6: C6 = 1k other leg, D6 = 2.2k leg,  row 6: H6 = 1k other leg, G6 = 2.2k leg,
       A6 = wire to shield D34 S                 J6 = wire to shield D35 S
row 7: D7 = 2.2k other leg,               row 7: G7 = 2.2k other leg,
       A7 = wire to shield D34 G                 J7 = wire to shield D35 G
```

Rails: left red = 3.3V (three VCC wires: IR_OUTER, IR_INNER, buzzer, plus the feed from the power block). Right blue = GND, right red = 5V (feeds from shield VP row), capacitor across them.

### 4.6 Complete wire list (jumper type: F-F = female both ends, M-F = male one end, female other)

| # | From | To | Type |
|---|---|---|---|
| 1-3 | S1 Vcc / Trig / Gnd | Shield D32 row: V / S / G | F-F |
| 4 | S1 Echo | Breadboard A5 | M-F (female on sensor pin) |
| 5 | Breadboard A6 | Shield D34 S pin | M-F (male in breadboard) |
| 6 | Breadboard A7 | Shield D34 G pin | M-F |
| 7-9 | S2 Vcc / Trig / Gnd | Shield D33 row: V / S / G | F-F |
| 10 | S2 Echo | Breadboard J5 | M-F |
| 11 | Breadboard J6 | Shield D35 S pin | M-F |
| 12 | Breadboard J7 | Shield D35 G pin | M-F |
| 13-14 | IR_OUTER OUT / GND | Shield D19 row (right): S / G | F-F |
| 15 | IR_OUTER VCC | Breadboard 3.3V rail | M-F |
| 16-17 | IR_INNER OUT / GND | Shield D18 row (right): S / G | F-F |
| 18 | IR_INNER VCC | Breadboard 3.3V rail | M-F |
| 19-20 | Buzzer I/O / GND | Shield D22 row (right): S / G | F-F |
| 21 | Buzzer VCC | Breadboard 3.3V rail | M-F |
| 22 | Shield power block **3.3V pin** | Breadboard left red rail | M-F |
| 23 | Shield VP row V pin | Breadboard right red rail (5V) | M-F |
| 24 | Shield VP row G pin | Breadboard right blue rail (GND) | M-F |
| - | Servo 3-pin plug | Shield D23 row (right) S-V-G (orange on S) | direct |
| - | 470 uF capacitor | Right rails (stripe to GND) | direct |
| - | USB Type-C data cable | ESP32 Type-C port only | - |

Total: about 12 F-F and 12 M-F jumpers. The 1k and 2.2k resistors and the capacitor plug directly into the breadboard. If a jumper is too short for the model, chain a F-F with an M-F.

### 4.7 Physical placement on the model

- Ultrasonic sensors mount in the **slot's back wall, facing the car nose**, transducers about 2 cm above the slot floor (user decision 26 Dec 2026, replaces the original "15 cm overhead"; a 3 cm toy car under a 15 cm overhead sensor would read 12 cm, right at the threshold). Parked car about 3-4 cm (< 12 cm = OCCUPIED, use a wheel stop about 3 cm from the sensor); empty slot reads the far wall/aisle or no echo (> 14 cm = FREE). Firmware thresholds unchanged.
- IR_OUTER **4 cm before** the barrier, IR_INNER **4 cm after** the barrier, side-mounted, pointing across the lane at car-body height. Tune the blue pot until OUT goes LOW only when a car is in front of it. Shield each sensor from the other and from ambient light with black tape tubes. Use a light-coloured car or a white sticker on the car side.
- Webcam on the laptop side facing the QR holder at the gate.

### 4.8 Pre-power checklist `[HUMAN]` (must be confirmed by the user before flashing or powering sensors)

1. JUMP cap on **5V + V**. 3.3V pin bare.
2. ESP32 seated with EN in the shield's EN row.
3. Resistors for the dividers taken from the correct bunches (1k from bunch A, 2.2k from bunch B).
4. Capacitor stripe leg in the GND rail.
5. No bare wire ends touching. No sensor Vcc wire on a G pin (reverse polarity kills HC-SR04 and IR boards).
6. USB cable is a **data** cable and goes to the **ESP32** Type-C port.
7. First power-up with **only** the ESP32 on the shield and nothing else wired. Check that the PWR LED lights and that a COM port appears.


---

## 5. Architecture

```
 Driver phone (React /)        Gate kiosk (React /kiosk)        Admin (React /admin)
        \                              |                              /
         \----------- HTTPS REST + Socket.io (wss) ------------------/
                                       |
                   VPS: Node.js + Express + Socket.io + React build
                                       |
                              MongoDB Atlas (cloud)
                                       |
                    wss, namespace /gateway (the bridge dials OUT)
                                       |
   Laptop:  Python bridge (OpenCV QR + PySerial)  <-- USB webcam (C270)
                                       |
                              USB serial 115200
                                       |
   ESP32 firmware  --> 2x HC-SR04, 2x HW-201 IR, SG90 gate servo, MH-FMD buzzer
```

Responsibilities:

- **VPS (MERN app)** = the brain. Owns bookings, payment, QR signing and validation, slot state, billing, live UI, event log. Never touches hardware directly.
- **Python bridge (on the laptop)** = the only thing physically connected to the ESP32 and the webcam. Decodes QR codes, relays serial lines to and from the cloud. Makes no business decisions.
- **ESP32** = instant local reactions: sensor polling, servo, buzzer, anti-tailgating timing. The gate must close correctly even if the network is slow.
- **Kiosk** = a browser tab on the laptop at the VPS URL, display-only, with voice.

Fail-safe rule: the gate only opens on an explicit command and closes by itself. If the bridge loses the VPS or the ESP32 loses the host (heartbeat), the gate closes (when the lane is clear) and ignores OPEN commands until the link returns.

---

## 6. Serial protocol (ESP32 <-> Python bridge)

ASCII lines, `\n` terminated, 115200 baud, USB serial. Colon-separated fields.

ESP32 -> host (events):

| Line | Meaning |
|---|---|
| `EVT:BOOT:<fwVersion>` | firmware started |
| `EVT:HB:<uptimeMs>` | heartbeat every 2 s |
| `EVT:SLOT:<n>:<OCCUPIED\|FREE>:<distCm>` | slot 1 or 2 changed state (debounced) |
| `EVT:IR:<OUTER\|INNER>:<0\|1>` | raw IR change (1 = object present) |
| `EVT:GATE:OPENED` | servo reached open position |
| `EVT:GATE:ENTRY_DONE` | car crossed OUTER then INNER and gate closed |
| `EVT:GATE:EXIT_DONE` | car crossed INNER then OUTER and gate closed |
| `EVT:GATE:TIMEOUT` | gate opened but no car came within the timeout, gate closed |
| `EVT:GATE:CLOSED` | servo reached closed position |
| `EVT:ERR:<code>` | error (for example `SENSOR_TIMEOUT:1`) |
| `ACK:<command>` | command accepted |
| `TEST:<name>:<PASS\|FAIL>:<detail>` | self-test result lines |

Host -> ESP32 (commands):

| Line | Meaning |
|---|---|
| `CMD:GATE:OPEN` | open the gate (direction inferred from IR order) |
| `CMD:GATE:CLOSE` | close now (only if both IR clear) |
| `CMD:BUZZ:ON` / `CMD:BUZZ:OFF` | buzzer on or off |
| `CMD:BUZZ:BEEP:<ms>` | one beep of given length |
| `CMD:PING` | host heartbeat (send every 2 s) |
| `CMD:TEST:ALL` | run the self-test sequence |

---

## 7. Firmware spec (ESP32, Arduino framework, C++)

Toolchain: `arduino-cli` (or PlatformIO), board FQBN `esp32:esp32:esp32` ("ESP32 Dev Module"), library `ESP32Servo`. Folder: `firmware/bench_test/` first, then `firmware/main/`.

Requirements:

- **Non-blocking:** use `millis()` timers everywhere. No long `delay()` calls. Serial parsing, ultrasonic polling, IR, servo and buzzer all run concurrently.
- **Ultrasonic:** poll each sensor about every 250 ms, **staggered** (S1 and S2 about 125 ms apart) to avoid cross-talk. Trigger 10 us pulse, `pulseIn(echo, HIGH, 6000)` (timeout 6000 us, about 1 m). `distCm = duration * 0.0343 / 2`. Use a median of 3 readings, **hysteresis** (OCCUPIED when below 12 cm, FREE when above 14 cm) and require 3 consecutive agreeing readings before emitting an event. Thresholds are constants at the top of the file and will be calibrated on the real model.
- **IR (HW-201):** `pinMode(pin, INPUT_PULLUP)`. LOW = object present. Debounce about 30 ms. Emit `EVT:IR`.
- **Buzzer (active-LOW):** at the very start of `setup()` set the pin HIGH (off) **before** `pinMode(OUTPUT)` if possible, to avoid a boot chirp. LOW = on. Provide `buzzOn()`, `buzzOff()`, `beep(ms)` non-blocking.
- **Servo:** GPIO 23, driven directly with the ESP32 LEDC PWM (50 Hz, set up once; main-1.2 replaced `ESP32Servo` because its attach/detach stopped working after about a dozen gate cycles), pulse range about 500-2400 us. 0 deg = closed, 90 deg = open. Move in small steps over about 400 ms (non-blocking) to reduce current spikes. Detach the servo when idle to avoid jitter and standby current.
- **Gate state machine:** `CLOSED -> OPENING -> OPEN_WAIT_CAR -> CAR_TRANSIT -> CLEARING -> CLOSING -> CLOSED`.
  - On `CMD:GATE:OPEN`: open, emit `EVT:GATE:OPENED`, start a 10 s wait-for-car timer. If no IR activity before it ends: close and emit `EVT:GATE:TIMEOUT`.
  - **Direction:** OUTER then INNER = ENTRY. INNER then OUTER = EXIT.
  - After the car has crossed both sensors in order, close **1.2 s after the rear of the car clears the last-crossed sensor** (INNER for entry, OUTER for exit). Any new IR trigger during this 1.2 s restarts the timer.
  - **Never close while either IR sensor is triggered.** If it is, stay open or re-open.
  - On finish emit `EVT:GATE:ENTRY_DONE` or `EVT:GATE:EXIT_DONE`, then `EVT:GATE:CLOSED`.
- **Watchdog:** if no `CMD:PING` (or any command) for 15 s, treat the host as offline: close the gate when the lane is clear and ignore `CMD:GATE:OPEN` until a `CMD:PING` arrives again.
- **Boot:** print `EVT:BOOT:<version>`, then heartbeats.
- **Self-test:** `CMD:TEST:ALL` runs the bench checks in Section 9 and prints `TEST:` lines.

---

## 8. Software specification

### 8.1 Repo layout (suggested)

```
/                  (project root, this file lives here)
  server/          Node.js + Express + Socket.io + Mongoose
  client/          React (Vite): routes /, /kiosk, /admin
  bridge/          Python bridge (OpenCV + pyzbar + pyserial + python-socketio)
  firmware/        bench_test/ and main/ (Arduino sketches)
  tools/           helper scripts (QR generator, fake gateway client)
  docs/            progress.md, environment.md, wiring notes
```

### 8.2 Tech and libraries

- Server: Node LTS, Express, Mongoose (Atlas), `socket.io`, `qrcode` (QR image generation), built-in `crypto` (HMAC-SHA256), `dotenv`, `cors`. Tests: Vitest or Jest + supertest.
- Client: Vite + React, `react-router-dom`, `socket.io-client`, `axios` or fetch. Plain CSS or a light utility library. Keep the UI simple and mobile-friendly.
- Bridge: Python 3.10+, `opencv-python`, `pyzbar` (fallback to `cv2.QRCodeDetector` if pyzbar/zbar fails), `pyserial`, `python-socketio[client]` + `websocket-client`, `python-dotenv`.
- Firmware: Arduino core for ESP32, `ESP32Servo`.

### 8.3 Environment variables

`server/.env` (and `.env.example`): `PORT=3000`, `MONGODB_URI=<Atlas string, ask the user>`, `QR_SECRET=<long random>`, `GATEWAY_TOKEN=<long random>`, `ADMIN_KEY=<random>`, `RATE_PER_HOUR=20` (INR), `MINUTES_PER_BILLED_HOUR=60` (set to 1 for fast demos), `RESERVATION_HOLD_MIN=30`, `STRICT_EXIT_CHECK=false`, `NODE_ENV`.

`bridge/.env`: `SERVER_URL=https://<vps>`, `GATEWAY_TOKEN=...`, `SERIAL_PORT=COMx` (or auto-detect CP2102), `CAMERA_INDEX=0`, `SCAN_DEBOUNCE_SEC=4`, `SNAPSHOT_DIR=./snapshots`.

`client`: `VITE_API_URL` (empty when served from the same origin).

### 8.4 Data models (MongoDB)

- **Slot:** `number` (1 or 2), `status` (`AVAILABLE | RESERVED | OCCUPIED | WRONG_SLOT`), `currentBooking` (ref), `lastDistanceCm`, `updatedAt`.
- **Booking:** `name`, `mobile`, `email`, `vehicleNo`, `slot` (1 or 2), `hours`, `amount`, `paid` (bool), `paidAt`, `status` (`RESERVED | INSIDE | COMPLETED | EXPIRED | CANCELLED`), `qrNonce`, `pendingAction` (`null | ENTRY | EXIT`), `entryAt`, `exitAt`, `createdAt`, `validUntil` (reservation hold).
- **EventLog:** `ts`, `source` (`gateway | esp32 | api | admin | system`), `type`, `payload`.

### 8.5 QR token

Token string = `<bookingId>.<qrNonce>.<hmac>` where `hmac = base64url(HMAC_SHA256(QR_SECRET, bookingId + "." + qrNonce))`. The QR contains **only this token**, never personal data. Rendered as a PNG data URL by the server. The token is valid only after payment. Replay is blocked by the booking state machine plus `pendingAction`, not by token expiry alone.

### 8.6 Booking and slot state machine

- Create booking (slot AVAILABLE) -> booking `RESERVED`, slot `RESERVED`, `validUntil = now + RESERVATION_HOLD_MIN`. Reject if the slot is not AVAILABLE.
- Pay -> `paid = true`, QR becomes available.
- **Entry scan** (booking `RESERVED`, paid, not expired, `pendingAction` null): set `pendingAction = ENTRY`, send `CMD:GATE:OPEN`, emit kiosk `WELCOME`.
  - On `EVT:GATE:ENTRY_DONE`: booking -> `INSIDE`, clear `pendingAction`, set `entryAt`.
  - On `EVT:GATE:TIMEOUT`: clear `pendingAction` (token usable again).
- **Parking:** `EVT:SLOT:n:OCCUPIED`. If there is exactly one `INSIDE` booking and `n` equals its slot: slot `OCCUPIED`. If `n` is a different slot (or there is no `INSIDE` booking for it): slot `WRONG_SLOT`, send `CMD:BUZZ:ON`, kiosk `WRONG_SLOT` warning (banner + voice), portal alert. When that slot becomes FREE: buzzer off and the slot returns to `AVAILABLE` (or `RESERVED` if it holds a reservation). Known limitation: with two cars inside at once, car-to-slot mapping is ambiguous, so wrong-slot demos use one car at a time.
- **Exit scan** (booking `INSIDE`, `pendingAction` null): if `STRICT_EXIT_CHECK` is true and the booked slot still reads OCCUPIED, deny. Otherwise `pendingAction = EXIT`, `CMD:GATE:OPEN`, kiosk `GOODBYE`.
  - On `EVT:GATE:EXIT_DONE`: booking -> `COMPLETED`, slot `AVAILABLE`, set `exitAt`.
- **Expiry:** a periodic job marks unpaid or unused `RESERVED` bookings `EXPIRED` after `validUntil` and frees the slot.
- **Billing:** `amount = max(1, hours) x RATE_PER_HOUR`. Stretch goal: overstay charge at exit using `MINUTES_PER_BILLED_HOUR` (adds a `PAYMENT_PENDING` state with a second mock payment before the exit gate opens).
- Entry vs exit is decided **only** from booking status. Ignore duplicate scans of the same token within `SCAN_DEBOUNCE_SEC` or while `pendingAction` is set.

### 8.7 REST API (public, used by the React app)

- `GET /api/slots`
- `POST /api/bookings` body: name, mobile, email, vehicleNo, slot, hours
- `POST /api/bookings/:id/pay` (mock payment: marks paid, returns QR)
- `GET /api/bookings/:id` and `GET /api/bookings/lookup?mobile=&id=`
- `GET /api/health`

Admin (header `x-admin-key`): `GET /api/admin/bookings`, `GET /api/admin/events`, `POST /api/admin/gate/open`, `POST /api/admin/gate/close`, `POST /api/admin/buzzer/off`, and the **simulator**:
`POST /api/admin/sim/scan` (token), `POST /api/admin/sim/slot` (slot, occupied), `POST /api/admin/sim/gate-done` (ENTRY_DONE, EXIT_DONE, TIMEOUT). The simulator endpoints **call the exact same internal handlers** the real gateway events call. Disable them when `NODE_ENV=production` unless an env flag enables them.

### 8.8 Socket.io

- **Gateway namespace `/gateway`** (auth: `GATEWAY_TOKEN` in the handshake). Bridge -> server: `gw:scan {token, ts}`, `gw:event {type, slot?, state?, dist?, raw}`, `gw:hb`. Server -> bridge: `gw:cmd {cmd, reqId}` (cmd is one of `GATE:OPEN`, `GATE:CLOSE`, `BUZZ:ON`, `BUZZ:OFF`, `BUZZ:BEEP:<ms>`). Bridge -> server: `gw:ack {reqId}`.
- **Default namespace** (browsers): `slots:update`, `booking:update` (rooms by booking ID), `kiosk:event {type, name, slot, text}`, `admin:log`, `gateway:status {bridgeOnline, espOnline, lastHb}`.
- Admin sockets require the admin key.

### 8.9 Python bridge behaviour

- Open the serial port (auto-detect a CP2102 device if `SERIAL_PORT` is empty), read lines, parse `EVT:` lines, forward to the server. Send `CMD:PING` every 2 s. Write server commands to serial as `CMD:...\n`.
- Camera loop: `cv2.VideoCapture(CAMERA_INDEX)` (on Windows try `cv2.CAP_DSHOW`), decode QR codes continuously, **debounce about 4 s per token**, save a snapshot to `SNAPSHOT_DIR`, emit `gw:scan`.
- Reconnect automatically with backoff to both the server and the serial port. Never crash on a bad frame or a bad serial line.
- **Mock modes** for development without hardware: `--mock-serial` (simulated ESP32 that reacts to commands and prints realistic events) and `--mock-camera <folder|image>` (feeds saved QR images). The real and mock paths share the same code beyond the transport layer.

### 8.10 React app routes

- **`/` Driver (mobile first):** live slot cards (Available / Reserved / Occupied / Wrong slot), booking form, pay page (amount, mock Pay button), "My QR" pass page (QR image, booking details, status, live timer), lookup by mobile + booking ID, and a wrong-slot alert banner.
- **`/kiosk` Gate kiosk (full screen, display-only):** big status banner (IDLE, WELCOME, WRONG_SLOT, GOODBYE, DENIED, OFFLINE), live slot status, last scan result (first name only, vehicle number masked), gate state, bridge/ESP online indicator. A one-time **"Start kiosk" button** must unlock audio. Voice via `window.speechSynthesis` (language `en-IN`, fallback `en-US`), a short chime (WebAudio beep) before speech, queue and cancel old speech so lines never overlap. Example lines: "Welcome, Rahul! Please proceed to slot 1." / "Wrong slot. Please move to slot 2." / "Thank you, Rahul. Drive safe."
- **`/admin` Dashboard (protected by admin key):** live slot grid, bookings table, event log, bridge and ESP32 heartbeat indicators, manual gate open/close, buzzer silence, simulator buttons (scan, park in slot 1 or 2, wrong slot, car left, gate-done events), optional revenue total.

---

## 9. Hardware bench tests (firmware/bench_test) `[HUMAN]` heavy

Wire **incrementally**, one subsystem at a time, powering down between wiring changes. After each test, print clear PASS/FAIL on serial and tell the user what to observe. The user has no multimeter, so rail voltages are identified with the ESP32 ADC through a divider.

**ADC rail-check method (safe at 5V):** build one divider on the breadboard (1k from the "top" jumper, 2.2k to GND, midpoint to shield **D34 S pin** = GPIO34, ADC1). The "top" jumper touches the point under test. GPIO34 never sees more than about 3.4V. Read `analogRead(34)` (11 dB attenuation, 0-4095, nonlinear near the top):

| Reading | Meaning |
|---|---|
| about 0-100 | GND |
| about 2400-3300 | 3.3V |
| 3900 or more (saturated) | 5V |

| Test | What the sketch does | `[HUMAN]` action and PASS criteria |
|---|---|---|
| **B0** | Boot only, nothing else wired. Print `EVT:BOOT`, heartbeat. | PWR LED on, COM port visible, boot line seen in serial output. |
| **B1** | Rail identification: print ADC reading and classification every 500 ms. | (a) Touch the divider top to the V pin of the unused **VP row**: must read **5V**. If it reads 3.3V, the JUMP cap is still wrong (fix, repeat). (b) Touch it to each power-block pin one at a time (list each pin by position): note which read GND, 3.3V, 5V. Record the mapping in `docs/wiring_notes.md`. Do not wire sensors until 5V and 3.3V pins are known. |
| **B2** | Buzzer: idle HIGH, then beep 200 ms every 2 s. | VCC to the 3.3V rail. Silent when idle, clear beep on command. Constant hum when idle = wrong wiring (VCC on 5V, or I/O floating). |
| **B3** | Servo: slow sweep 0 -> 90 -> 0, repeated. | Capacitor in place. Smooth motion. **If the ESP32 resets** (new `EVT:BOOT` line appears), report it (see risks). |
| **B4** | IR sensors: print OUTER and INNER state on change. | Hold a white card 2-5 cm in front. Module output LED lights and serial shows 1. Adjust the blue pot until it triggers only at the intended distance. The two sensors must trigger independently (shield them). |
| **B5** | Ultrasonic: print distance per sensor, S1 then S2. | Divider midpoint wired to D34 / D35, sensor Vcc on a V pin (5V). Free road about 15 cm, hand at 5 cm reads about 5 cm. Timeouts show as -1. Never plug an Echo wire straight into a GPIO. |
| **B6** | Everything together, non-blocking, with serial commands. | Sensors, IR and buzzer respond while the servo moves. Command response under 50 ms. |
| **B7** | Gate state machine dry run, using hands or a card instead of a car. | OUTER then INNER gives `ENTRY_DONE`, the gate closes 1.2 s after the last sensor clears. INNER then OUTER gives `EXIT_DONE`. No car gives `TIMEOUT` after 10 s. Re-triggering during the 1.2 s restarts the timer. |

`CMD:TEST:ALL` in the final firmware replays the non-physical parts and prints `TEST:` lines.

---

## 10. Software testing strategy

- Use **separate databases**: `parking_dev` and `parking_test` on Atlas (different DB names in the URI). Never run tests against the demo database.
- Unit tests: QR token create/verify (tampered token fails), booking state machine, slot logic including WRONG_SLOT and its recovery, billing.
- API tests (supertest): booking conflict on a taken slot, pay flow, lookup, admin key required, simulator disabled in production.
- Socket tests: gateway auth (wrong token rejected), scan -> command -> done events, kiosk events emitted.
- **End-to-end simulator script** (`tools/e2e_sim.*`) that walks the full story with no hardware: book -> pay -> scan (entry) -> `ENTRY_DONE` -> park in the right slot -> wrong-slot case -> leave -> scan (exit) -> `EXIT_DONE`. Must pass before any hardware integration.
- Bridge tests with `--mock-serial` and `--mock-camera`.
- Always show actual test output as evidence when finishing a phase.

---

## 11. VPS deployment (Phase 9)

Ask the user for: VPS OS and size, public IP, SSH access method, whether a **domain or subdomain** is available (strongly preferred, so HTTPS/wss works), and the Atlas connection string.

- Suggested stack: Ubuntu LTS, Node LTS, `pm2` for the Node process, `nginx` reverse proxy (with WebSocket upgrade headers for Socket.io), Let's Encrypt via `certbot` if a domain exists, `ufw` allowing 22, 80, 443 only.
- Build the React app and serve it from Express (simplest) or nginx.
- Add the VPS public IP to the **Atlas network access list**.
- Env vars set on the server (never in git). Strong random `QR_SECRET`, `GATEWAY_TOKEN`, `ADMIN_KEY`.
- Add basic protection: input validation, `express-rate-limit` on public endpoints, CORS limited to the site origin, no secrets or tokens in logs.
- Verify from outside: `/api/health`, the driver page on a phone over mobile data, the kiosk tab on the laptop, and the bridge connecting over wss.
- Viva-day backup: the same code must be able to run locally (`MONGODB_URI` can point to a local MongoDB, `SERVER_URL` can be `http://localhost:3000`). Document this in `docs/backup_plan.md`.

---

## 12. Implementation plan (step by step)

Phases 2-5 (pure software) and Phase 6 (hardware bench) are independent. Ask the user in Phase 0 which track to start with. Default: software first while the user fixes the JUMP cap and wires parts.

### Phase 0 - Environment check `[AUTO]` + `[HUMAN]`

1. Run and record the output in `docs/environment.md`: `node -v`, `npm -v`, `python --version` (or `py --version` / `python3 --version`), `pip --version`, `git --version`, `code --version`. Requirements: Node 18+ (LTS preferred), Python 3.10+, git. Report anything missing or too old and stop.
2. Detect the OS. List serial ports (Windows PowerShell: `[System.IO.Ports.SerialPort]::GetPortNames()`; Linux: `ls /dev/ttyUSB* /dev/ttyACM*`; macOS: `ls /dev/cu.*`).
3. Check `python -m venv` works.
4. Check for `arduino-cli`. If missing, ask the user before installing it (or PlatformIO).
5. Ask the user for: Atlas connection string, VPS details (Section 11), domain availability, preferred rate per hour, which track to start with.
6. Create `docs/progress.md`. `[GATE]`: user confirms the environment summary.

### Phase 1 - Scaffold `[AUTO]`

1. `git init`, `.gitignore` (node_modules, .env, venv, snapshots, build output).
2. Create the folder layout from Section 8.1, `server` and `client` projects, `bridge` with a venv and `requirements.txt`, `.env.example` files.
3. Verify: server prints a health route response, client dev server starts, Atlas connection succeeds (using `parking_dev`). Commit.

### Phase 2 - Backend core `[AUTO]`

1. Mongoose models (Slot, Booking, EventLog) and a seed script creating slots 1 and 2.
2. Services: QR token (HMAC), booking state machine, slot logic, billing, event log.
3. REST routes (Section 8.7), admin auth, reservation expiry job.
4. Socket.io: default namespace events and the authenticated `/gateway` namespace with the command/ack flow (Section 8.8).
5. Internal "gateway handlers" for scan and ESP events, shared by the real gateway and the simulator routes.
6. Simulator routes. Commit.

### Phase 3 - Backend tests `[AUTO]` then `[GATE]`

Write and run the tests in Section 10 including the end-to-end simulator script. Show the passing output. `[GATE]`: user approves before the UI work.

### Phase 4 - React app `[AUTO]`

1. Driver pages (slots, booking form, pay, My QR, lookup) with live updates.
2. Kiosk page with audio-unlock button, banner states, voice and chime.
3. Admin page (key prompt, live grid, bookings, logs, controls, simulator).
4. Verify with the simulator: the full story works in the browser; the kiosk speaks "Welcome, <first name>" on entry. `[GATE]`: user tries the flow on their phone (local network or after deployment) and confirms the UI is acceptable.

### Phase 5 - Python bridge `[AUTO]`

1. Transport layer (real serial / mock serial) and camera layer (real webcam / mock images), Socket.io client with reconnect, the 4 s scan debounce, snapshot saving.
2. Camera helper: list camera indexes and show a test frame with the QR decoded (`python bridge/tools/camera_check.py`).
3. Run against a local server in mock modes and show logs of a full entry and exit. `[HUMAN]` later: the user holds a real QR (phone screen or printed) in front of the C270 to test decoding. Tips: raise phone brightness, hold the QR 10-20 cm away, avoid glare.

### Phase 6 - Hardware bench `[HUMAN]` heavy, `[GATE]` after each step

1. Walk the user through the **pre-power checklist** (Section 4.8). `[GATE]`.
2. Install the ESP32 core and `ESP32Servo` via `arduino-cli`, compile `firmware/bench_test`.
3. Flash with `arduino-cli upload -p <PORT> --fqbn esp32:esp32:esp32`. If the upload fails to connect, ask the user to hold the **BOOT** button while it starts connecting.
4. Run tests B0 to B7 (Section 9) in order, one at a time, giving the user an exact wiring step before each test. Record results in `docs/wiring_notes.md`. Stop on any failure and diagnose with the user.

### Phase 7 - Production firmware `[AUTO]` + `[HUMAN]`

1. Write `firmware/main` per Section 7 and the protocol in Section 6. Keep constants (thresholds, timers) at the top.
2. Compile, flash, then test serial commands from a serial terminal (or the bridge in mock-camera mode). `[GATE]`: user confirms servo, buzzer and events behave as specified.

### Phase 8 - Local integration `[AUTO]` + `[HUMAN]`

1. Run the server locally, the bridge with the real ESP32 and real webcam, and the kiosk in a browser.
2. Walk the full story with a toy car (or hand and card): book, pay, scan, gate opens, car passes, parks, wrong slot with buzzer, exit scan, gate opens, car leaves.
3. Fix timing, thresholds and sensor placement. Update constants. `[GATE]`.

### Phase 9 - VPS deployment `[AUTO]` + `[HUMAN]`

Follow Section 11. The bridge now points at the VPS. Repeat the full story with the phone on mobile data. `[GATE]`.

### Phase 10 - Model assembly, rehearsal, viva readiness `[HUMAN]`

1. Assemble the thermocol model. Mount sensors per Section 4.7, secure all jumpers (loose jumpers cause intermittent failures).
2. Calibrate IR pots and ultrasonic thresholds on the finished model.
3. Rehearse the demo script (Section 13) at least three times. Test the backup plan (local server and local MongoDB) once.
4. Write `docs/viva_notes.md`: architecture summary, block diagram description, answers to likely questions (why ESP32 handles gate timing locally, why HMAC QR, why a bridge, why HC-SR04 echo needs a divider, active-LOW buzzer, etc.).

---

## 13. Demo script and acceptance criteria

Demo story: (1) Phone shows live slot availability. (2) Book slot 1 for 1 hour, pay, show QR. (3) Show the QR to the webcam: kiosk says "Welcome, <name>", gate opens, car passes, gate closes 1.2 s after it clears; a second car cannot tailgate. (4) Car parks in slot 1: slot becomes OCCUPIED live on phone and admin. (5) Park in the wrong slot: buzzer, kiosk warning and voice, phone alert. (6) Move to the right slot: alert clears. (7) Scan QR again: goodbye, gate opens, car exits, booking COMPLETED, slot AVAILABLE. (8) Show a replayed QR being rejected.

Acceptance criteria:

- Full story passes with no manual database edits, at least 3 times in a row.
- Gate never closes while a car is in the gate area.
- Replayed or tampered QR is rejected and logged.
- Gate stays closed when the bridge, ESP32 or internet is offline, and the kiosk shows OFFLINE.
- No ESP32 resets during servo movement.
- Kiosk speech never overlaps; sound unlocked by the Start button.
- All secrets are outside git.

---

## 14. Known risks and mitigations

- **Servo current / brownouts:** SG90 draws a high spike when it starts or stalls. Mitigations in order: capacitor close to the servo, slow stepped movement, servo detached when idle, short servo wiring, a different or USB 3.0 laptop port, a powered USB hub. Only if resets persist, discuss a separate supply with the user (for example into the shield DC jack, 6.5-16 V, which feeds the shield regulator) because two 5V sources must never be joined carelessly. Always keep grounds common.
- **JUMP cap on the wrong pins:** V pins would be 3.3V, sensors and servo misbehave. Verify with B1.
- **Reverse polarity or a wrong power pin:** damages HC-SR04 or IR boards. Re-check each Vcc and Gnd wire before power-up.
- **IR sensors are reflective:** dark cars reflect poorly; two sensors can disturb each other. Use shields, tune the pots, put white stickers on the car.
- **Wrong-slot ambiguity with two cars:** documented limitation; demo with one car.
- **Internet dependency:** the laptop and the phone both need internet. Keep a phone hotspot as backup and the local-run backup plan ready.
- **Atlas access list:** only the VPS IP (and the developer's IP during development) is allowed. Timeouts usually mean a blocked IP.
- **COM port is exclusive:** close Serial Monitor and the Arduino IDE before starting the bridge.
- **pyzbar needs the zbar library** on Linux/macOS; fall back to OpenCV's QR detector.
- **Browser audio:** blocked until the first click; use the Start kiosk button. Check laptop speaker volume.
- **QR scanning of phone screens:** glare and low brightness; hold the QR still for about a second.
- **GPIO 34/35 are input-only** and have no internal pull-ups: fine for Echo, do not use for outputs.
- **Jumper length:** 20 cm jumpers may not reach model positions; chain a F-F with an M-F.

---

## 15. Open items and assumptions to confirm with the user

- Windows is assumed. Confirm in Phase 0.
- VPS OS, IP, domain/subdomain, SSH method, and whether Express will serve the React build or nginx will.
- Atlas connection string and database names.
- Rate per hour (default INR 20) and `MINUTES_PER_BILLED_HOUR` for demos.
- Whether to build the optional overstay charge at exit.
- Exact mapping of the shield power-block pins (found in B1).
- Confirmation that the JUMP cap was moved to 5V + V.
- Whether a printed QR or a phone screen will be used at the gate during the viva.

---

## 16. First message to send Claude Code (copy/paste)

> Read `context.md` completely. Do not write any project code yet. Start with Phase 0: check my environment (Node, npm, Python, pip, git, VS Code, OS, serial ports), write the results to `docs/environment.md`, then ask me the Phase 0 questions (Atlas string, VPS details, domain, rate per hour, and whether to start with software or hardware). Follow the rules in Section 0 for the whole project.

