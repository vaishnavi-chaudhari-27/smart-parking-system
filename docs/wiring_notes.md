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

Measured 13 Dec 2026 with the B1 divider probe (shield oriented with its USB-C at the bottom; the 2x4 block is at the bottom-left, "GND" printed on its left, "5V"/"3.3V" on its right).

| Row (top to bottom) | Left column ("GND") | Right column ("5V / 3.3V") |
|---|---|---|
| 1 | L1 = GND (0) | R1 = **5 V** (ADC 4095, saturated) |
| 2 | L2 = GND (0) | R2 = **5 V** (ADC 4095) |
| 3 | L3 = GND (0) | R3 = **3.3 V** (ADC 2606, about 3.36 V) |
| 4 | L4 = GND (0) | R4 = **3.3 V** (ADC 2607, about 3.36 V) |

Matches the silkscreen. Note: GND and "probe not touching" both read 0, so the left column check only proves no voltage is present; it will be proven as ground when a module is powered from it (B2).

### B0 sketch flash (13 Dec 2026): PASS
- `arduino-cli upload -p COM3 --fqbn esp32:esp32:esp32 firmware/bench_test` (core 3.3.12): 270 KB written, hash verified, auto-reset via RTS. No BOOT button needed.
- Serial at 115200 after an EN reset (`rst:0x1 POWERON_RESET`, `SPI_FAST_FLASH_BOOT`):
  ```
  EVT:BOOT:bench-0.1
  INFO:chip=ESP32-D0WD-V3 rev=301 cores=2 flashMB=4
  EVT:HB:2000
  EVT:HB:4000
  EVT:HB:6000
  ```
- Board, USB-serial, flashing and our serial protocol framing all work. No GPIO touched.

### JUMP cap (13 Dec 2026): set to 5V + V (photo check)
- User photo: the 3-pin JUMP header (labels 3.3V / V / 5V) has the cap on **V + 5V**, the 3.3V pin bare. Matches Section 4.1.
- To be proven electrically in B1 (VP row V pin must read 5V).

### B1 rail check: PASS
- Sketch `firmware/bench_test` bench-0.2 compiled (type `B1` in the serial monitor). Not flashed yet.
- Wiring diagram: [wiring/B1_rail_check.png](wiring/B1_rail_check.png). Spaced layout: R1 1k B5–B10, R2 2.2k C10–C15, yellow A10 → D34 S, black A15 → D34 G, probe at E5.
- Photo check (13 Dec 2026): shield 3-pin rows are printed **S · V · G with S on the outer edge and G next to the ESP32**. ESP32 seated with its EN/VP/VIN labels matching the shield's. User's wire colours: RED = row 10 → D34 S (signal), ORANGE = row 15 → D34 G (GND), BROWN = row 5 probe (loose). Diagram updated to match.
- Flashed bench-0.2 to COM3 (13 Dec 2026, core 3.3.12): 282 KB, hash verified. Boots, heartbeats OK.
- Probe loose: `B1:ADC=0` (2.2k pulls GPIO34 to GND; the "~0.21 V" is the ADC calibration floor, not a real voltage). Proves the divider ground path and the D34 S/G jumpers.
- **TP-A, V pin of the VP row: `ADC=4095` steady for ~75 s (150 samples)**. The ADC is saturated, which means the pin saw above ~3.1 V, so the probe saw at least ~4.6 V. A 3.3 V rail would read ~2700 (2.27 V at the pin). **Result: the shield's V pins carry 5 V, so the JUMP cap on V + 5V works. PASS.** (USB 5 V minus the DevKit's diode is typically ~4.7–4.9 V; the ADC cannot show the exact value above its range.)
- **TP-B, 2x4 power block: R1, R2 = 5 V; R3, R4 = 3.3 V; L1-L4 = 0 (GND).** Table in "Shield power-block pin mapping" above.
- Incident during TP-B: COM3 vanished once just after the probe went onto R1; it came back after a re-plug and R1 then read 5 V steadily. Most likely the USB cable was nudged (a probe on a supply pin goes through 1k, so it cannot short). No heat reported.
- Laptop note: the CP210x driver sometimes replays the last line many times right after the port opens; readings after that are clean. Ignore the burst.

## Full build (13 Dec 2026): diagram ready, not wired yet
- Diagram: [wiring/full_circuit.png](wiring/full_circuit.png). Module photos checked: HC-SR04 (Vcc Trig Echo Gnd), HW-201 IR (OUT GND VCC), MH-FMD buzzer (VCC I/O GND, "低电平触发" = active-LOW), SG90 (orange/red/brown), capacitor LH.NOVA 470 uF 25 V.
- Breadboard: S1 divider as in B1 (rows 5/10/15, a-e); S2 divider mirrored on f-j (1k i5-i10, 2.2k h10-h15, echo f5, j10 -> D35 S, j15 -> D35 G). a-e side rails: outer red = +5V (from VP row V), inner blue = GND (from VP row G), C1 across them at column 13. f-j side outer red = +3.3V (from power block R3), feeding IR OUTER, IR INNER and buzzer VCC.

