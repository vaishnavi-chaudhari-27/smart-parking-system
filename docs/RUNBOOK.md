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
# Server
cd server; npm install; cd ..
Copy-Item server\.env.example server\.env     # then fill in MONGODB_URI and the 3 secrets

# Client
cd client; npm install; cd ..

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

Open two terminals:

```powershell
# Terminal 1: backend (auto-restarts on file changes)
cd server; npm run dev
```

```powershell
# Terminal 2: React app with hot reload
cd client; npm run dev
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

Timing rules to remember in demos: the same QR is ignored for 4 s after a scan (`SCAN_DEBOUNCE_SEC`), and an exit scan within 15 s of entry is ignored (`MIN_STAY_SEC`).

## 3. Tests

```powershell
cd server; npm test             # 60 tests: unit + state machine + API + sockets + e2e story (about 45 s)
```

Tests always use the `parking_test` database and wipe it, so they never touch `parking_dev` or demo data.

End-to-end story against a **running** server (needs a free slot; takes ~25 s because of the real debounce and minimum-stay timings):

```powershell
node tools\e2e_sim.mjs                                   # local server on port 3000
node tools\e2e_sim.mjs --url https://<vps-ip>            # VPS (set $env:ADMIN_KEY first)
```

Good viva demo of the backend: run it while the admin page and kiosk are open, and every step shows live.

## 4. Bridge (laptop to ESP32 + webcam) _(Phase 5)_

```powershell
cd bridge
.\venv\Scripts\python.exe bridge.py                      # real ESP32 + real webcam
.\venv\Scripts\python.exe bridge.py --mock-serial        # no ESP32 needed
.\venv\Scripts\python.exe tools\camera_check.py          # find the right CAMERA_INDEX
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
| Server prints `bad auth : authentication failed` | Wrong Atlas database-user password in `MONGODB_URI`. Reset it in Atlas, then Database Access. |
| Server hangs then `Server selection timed out` | Laptop IP not on the Atlas Network Access list. |
| No COM port when the ESP32 is plugged in | Charge-only USB cable, or the CP210x driver is missing (Device Manager shows "CP2102" with a warning). Install the Silicon Labs "CP210x Universal Windows Driver": right-click silabser.inf, Install. On this laptop the ESP32 is COM3. |
| Kiosk is silent | Press "Start kiosk" once; check laptop volume. |
| QR is not read | Raise phone brightness, hold 10-20 cm from the camera, avoid glare, hold still ~1 s. |
