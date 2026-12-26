# Runbook: how to run and demo the Smart Car Parking System

This is the copy-paste guide for running the project day to day and on viva day.
It is updated at the end of every phase. Lines marked _(Phase N)_ do not work yet.

All commands are for **Windows PowerShell**, run from the project folder:

```powershell
cd "C:\Users\Vaishnavi Chaudhari\OneDrive\Desktop\car-parking-system"
```

---

## 1. One-time setup (fresh clone or new laptop)

```powershell
# Server + client packages (from the project root)
npm run setup                                  # = npm install in server\ and client\
Copy-Item server\.env.example server\.env     # then fill in MONGODB_URI and the 3 secrets

# Python bridge
cd bridge
python -m venv venv
.\venv\Scripts\python.exe -m pip install -r requirements.txt
Copy-Item .env.example .env                    # GATEWAY_TOKEN must equal the one in server\.env
cd ..
```

Generate a random secret (run once per secret):

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Secrets live only in `server\.env` and `bridge\.env`. Both are git-ignored. Never paste them in chat, logs or GitHub.

## 2. Development (software only, no hardware)

One command from the project root starts both (backend with auto-restart + React app with hot reload). The output is prefixed `[server]` / `[client]`, and **Ctrl+C stops both**:

```powershell
npm run dev
```

If PowerShell says "running scripts is disabled", use `npm.cmd run dev` (or once: `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`).

Other root shortcuts: `npm run build` (client build), `npm start` (build + serve everything on port 3000), `npm test` (server tests).

Separately, if you prefer two terminals: `cd server; npm run dev` and `cd client; npm run dev`.

**Demo / hardware runs: use the server WITHOUT auto-restart.** `npm run dev` restarts the server whenever Windows (or OneDrive syncing this folder) reports a file change, even when nothing really changed. A restart in the middle of a booking drops the reply (seen on 26 Dec 2026). The booking page now retries safely, but for demos start the two parts like this (two terminals):

```powershell
cd server; npm start          # terminal 1: server, no auto-restart (restart it yourself after code changes)
cd client; npm run dev        # terminal 2: web pages on http://localhost:5173
```

Check it works:

```powershell
curl.exe http://localhost:3000/api/health
```

| What | URL |
|---|---|
| Driver page | http://localhost:5173/ |
| Gate kiosk | http://localhost:5173/kiosk |
| Admin | http://localhost:5173/admin |
| Health check | http://localhost:3000/api/health |

From a phone on the same Wi-Fi, use the laptop's IP instead of `localhost` (Vite prints it as "Network").

If the phone cannot connect, Windows Firewall is blocking Node: when Windows asks "Allow Node.js on private networks?", click **Allow** (private only). The Wi-Fi must be set to a *Private* network.

### Using the web app (Phase 4)

**Driver (phone):** `/` shows live slots (status now + next booking). "Book this slot" opens the form:
1. Pick a day and a time window (From / To, 15-minute steps).
2. Pick a slot. Each slot shows a day timeline; one that clashes with your time is marked *Taken*.
3. Enter your details.
4. **Pay** (simulated UPI/Card/Wallet). Paying creates the booking.

The pass page has the QR (*Save QR*, *Copy ID*) and a countdown for each phase: entry opens, entry open, time left, 5-min grace, overstay charge. It also has a **Cancel** button (full refund) until the start time, and updates live. Bookings are remembered on the device; `/find` looks one up by booking ID or mobile. All the rules are in [booking_rules.md](booking_rules.md).