## Full build bring-up (13–14 Dec 2026, bench-1.0 → bench-1.1)

- Wired per `docs/wiring/full_circuit.png`. User declined photos (wiring too dense to read); a self-check table was used instead. 3.3 V rail wires were placed at columns 27–30 (long breadboard); R3 was moved next to them in case the rail is split.
- At power-up the buzzer sounded continuously: the old B1 sketch did not drive GPIO25, so the active-LOW buzzer was on. Fixed by flashing bench-1.0, which sets it HIGH first.
- **IR OUTER/INNER:** first read stuck at 1 (LOW) with nothing in front, which was a wiring slip. After the user rechecked, idle = 0 and each sensor toggles independently. ✅ It flickers at the edge of its range, so the production firmware must debounce.
- **US S2 (D33/D35):** ✅ 174 cm to open space, 3 cm with a hand in front.
- **US S1:** −1 (no echo). Diagnosis:
  - The PINS command (added in bench-1.1) showed that row 5 → 1k → row 10 → red wire → D34 is good: 5 V at row 5 reads 3.16 V, the ADC maximum.
  - The original brown wire was replaced by a test jumper (male end in d5).
  - Sensor swap: the original S1 HC-SR04 gives −1 even on S2's proven wires, and while it is connected it also stops the good sensor from working. **That HC-SR04 is faulty and is marked BAD.**
  - The good sensor stays on S2. The D32 wires (Trig/Vcc/Gnd) are still untested with a known-good sensor. To do when the replacement arrives.
- Lesson: never apply 5 V directly to row 10, the divider midpoint, because that puts 5 V on GPIO34. Briefly happened during diagnosis (~seconds); D34 still reads normally afterwards.
- **Buzzer:** silent at idle ✅ (BUZZ beep test pending user confirmation).

## Rewire + replacement S1 (26 Dec 2026)

- User rewired the whole build from `full_circuit.png` and fitted a new HC-SR04 as S1.
- After reset: IR OUTER/INNER idle = 0 ✅; **US S1 (new) 35–51 cm ✅** (this also proves the D32 Trig/Vcc/Gnd wiring); US S2 60–270 cm ✅; echo pins idle 0 V ✅.
- ALL test: servo swept 0↔90 with no reboot ✅, buzzer beeped ✅, but **both US read −1 for as long as the servo was attached** (moving or holding). They recovered immediately after STOP (servo detached).
- Isolation test: servo plug removed from D13, same ALL test (PWM still generated) → US read ~17 cm normally. **So the cause is electrical: the attached servo's current pulses on the shared 5 V rail disturb the HC-SR04s.** It is not a software fault.
- Fix (already in context.md §7, no wiring change): production firmware detaches the servo when idle (moves take ~400 ms) and ignores ultrasonic readings while the gate is moving. To be verified in Phase 7. A separate servo supply (§14) only if that fails, and only after discussing it with the user.
- Minor: S2 gave occasional −1 among good readings while both sensors faced the same object at 17 cm (probably crosstalk). Production firmware should use median/majority filtering.
- Earlier "stuck after servo" episode (14 Dec) is explained by the same effect.

## Pin map v2 bring-up (26 Dec 2026, bench-1.2 → 1.4)

- User request: the left header was too congested. IR_OUTER moved to D19, IR_INNER to D18, buzzer to D22, servo to D23 (all right header). Ultrasonic is unchanged. context.md §4.2 updated; diagram regenerated.
- **Right header orientation confirmed:** printed G·V·S, with G next to the ESP32 and S on the outer edge (mirror of the left side). Proof: buzzer I/O on the outer pin beeps correctly on BUZZ.
- Tests: buzzer D22 ✅ (5 beeps, silent at idle). IR OUTER D19 ✅ and IR INNER D18 ✅ (each toggles independently with a hand wave). Servo D23 ✅ (0↔90, no reboot, so the right-header V = 5 V works). US S1 / S2 ✅ (5–7 cm with a hand in front).
- Two false alarms worth remembering:
  - **IR reads 1 when the module faces something** (table, wires, breadboard). The IRDIAG command (bench-1.3) tells a floating, unconnected pin apart from a driven LOW.
  - **US reads −1 when aimed at open space** (beyond ~4 m, the 25 ms timeout). Check with a hand at 20 cm before suspecting wiring.
- Teaching moment: user asked how to tell OUTER from INNER. The modules are identical; the role comes from mounting position (OUTER = road side of the barrier). They are tagged with paper labels.
