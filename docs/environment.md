# Environment check (Phase 0)

Checked: 13 Dec 2026, on the development laptop.

## Tool versions

| Tool | Result | Required | Status |
|---|---|---|---|
| OS | Windows 11 Home Single Language, 10.0.26300 (build 26300), 64-bit | Windows assumed | OK (confirmed Windows) |
| Shell | Windows PowerShell 5.1 (Git Bash also available) | - | OK |
| Node.js | v25.1.0 (`C:\Program Files\nodejs`) | 18+, LTS preferred | Works, but **not LTS** (see notes) |
| npm | 11.6.2 | - | OK |
| Python | 3.14.10 (`python` and `py` both work) | 3.10+ | OK |
| `python3` | Microsoft Store alias stub, no output | - | Do not use; use `python` or `py` |
| pip | 26.2.2 (Python 3.14) | - | OK |
| `python -m venv` | Created and ran a test venv (Python 3.14.10), then deleted it | must work | OK |
| git | 2.50.1.windows.1 | any | OK |
| VS Code | 1.149.0 (x64) | - | OK |
| arduino-cli | **Not installed** | needed in Phase 6 | Install later (ask first) |
| PlatformIO (`pio`) | Not installed | alternative to arduino-cli | Not needed |

## Hardware visible to the laptop

| Item | Result | Notes |
|---|---|---|
| Serial (COM) ports | **None** | Expected: the ESP32 is not plugged in yet. |
| CP210x USB-UART driver | **Not in driver store** | Windows Update usually installs it the first time the ESP32 is plugged in. If no COM port appears in test B0, install the Silicon Labs CP210x VCP driver (ask first). |
| Cameras | `720p HD Camera` (status OK) | Built-in laptop camera = OpenCV index 0. **Logi C270 HD WebCam = index 1** (confirmed by the user with `camera_check.py --index 1`, 13 Dec 2026); `bridge/.env` has `CAMERA_INDEX=1`. The index can change with a different USB port or boot order: re-check with the camera helper. |

## Notes and risks

1. **Node 25 is an odd-numbered "Current" release, not LTS**, and it is past its support window. It meets the 18+ requirement and is fine for local development. Recommendation: use the current even-numbered LTS on the VPS, and ideally on the laptop too, so dev and production match. Not blocking.
2. **Python 3.14 is very new.** `opencv-python` (abi3 wheels), `pyserial`, `python-socketio` and `python-dotenv` should install fine. `pyzbar` on Windows bundles the zbar DLL but sometimes needs the Visual C++ 2013 runtime. If it fails, the bridge falls back to `cv2.QRCodeDetector` (already planned in Section 8.2). This gets checked when the bridge venv is created in Phase 1.
3. **`.env.local` exists in the project root** with a `MONGODB_URI` (Atlas, `mongodb+srv`, user and password set, database name `CarParkingDB`). The secret was not printed. Atlas connectivity is not tested yet (Phase 1). This file must be git-ignored before `git init`.
4. Use `python` / `py` in all scripts and docs, never `python3`.

## Decisions and updates after Phase 0

- **Node:** the laptop keeps Node 25. All code targets **Node 22.13+** (the VPS runs v22.13.0): `engines` is set in both `package.json` files and the root has `.nvmrc` = 22. Every installed package was checked and supports Node 22.13. The test suite will also be run under Node 22 before deployment.
- **arduino-cli 1.6.0** installed with winget (`C:\Program Files\Arduino CLI`), with the `ESP32Servo` library and the `esp32:esp32` core 3.3.12.
- **Bridge venv** (`bridge/venv`, Python 3.14.10): opencv-python 5.1.0.95, pyserial 3.5, python-socketio 5.19.1, websocket-client 1.9.2, python-dotenv 1.2.4, pyzbar 0.1.9.
  - `pyzbar` **cannot load** `libzbar-64.dll` because the Microsoft Visual C++ 2013 runtime is missing. `cv2.QRCodeDetector` works and is the fallback. Whether to install the VC++ 2013 runtime gets decided in Phase 5 after a real C270 test.
- **Atlas:** the first attempt failed with `bad auth`. After the user reset the database-user password, the connection to `parking_dev` works (13 Dec 2026).
- **arduino-cli ESP32 core 3.3.12: installed (13 Dec 2026).** GitHub downloads on this ISP run at ~40-70 KB/s and keep dropping, so the 18 archives (~2 GB) were downloaded in the browser from Espressif's mirror (`https://dl.espressif.com/github_assets/<owner>/<repo>/releases/download/...`, ~5 MB/s), checked against the SHA-256 values in `package_index.json`, and placed in `%LOCALAPPDATA%\Arduino15\staging\packages`. `arduino-cli core install` then found them already downloaded. The B0 sketch compiles (`esp32:esp32:esp32`, 20% flash). `ESP32Servo` 6.0.0 is installed.
- `arduino-cli` is on the Windows PATH (new terminals); Git Bash in VS Code may need the full path `"C:\Program Files\Arduino CLI\arduino-cli.exe"`.