**Kiosk (laptop/monitor at the gate):** open `/kiosk`. The first time on a device, enter `ADMIN_KEY` (staff only: the kiosk shows the live gate camera and drivers' names). The key is remembered on that device until you press the **lock** button (top right). After that, click **Start kiosk** once per page load (browsers only allow sound after a click). Then press the fullscreen button (top right) or F11. It shows a big banner (Welcome / Goodbye / Denied / Wrong slot / Offline), voice + chimes, the two slot tiles, the gate arm and recent activity. Mute button is top right. `/kiosk?preview` skips the Start overlay (no sound) for a quick look.

**Live camera on the kiosk:** while the bridge runs with a camera, the kiosk shows the gate camera on the left (mirrored like a selfie so drivers can aim; `/kiosk?mirror=0` turns that off). The frame is blue and scanning while idle, amber when a QR is in view, green with a check when the pass is accepted, red with a cross when it is refused. The bridge only sends frames while a kiosk tab is open: 15 per second, 960 px wide, about 45 KB each, so about 5 Mbit/s. On a slow link it sends fewer by itself, because the next frame waits for the server to confirm the last one. To lower it, set `KIOSK_STREAM_FPS` / `KIOSK_STREAM_WIDTH` in `bridge\.env` (e.g. 10 / 640; `0` = off).

**Camera speed:** The bridge reads the webcam through Windows Media Foundation at 1280x720, 30 fps. It falls back to DirectShow + MJPG (15 fps). The log shows `camera 1 opened: 1280x720 via Media Foundation` and then `camera 1: 30 fps`. If it says 10-15 fps, the room is too dark: the camera lengthens the exposure, which also blurs. Add light. A background thread keeps only the newest frame, so the picture never lags behind.

**Speed you should see:**
- QR in view → kiosk Welcome/Denied and voice in about 0.2 s. The bridge logs `scan result ... in N ms`, normally about 100-150 ms with Atlas.
- The pass then says "Gate is opening". "Parked" comes when the car has passed the gate sensors, about 3-4 s later; that is the real gate, not lag.
- For instant voice, the kiosk picks an offline Windows voice (e.g. "Microsoft Heera - English (India)"); "Online (Natural)" voices are slower. To add Indian English: Windows Settings → Time & language → Speech → Add voices. The server sends camera frames and gate events only to kiosks that unlocked with the admin key.

**Admin:** open `/admin` and log in with `ADMIN_KEY` from `server\.env` (kept for this browser tab only; *Lock* logs out). It shows bridge/ESP32/gate/buzzer status, revenue and counts, slot sensors, **Open/Close gate**, **Silence buzzer**, a bookings table (time window, amount + overstay/refund; search, Active/Past/All; **Mark exited** for a car that left without an exit scan) and the live event log.

**Demo clock (admin page):** *+5 min / +15 min / +1 hour* move the server's clock forward, so you can show expiry and overstay charges without waiting; *Reset to real time* undoes it. Every page follows the server clock. Always press Reset after a demo (restarting the server also resets it).

**Simulator panel (admin page, no hardware needed):** pick an active booking and press *Scan QR*, then *Car entered* / *Car exited* / *No car (timeout)* for the gate sensor, and *Car in slot N* / *Slot N empty* for each slot sensor. This is the easiest way to demo the whole story with just the laptop. (Disabled in production unless `ENABLE_SIMULATOR=true`.)

Demo story:
1. On the phone, book **now** for 30 min and pay.
2. Admin *Scan QR*: the kiosk says Welcome and the gate opens.
3. *Car entered*.
4. *Car in slot N*. To show the alarm, first use the wrong slot, then empty it and use the right one.
5. Optional: *+15 min* twice and *+5 min*, so the pass shows the overstay.
6. Admin *Scan QR* again (at least 15 s after entry): Goodbye, plus the ₹25 overstay if you jumped the clock.
7. *Car exited*, then *Slot N empty*.

### Production-style run (one server, port 3000)

```powershell
cd client; npm run build        # builds client\dist
cd ..\server; npm start         # serves the app + API on http://localhost:3000 (and http://<laptop-ip>:3000)
```

### Database helpers

```powershell
cd server
npm run seed                    # make sure slots 1 and 2 exist (safe)
npm run seed -- --reset         # DELETE all bookings + event logs in parking_dev, both slots AVAILABLE (clean demo start)
```

### Simulator (no hardware): drive the story with curl

The admin key is `ADMIN_KEY` in `server\.env`. In PowerShell, set it once per terminal:

```powershell
$K = (Select-String -Path server\.env -Pattern '^ADMIN_KEY=').Line.Split('=',2)[1]
$H = @{ 'x-admin-key' = $K; 'content-type' = 'application/json' }
$API = 'http://localhost:3000/api/admin/sim'
Invoke-RestMethod -Method Post -Uri "$API/scan"      -Headers $H -Body '{"bookingId":"<id>"}'
Invoke-RestMethod -Method Post -Uri "$API/gate-done" -Headers $H -Body '{"event":"ENTRY_DONE"}'
Invoke-RestMethod -Method Post -Uri "$API/slot"      -Headers $H -Body '{"slot":1,"occupied":true}'
```

Timing rules to remember in demos:
- Entry works from 5 min before the start until the end.
- The same QR is ignored for 4 s after a scan (`SCAN_DEBOUNCE_SEC`).
- An exit scan within 15 s of entry is ignored (`MIN_STAY_SEC`). These two use real time, not the demo clock.

Jump the demo clock with curl (simulator must be on):

```powershell
Invoke-RestMethod -Method Post -Uri 'http://localhost:3000/api/admin/clock' -Headers $H -Body '{"advanceMin":15}'
Invoke-RestMethod -Method Post -Uri 'http://localhost:3000/api/admin/clock' -Headers $H -Body '{"reset":true}'
```

## 3. Tests

```powershell
cd server; npm test             # 78 tests: unit + booking rules + API + sockets + e2e story (about 45 s)
```

Tests always use the `parking_test` database and wipe it, so they never touch `parking_dev` or demo data.

End-to-end story against a **running** server (needs both slots free for the next hour; takes ~25 s because of the real debounce and minimum-stay timings). It:
- books now (30 min) and shows an overlapping booking refused;
- books later, shows "too early" and cancels it with a refund;
- enters, shows the wrong-slot alarm, jumps the demo clock to 10 min after the end, and exits with a ₹25 overstay;
- resets the clock at the end.

```powershell
node tools\e2e_sim.mjs                                   # local server on port 3000
node tools\e2e_sim.mjs --url https://<vps-ip>            # VPS (set $env:ADMIN_KEY first)
```

Good viva demo of the backend: run it while the admin page and kiosk are open, and every step shows live.

## 4. Bridge (laptop to ESP32 + webcam)

The bridge connects the ESP32 (USB serial) and the webcam (QR) to the server. Run it from the **project root** in its own terminal, while the server is running. It reconnects by itself if the server, the USB cable or the camera drops out.

```powershell
bridge\venv\Scripts\python.exe bridge\bridge.py                  # real ESP32 (COM port auto-detected) + real webcam
bridge\venv\Scripts\python.exe bridge\bridge.py --show           # same, plus a local camera window (not needed: the kiosk shows the camera)
bridge\venv\Scripts\python.exe bridge\bridge.py --no-camera      # ESP32 only
bridge\venv\Scripts\python.exe bridge\bridge.py --camera-index 0  # use the laptop's built-in camera instead of the C270 (index 1)
bridge\venv\Scripts\python.exe bridge\bridge.py --server https://<vps-ip>    # against the VPS (or set SERVER_URL in bridge\.env)
bridge\venv\Scripts\python.exe bridge\bridge.py --help
```

Settings live in `bridge\.env` (copy of `bridge\.env.example`): `SERVER_URL`, `GATEWAY_TOKEN` (must equal the server's), `SERIAL_PORT` (empty = auto-detect), `CAMERA_INDEX`, `SCAN_DEBOUNCE_SEC`, `SNAPSHOT_DIR`. Every scan saves a JPEG in `bridge\snapshots\` (newest 20 kept, older ones deleted automatically; git-ignored).

Healthy start looks like:
```
connected to server http://localhost:3000
ESP32 serial connected on COM3 at 115200 baud
ESP32 online
camera: webcam 0, QR decoder: OpenCV
```

### No hardware: mock mode (full story on the laptop)

```powershell
bridge\venv\Scripts\python.exe bridge\tools\make_test_qr.py --slot 2      # books + pays slot 2 from now for 60 min (--minutes 30..720), saves bridge\mock_qr\<id>.png
bridge\venv\Scripts\python.exe bridge\bridge.py --mock-serial --mock-camera bridge\mock_qr
```

The mock camera "shows" the QR 5 s after start and then every 25 s (`--mock-camera-every`): entry, then exit, then the third scan is denied (ALREADY_USED). The mock ESP32 behaves like the real firmware (gate open, IR crossing, gate close, slot sensor). Type these in the bridge window (then Enter) during a demo:

| Type | Effect |
|---|---|
| `wrong 1` | the next car that enters parks in slot 1 (shows the wrong-slot alarm if it booked slot 2) |
| `park 2` / `leave 2` | slot 2 sensor occupied / free |
| `nocar` | the next gate opening times out (no car drives through) |
| `status` | gate, slots and buzzer of the mock ESP32 |

`--mock-serial` alone (real webcam) and `--mock-camera` alone (real ESP32) also work.

### Camera check

```powershell
bridge\venv\Scripts\python.exe bridge\tools\camera_check.py --list     # which camera indexes exist
bridge\venv\Scripts\python.exe bridge\tools\camera_check.py            # live window: hold a QR 10-20 cm away, green box = read
```

Put the index of the C270 in `CAMERA_INDEX` in `bridge\.env` (the built-in laptop camera is usually 0, an external USB webcam 1).

### Bridge tests

```powershell
bridge\venv\Scripts\python.exe -m unittest discover -s bridge\tests -v   # 17 tests, ~4 s, no server or hardware needed
```

Close Arduino IDE / any Serial Monitor first: only one program can open the COM port.

## 5. Firmware (ESP32)

Find the ESP32's COM port (plug it in first):

```powershell
[System.IO.Ports.SerialPort]::GetPortNames()
arduino-cli board list
```

Compile and flash _(Phase 6)_ (replace COM5 with your port):

```powershell
arduino-cli compile --fqbn esp32:esp32:esp32 firmware\main
arduino-cli upload  -p COM5 --fqbn esp32:esp32:esp32 firmware\main
arduino-cli monitor -p COM5 -c baudrate=115200           # Ctrl+C to exit
```

If the upload says "Failed to connect", hold the **BOOT** button on the ESP32 while it prints `Connecting...`, then release.

Test the production firmware by hand in the monitor (type a line, Enter). The bridge normally sends these; without `CMD:PING` every few seconds the ESP32 reports `EVT:ERR:HOST_TIMEOUT` after 15 s and refuses `GATE:OPEN` until the next ping.

```text
CMD:PING            keep the host watchdog happy (send again within 15 s)
CMD:STATUS          INFO: gate state, host online/offline, IR, slots, servo, loop timing
CMD:GATE:OPEN       open; closes 1.2 s after a car crosses, or after 10 s with no car
CMD:GATE:CLOSE      close now (refused with EVT:ERR:LANE_BLOCKED if an IR sees something)
CMD:BUZZ:BEEP:300   one 300 ms beep   (CMD:BUZZ:ON / CMD:BUZZ:OFF)
CMD:TEST:ALL        self-test: TEST:<part>:PASS|FAIL lines
```

Bench firmware (all parts, pin map v2): `arduino-cli upload -p COM5 --fqbn esp32:esp32:esp32 firmware\bench_test`, then type `IR`, `US`, `BUZZ`, `SERVO`, `ALL`, `IRDIAG`, `PINS`, `STOP`.

## 6. Viva-day startup order _(filled in at Phase 8-10)_

1. Laptop on internet (phone hotspot as backup).
2. Plug the ESP32 USB cable into the laptop, then the C270 webcam.
3. Start the bridge.
4. Open the kiosk tab at the VPS URL `/kiosk`, press **Start kiosk** (unlocks sound), go full screen (F11).
5. Open `/admin` and check that the bridge and ESP32 indicators are green.
6. Phone: open the driver page over mobile data.

## 7. Troubleshooting

| Symptom | Likely cause / fix |
|---|---|
| PowerShell: `npm.ps1 cannot be loaded because running scripts is disabled` | Windows blocks PowerShell scripts by default. Either type `npm.cmd` instead of `npm` (e.g. `npm.cmd run dev`), or allow scripts once for your user: `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` (answer Y), then reopen the terminal. |
| `arduino-cli core install` crawls or fails from 0% | GitHub is slow on this ISP. Download the archives from Espressif's mirror (`https://dl.espressif.com/github_assets/` + the part of the GitHub URL after `github.com/`) in a browser, put them in `%LOCALAPPDATA%\Arduino15\staging\packages`, run the install again. |
| Server prints `bad auth : authentication failed` | Wrong Atlas database-user password in `MONGODB_URI`. Reset it in Atlas, then Database Access. |
| Server hangs then `Server selection timed out` | Laptop IP not on the Atlas Network Access list. |
| No COM port when the ESP32 is plugged in | Charge-only USB cable, or the CP210x driver is missing (Device Manager shows "CP2102" with a warning). Install the Silicon Labs "CP210x Universal Windows Driver": right-click silabser.inf, Install. On this laptop the ESP32 is COM3. |
| Bridge says `GATEWAY_TOKEN ... does not match` | Copy the `GATEWAY_TOKEN` value from `server\.env` into `bridge\.env` (same value), restart the bridge. |
| Bridge says `ESP32 not found` | USB cable unplugged, a charge-only cable, or Serial Monitor/Arduino IDE has the port open. Close it; the bridge retries by itself. |
| Kiosk says *Denied: gate offline* | The server refuses scans while the bridge or ESP32 is offline. Check the bridge window shows `ESP32 online`. |
| Kiosk is silent | Press "Start kiosk" once; check laptop volume. |
| QR is not read | Raise phone brightness, hold 10-20 cm from the camera, avoid glare, hold still ~1 s. |
