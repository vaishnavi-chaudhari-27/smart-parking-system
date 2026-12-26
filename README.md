# Smart Car Parking System (QR + IoT)

A working 2-slot smart parking prototype, built as a B.Tech ENTC final-year project.

A driver books a time slot online and pays (mock payment). They get a signed QR gate pass. At the gate, a webcam reads the QR, and an ESP32 opens a servo barrier and watches the car pass with IR sensors. Ultrasonic sensors in each slot report whether it is occupied. If a car parks in the wrong slot, a buzzer sounds and a voice warning plays. A kiosk screen and an admin dashboard update live.

![Full circuit](docs/wiring/full_circuit.png)

## Features

- **Online booking:** time-window bookings in 15-minute steps. A 5-minute buffer is kept between bookings, and overlapping bookings are refused. Mock payment (UPI, card, wallet). Cancel before the start for a full refund. Overstay is billed at exit.
- **QR gate pass:** HMAC-signed and tamper-proof. It is valid once for entry and once for exit. A replayed or tampered pass is rejected and logged.
- **Smart gate:** the ESP32 runs the gate safety logic itself:
  - Opens on a valid scan and closes 1.2 s after the car clears the IR sensors.
  - Re-opens if something is in the way, and blocks tailgating.
  - Stays closed if the laptop or the internet goes offline.
- **Slot sensing:** an HC-SR04 ultrasonic sensor in each slot detects OCCUPIED or FREE. If a car parks in the wrong slot, the buzzer, the kiosk warning and an alert on the driver's phone all go off.
- **Kiosk:** a full-screen gate display with a live camera preview, voice announcements, slot and gate status, and recent activity.
- **Admin dashboard:** bookings, live slot and gate status, event log, manual gate controls, a simulator and a demo clock.
- **Reliable booking:** retries are safe. A booking reply lost to a network blip is retried with the same request ID, so a driver is never charged twice.

## How it works

```
Phone / admin browser ──http(s)──┐
                                 ▼
          Server: Node + Express + Socket.io + React build ──► MongoDB Atlas
                                 ▲
                 Socket.io (GATEWAY_TOKEN)
                                 │
Laptop: Python bridge ◄── webcam (QR scans)
        │  + kiosk browser tab (/kiosk)
        │ USB serial
        ▼
ESP32 ──► servo gate, IR × 2, ultrasonic × 2, buzzer
```

| Folder | Runs on | What it is |
|---|---|---|
| `server/` | VPS (or laptop for development) | Node.js + Express + Socket.io + MongoDB (Mongoose). Handles booking rules, QR signing and checking, slot state, the event log and the admin API. In production it also serves the React build. |
| `client/` | Browsers (built and served by the server) | React (Vite). `/` driver site, `/kiosk` gate kiosk, `/admin` dashboard |
| `bridge/` | Laptop at the gate | Python. Webcam QR scanning, and USB serial to the ESP32. Connects to the server over Socket.io. |
| `firmware/` | ESP32 | Arduino sketches. `main/` is the production gate controller; `bench_test/` tests each part. |
| `tools/` | Laptop | Development launcher, and an end-to-end story simulator |
| `docs/` | — | Runbook, deployment guide, booking rules, wiring diagrams, progress log |

**Hardware:**
- ESP32 DevKit on an expansion board
- SG90 servo
- 2 IR obstacle sensors
- 2 HC-SR04 ultrasonic sensors (echo through a 1k/2.2k voltage divider)
- active-LOW buzzer
- webcam (Logitech C270, or the laptop camera)

Pin map and wiring: [docs/wiring/](docs/wiring/) and [context.md](context.md) §4.

## Setup (development, Windows)

You need:
- Node.js 22.13 or newer
- Python 3.10 or newer
- git
- a MongoDB Atlas database
- for the hardware: `arduino-cli` with the ESP32 core

```powershell
git clone https://github.com/vaishnavi-chaudhari-27/smart-parking-system.git
cd smart-parking-system

# 1. Server + client packages
npm run setup                                  # npm install in server\ and client\

# 2. Server secrets
Copy-Item server\.env.example server\.env      # fill in MONGODB_URI, QR_SECRET, GATEWAY_TOKEN, ADMIN_KEY
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"   # run once per secret

# 3. Python bridge
cd bridge
python -m venv venv
.\venv\Scripts\python.exe -m pip install -r requirements.txt
Copy-Item .env.example .env                    # GATEWAY_TOKEN must equal the one in server\.env
cd ..

# 4. Create the two slots in the database (safe to run again)
cd server; npm run seed; cd ..
```

## Run

**Software only (no hardware).** The server runs with auto-restart, and the web pages reload as you edit:

```powershell
npm run dev
```

**Demo with hardware.** Use three terminals, with the server running without auto-restart:

```powershell
cd server; npm start                                        # 1: API on http://localhost:3000
cd client; npm run dev                                      # 2: pages on http://localhost:5173
bridge\venv\Scripts\python.exe bridge\bridge.py             # 3: ESP32 (auto-detected COM port) + webcam
#   add --camera-index 0 to use the laptop camera, or --mock-serial --mock-camera bridge\mock_qr to run without hardware
```

Open these pages:
- Driver site: http://localhost:5173
- Kiosk: http://localhost:5173/kiosk (unlock with `ADMIN_KEY`)
- Admin: http://localhost:5173/admin

**Flash the ESP32** (stop the bridge first; replace COM3 with your port):

```powershell
arduino-cli compile --fqbn esp32:esp32:esp32 firmware\main
arduino-cli upload  -p COM3 --fqbn esp32:esp32:esp32 firmware\main
```

## Tests

```powershell
cd server; npm test                            # unit, booking rules, API, sockets, end-to-end (uses parking_test only)
bridge\venv\Scripts\python.exe -m unittest discover bridge\tests
```

## Deploy

The server and the React build run on a VPS as one PM2 process. The bridge stays on the laptop beside the gate and points `SERVER_URL` at the VPS. Step by step: [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

## Documentation

| Doc | What's in it |
|---|---|
| [docs/RUNBOOK.md](docs/RUNBOOK.md) | Every command: setup, run, tests, bridge options, serial commands, troubleshooting |
| [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) | VPS deployment with PM2 (optional nginx + HTTPS) |
| [docs/booking_rules.md](docs/booking_rules.md) | Time windows, buffer, overstay, cancellation, demo clock |
| [docs/wiring/](docs/wiring/) | Circuit diagrams, breadboard layout, model layout |
| [context.md](context.md) | Full specification: hardware, pin map, serial protocol, architecture |
| [docs/progress.md](docs/progress.md) | Build log with test evidence for each phase |

## Security

- Secrets live only in `server/.env` and `bridge/.env`. They are git-ignored and never committed; the `.env.example` files hold placeholders only.
- QR passes are HMAC-signed with `QR_SECRET`.
- The bridge has to authenticate with `GATEWAY_TOKEN`.
- Admin and kiosk access need `ADMIN_KEY`.
- Public endpoints are rate-limited and validate their input. In production, CORS is limited to the site's own address.
