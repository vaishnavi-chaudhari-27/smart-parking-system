# Wiring and bench test notes

Results of the hardware bench tests (context.md Section 9), recorded as they happen.

## B0 - Boot check (13 Dec 2026)

Setup: bare ESP32 (off the shield, nothing wired), USB-C data cable to the ESP32's own port.

| Check | Result |
|---|---|
| Red power LED | ON (user confirmed) |
| USB enumerates as CP2102 (VID 10C4, PID EA60) | Yes, so the cable is a **data** cable |
| CP210x driver | Was missing (error code 28). Installed the Silicon Labs CP210x Universal Windows Driver (signed by Silicon Labs, WHQL catalog). |
| COM port | **COM3** ("Silicon Labs CP210x USB to UART Bridge (COM3)") |
| Serial boot output at 115200 | Received: POWERON_RESET, ESP-IDF bootloader, chip revision 3, 4 MB flash, DIO 40 MHz. The factory firmware is Espressif AT firmware. |

Status: **hardware side PASS.** Still pending: flash `firmware/bench_test` (B0 sketch) and see `EVT:BOOT:bench-0.1` + heartbeats. Waiting for the arduino-cli ESP32 core download.

Note: when opening COM3 from a script, set DTR and RTS to False before opening, or the auto-reset circuit can hold the ESP32 in reset.

## Shield power-block pin mapping (B1)

Not measured yet.
