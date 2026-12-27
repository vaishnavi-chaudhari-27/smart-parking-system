// Smart Parking — production firmware (context.md Sections 6 and 7, pin map v2).
//
// The ESP32 does the instant, local work: slot sensors, gate servo with
// anti-tailgating, buzzer, and a host watchdog. All business decisions
// (who may enter, which slot, alerts) are made by the server via the bridge.
//
// Serial: 115200 baud, ASCII lines ending in \n.
//   ESP32 -> host: EVT:BOOT / HB / SLOT / IR / GATE / ERR, ACK:<cmd>, TEST:<name>:<PASS|FAIL>:<detail>
//   host -> ESP32: CMD:GATE:OPEN | CMD:GATE:CLOSE | CMD:BUZZ:ON | CMD:BUZZ:OFF |
//                  CMD:BUZZ:BEEP:<ms> | CMD:PING | CMD:TEST:ALL
//
// Everything is non-blocking (millis() timers). The only blocking parts are
// the 10 µs trigger + pulseIn (max ECHO_TIMEOUT_US), the one-off servo homing
// in setup(), and CMD:TEST:ALL (about 2 s, typed by a human).

#include "types.h"  // structs/enums live here so the Arduino prototype generator sees them

const char *FW_VERSION = "main-1.5";

// One clock reading per loop() pass, used everywhere. Mixing this with a later
// millis() call can make "now - start" wrap around to a huge number.
unsigned long nowMs = 0;
unsigned long loopCount = 0, loopMaxUs = 0, loopPrevUs = 0;  // STATUS diagnostics

// ---------------- pins (context.md 4.2, map v2) ----------------
const int PIN_S1_TRIG = 32;
const int PIN_S1_ECHO = 34;   // via 1k / 2.2k divider, input-only pin
const int PIN_S2_TRIG = 33;
const int PIN_S2_ECHO = 35;   // via 1k / 2.2k divider, input-only pin
const int PIN_IR_OUTER = 19;  // road side of the barrier
const int PIN_IR_INNER = 18;  // parking side of the barrier
const int PIN_BUZZER = 22;    // active-LOW: LOW = sound
const int PIN_SERVO = 23;

// ---------------- tunable constants (calibrate on the model) ----------------
const float OCCUPIED_BELOW_CM = 12.0;   // median distance below this -> car present
const float FREE_ABOVE_CM = 14.0;       // above this -> slot empty (12..14 = hysteresis band)
const int SLOT_CONFIRM_READS = 3;       // consecutive agreeing readings before an event
const unsigned long ECHO_TIMEOUT_US = 6000;    // ~1 m
const float NO_ECHO_CM = 100.0;  // no echo within ~1 m = nothing close = counts as an EMPTY reading
const unsigned long US_PERIOD_MS = 250;        // each sensor polled every 250 ms...
const unsigned long US_STAGGER_MS = 125;       // ...S2 fires 125 ms after S1 (no cross-talk)
const int US_TIMEOUTS_FOR_ERR = 20;            // ~5 s of no echo -> EVT:ERR:SENSOR_TIMEOUT:n
const unsigned long US_QUIET_AFTER_SERVO_MS = 200; // servo current upsets the HC-SR04s

const unsigned long IR_DEBOUNCE_MS = 30;

// main-1.5: the arm opens the other way (towards the road, away from the ESP32).
// Closed is mid-range (90) so there is room to swing either way; the arm is re-seated on the
// shaft pointing up at 90. To swing the old way again: OPEN 180 (no re-seat needed).
const int SERVO_CLOSED_DEG = 90;
const int SERVO_OPEN_DEG = 0;
// Each duty update waits for the 20 ms PWM frame (measured ~40 ms per write),
// so use few, larger steps: 10 × 9° ≈ 400 ms for a 90° move.
const int SERVO_STEP_DEG = 9;
const unsigned long SERVO_STEP_MS = 40;
const unsigned long SERVO_SETTLE_MS = 200;     // hold before detaching

const unsigned long GATE_WAIT_CAR_MS = 10000;  // open but no car -> TIMEOUT
const unsigned long GATE_CLEAR_MS = 1200;      // close 1.2 s after the car clears
const unsigned long HOST_TIMEOUT_MS = 15000;   // no command for 15 s -> host offline
const unsigned long HEARTBEAT_MS = 2000;

// ---------------- buzzer ----------------
bool buzzHeld = false;            // CMD:BUZZ:ON
unsigned long beepUntil = 0;      // CMD:BUZZ:BEEP:<ms>
void buzzApply() {
  bool on = buzzHeld || (long)(beepUntil - millis()) > 0;
  digitalWrite(PIN_BUZZER, on ? LOW : HIGH);
}
void buzzOn() { buzzHeld = true; buzzApply(); }
void buzzOff() { buzzHeld = false; beepUntil = 0; buzzApply(); }
void beep(unsigned long ms) { beepUntil = millis() + ms; buzzApply(); }  // compared signed in buzzApply

// ---------------- servo (stepped, detached when idle) ----------------
// Driven straight from the ESP32's LEDC PWM hardware (set up once in setup()).
// "Released" = no pulses: the SG90 goes limp, draws no holding current and makes
// no noise for the HC-SR04s. (ESP32Servo's attach/detach was replaced in main-1.2:
// after about a dozen gate cycles attach() stopped working and the gate stuck open.)
const int SERVO_MIN_US = 500, SERVO_MAX_US = 2400;
const int PWM_BITS = 14;                         // 50 Hz, 20 ms period
bool servoPowered = false;
void servoPulse(int deg) {
  long us = SERVO_MIN_US + (long)deg * (SERVO_MAX_US - SERVO_MIN_US) / 180;
  ledcWrite(PIN_SERVO, us * ((1 << PWM_BITS) - 1) / 20000);
  servoPowered = true;
}
void servoRelease() { ledcWrite(PIN_SERVO, 0); servoPowered = false; }

int servoPos = SERVO_CLOSED_DEG, servoTarget = SERVO_CLOSED_DEG;
unsigned long servoLastStep = 0, servoReachedAt = 0;
bool servoMoving = false;
unsigned long usQuietUntil = 0;   // ultrasonic readings ignored until this time

void servoMoveTo(int deg) {
  servoTarget = deg;
  if (!servoPowered) servoPulse(servoPos);
  servoMoving = true;
}
bool servoAt(int deg) { return !servoMoving && servoPos == deg; }

void servoLoop(unsigned long now) {
  if (!servoPowered) return;
  usQuietUntil = now + US_QUIET_AFTER_SERVO_MS;
  if (servoMoving) {
    if (now - servoLastStep < SERVO_STEP_MS) return;
    servoLastStep = now;
    if (servoPos == servoTarget) { servoMoving = false; servoReachedAt = now; return; }
    int d = servoTarget - servoPos;
    servoPos += (abs(d) <= SERVO_STEP_DEG) ? d : (d > 0 ? SERVO_STEP_DEG : -SERVO_STEP_DEG);
    servoPulse(servoPos);
  } else if (now - servoReachedAt >= SERVO_SETTLE_MS) {
    servoRelease();
  }
}

// ---------------- IR (debounced; 1 = something in front) ----------------
Ir irs[2] = { {PIN_IR_OUTER, "OUTER", -1, -1, 0}, {PIN_IR_INNER, "INNER", -1, -1, 0} };
const int OUTER = 0, INNER = 1;
bool irActive(int i) { return irs[i].stable == 1; }
bool laneClear() { return !irActive(OUTER) && !irActive(INNER); }

void gateOnIr(int i, int value);  // gate state machine reacts to IR edges

void irLoop(unsigned long now) {
  for (int i = 0; i < 2; i++) {
    Ir &s = irs[i];
    int r = digitalRead(s.pin) == LOW ? 1 : 0;
    if (r != s.raw) { s.raw = r; s.changedAt = now; }
    if (r != s.stable && now - s.changedAt >= IR_DEBOUNCE_MS) {
      s.stable = r;
      Serial.printf("EVT:IR:%s:%d\n", s.name, r);
      gateOnIr(i, r);
    }
  }
}

// ---------------- ultrasonic slots (median of 3 + hysteresis + 3 confirms) ----------------
Slot slots[2] = { {1, PIN_S1_TRIG, PIN_S1_ECHO, {0}, 0, -1, -1, 0, 0, false},
                  {2, PIN_S2_TRIG, PIN_S2_ECHO, {0}, 0, -1, -1, 0, 0, false} };

float readCm(int trig, int echo) {
  digitalWrite(trig, LOW); delayMicroseconds(3);
  digitalWrite(trig, HIGH); delayMicroseconds(10);
  digitalWrite(trig, LOW);
  unsigned long us = pulseIn(echo, HIGH, ECHO_TIMEOUT_US);
  return us == 0 ? -1 : us * 0.0343f / 2.0f;
}
float median3(float a, float b, float c) {
  return max(min(a, b), min(max(a, b), c));
}

void slotSample(Slot &s) {
  float cm = readCm(s.trig, s.echo);
  if (cm < 0) {
    // A car under the sensor always echoes, so silence means the slot is empty.
    // (main-1.3 skipped these readings, so a slot could stay OCCUPIED after the car left.)
    // A single missed echo cannot free a slot: median of 3 + 3 agreeing readings.
    if (++s.timeouts >= US_TIMEOUTS_FOR_ERR && !s.errSent) {
      Serial.printf("EVT:ERR:SENSOR_TIMEOUT:%d\n", s.n);  // informational: floor not seen
      s.errSent = true;
    }
    cm = NO_ECHO_CM;
  } else {
    s.timeouts = 0; s.errSent = false;
  }
  s.hist[0] = s.hist[1]; s.hist[1] = s.hist[2]; s.hist[2] = cm;
  if (s.histCount < 3) { s.histCount++; if (s.histCount < 3) return; }
  float m = median3(s.hist[0], s.hist[1], s.hist[2]);

  int cand = (m < OCCUPIED_BELOW_CM) ? 1 : (m > FREE_ABOVE_CM) ? 0 : s.state;  // band keeps state
  if (cand < 0 || cand == s.state) { s.agree = 0; return; }
  if (cand == s.pending) s.agree++; else { s.pending = cand; s.agree = 1; }
  if (s.agree >= SLOT_CONFIRM_READS) {
    s.state = cand; s.agree = 0;
    Serial.printf("EVT:SLOT:%d:%s:%.1f\n", s.n, cand ? "OCCUPIED" : "FREE", m);
  }
}

unsigned long usCycleStart = 0; bool s2Due = false;
void usLoop(unsigned long now) {
  if (servoPowered || (long)(usQuietUntil - now) > 0) return;  // servo noise: skip
  if (now - usCycleStart >= US_PERIOD_MS) { usCycleStart = now; s2Due = true; slotSample(slots[0]); }
  else if (s2Due && now - usCycleStart >= US_STAGGER_MS) { s2Due = false; slotSample(slots[1]); }
}

// ---------------- host watchdog ----------------
unsigned long lastHostMs = 0;
bool hostOffline = false;

// ---------------- gate state machine ----------------
const char *GATE_NAMES[] = { "CLOSED", "OPENING", "OPEN_WAIT_CAR", "CAR_TRANSIT", "CLEARING", "CLOSING", "HOLD_OPEN" };
GateState gs = CLOSED;
unsigned long gsSince = 0;      // when the current state (or its timer) started
int firstSensor = -1;           // OUTER first = ENTRY, INNER first = EXIT
bool secondSeen = false;        // the car has reached the other sensor
unsigned long lastIrActivity = 0;

void gateSet(GateState s, unsigned long now) { gs = s; gsSince = now; }
int secondSensor() { return firstSensor == OUTER ? INNER : OUTER; }

void gateStartClosing(unsigned long now, const char *eventFirst) {
  if (eventFirst) Serial.println(eventFirst);
  servoMoveTo(SERVO_CLOSED_DEG);
  gateSet(CLOSING, now);
}

void gateOpenCmd(unsigned long now) {
  if (hostOffline) { Serial.println("EVT:ERR:HOST_OFFLINE"); return; }
  if (gs != CLOSED) return;  // already open or moving: nothing to do
  // The car usually waits in front of OUTER (entry) or INNER (exit) while its QR is
  // scanned, so a sensor that is already covered counts as the first one crossed.
  firstSensor = irActive(OUTER) ? OUTER : irActive(INNER) ? INNER : -1;
  secondSeen = false;
  servoMoveTo(SERVO_OPEN_DEG);
  gateSet(OPENING, now);
}

void gateCloseCmd(unsigned long now) {
  if (gs == CLOSED || gs == CLOSING) return;
  if (!laneClear()) { Serial.println("EVT:ERR:LANE_BLOCKED"); return; }  // never close on a car
  gateStartClosing(now, nullptr);
}

void gateOnIr(int i, int value) {
  unsigned long now = nowMs;
  lastIrActivity = now;
  if (value == 1 && gs == CLOSING) {          // something entered the lane while closing: re-open
    servoMoveTo(SERVO_OPEN_DEG);
    gateSet(HOLD_OPEN, now);
    return;
  }
  if (value == 1 && (gs == OPENING || gs == OPEN_WAIT_CAR) && firstSensor < 0) { firstSensor = i; secondSeen = false; }
  if (value == 1 && gs == OPEN_WAIT_CAR) gateSet(CAR_TRANSIT, now);
  if (gs == OPENING || gs == CAR_TRANSIT || gs == CLEARING) {
    if (value == 1 && firstSensor >= 0 && i == secondSensor()) secondSeen = true;
    if (value == 1 && gs == CLEARING) gateSet(CAR_TRANSIT, now);  // new trigger restarts the 1.2 s
  }
}

void gateLoop(unsigned long now) {
  switch (gs) {
    case CLOSED: break;
    case OPENING:
      if (servoAt(SERVO_OPEN_DEG)) {
        Serial.println("EVT:GATE:OPENED");
        lastIrActivity = now;
        gateSet(firstSensor >= 0 ? CAR_TRANSIT : OPEN_WAIT_CAR, now);  // car already at the gate
      }
      break;
    case OPEN_WAIT_CAR:
      if (now - gsSince >= GATE_WAIT_CAR_MS && laneClear()) gateStartClosing(now, "EVT:GATE:TIMEOUT");
      break;
    case CAR_TRANSIT:
      if (!laneClear()) break;
      if (secondSeen) gateSet(CLEARING, now);
      else if (now - lastIrActivity >= GATE_WAIT_CAR_MS) gateStartClosing(now, "EVT:GATE:TIMEOUT");  // car backed out
      break;
    case CLEARING:
      if (!laneClear()) { gateSet(CAR_TRANSIT, now); break; }
      if (now - gsSince >= GATE_CLEAR_MS)
        gateStartClosing(now, firstSensor == OUTER ? "EVT:GATE:ENTRY_DONE" : "EVT:GATE:EXIT_DONE");
      break;
    case HOLD_OPEN:   // re-opened for safety; close again once the lane has been clear for 1.2 s
      if (!laneClear()) gsSince = now;
      else if (servoAt(SERVO_OPEN_DEG) && now - gsSince >= GATE_CLEAR_MS) gateStartClosing(now, nullptr);
      break;
    case CLOSING:
      if (servoAt(SERVO_CLOSED_DEG)) { Serial.println("EVT:GATE:CLOSED"); gateSet(CLOSED, now); }
      break;
  }
  // Host offline: close as soon as the lane is clear (no event other than CLOSED).
  if (hostOffline && gs != CLOSED && gs != CLOSING && gs != HOLD_OPEN && laneClear()) gateStartClosing(now, nullptr);
}

// ---------------- self-test (CMD:TEST:ALL) ----------------
void selfTest() {
  Serial.printf("TEST:SERIAL:PASS:%s\n", FW_VERSION);
  digitalWrite(PIN_BUZZER, LOW); delay(150); buzzApply();
  Serial.println("TEST:BUZZER:PASS:beeped 150 ms (listen)");
  if (gs == CLOSED && laneClear()) {
    // Wiggle 30° from CLOSED towards OPEN and back (works for either swing direction).
    const int dir = SERVO_OPEN_DEG > SERVO_CLOSED_DEG ? 1 : -1;
    for (int k = 0; k <= 30; k += 2) { servoPulse(SERVO_CLOSED_DEG + dir * k); delay(10); }
    delay(150);
    for (int k = 30; k >= 0; k -= 2) { servoPulse(SERVO_CLOSED_DEG + dir * k); delay(10); }
    delay(200); servoRelease(); servoPos = SERVO_CLOSED_DEG;
    Serial.println("TEST:SERVO:PASS:moved 30 deg towards open and back (watch)");
  } else {
    Serial.printf("TEST:SERVO:FAIL:skipped, gate=%s lane=%s\n", GATE_NAMES[gs], laneClear() ? "clear" : "blocked");
  }
  for (int i = 0; i < 2; i++)
    Serial.printf("TEST:IR_%s:PASS:%s\n", irs[i].name, irActive(i) ? "object present" : "clear");
  delay(US_QUIET_AFTER_SERVO_MS);
  for (int i = 0; i < 2; i++) {
    float cm = readCm(slots[i].trig, slots[i].echo);
    if (cm < 0) Serial.printf("TEST:US_SLOT%d:FAIL:no echo within %lu us\n", i + 1, ECHO_TIMEOUT_US);
    else Serial.printf("TEST:US_SLOT%d:PASS:%.1f cm\n", i + 1, cm);
    delay(60);
  }
}

// ---------------- commands ----------------
String line;
void handleCommand(String cmd) {
  unsigned long now = nowMs;
  lastHostMs = now;                       // any command proves the host is alive
  if (!cmd.startsWith("CMD:")) return;    // ignore stray text
  cmd = cmd.substring(4);
  Serial.printf("ACK:%s\n", cmd.c_str());
  if (cmd == "PING") { if (hostOffline) { hostOffline = false; } return; }
  if (cmd == "GATE:OPEN") gateOpenCmd(now);
  else if (cmd == "GATE:CLOSE") gateCloseCmd(now);
  else if (cmd == "BUZZ:ON") buzzOn();
  else if (cmd == "BUZZ:OFF") buzzOff();
  else if (cmd.startsWith("BUZZ:BEEP:")) {
    long ms = cmd.substring(10).toInt();
    if (ms > 0 && ms <= 9999) beep(ms); else Serial.println("EVT:ERR:BAD_BEEP_MS");
  }
  else if (cmd == "TEST:ALL") selfTest();
  else if (cmd == "STATUS") {  // debug helper for a serial terminal (not used by the bridge)
    Serial.printf("INFO:gate=%s host=%s IR=%d/%d slots=%d/%d servo=%d%s\n", GATE_NAMES[gs],
                  hostOffline ? "OFFLINE" : "online", irs[0].stable, irs[1].stable,
                  slots[0].state, slots[1].state, servoPos, servoMoving ? " moving" : "");
    Serial.printf("INFO:loops=%lu maxLoopUs=%lu uptimeMs=%lu\n", loopCount, loopMaxUs, nowMs); loopMaxUs = 0;
  }
  else Serial.println("EVT:ERR:UNKNOWN_CMD");
}

void serialLoop() {
  while (Serial.available()) {
    char c = Serial.read();
    if (c == '\n' || c == '\r') {
      line.trim();
      if (line.length()) handleCommand(line);
      line = "";
    } else if (line.length() < 64) {
      line += c;
    }
  }
}

// ---------------- setup / loop ----------------
unsigned long lastHeartbeat = 0;

void setup() {
  digitalWrite(PIN_BUZZER, HIGH);   // silent before the pin becomes an output (no boot chirp)
  pinMode(PIN_BUZZER, OUTPUT);
  pinMode(PIN_S1_TRIG, OUTPUT); digitalWrite(PIN_S1_TRIG, LOW);
  pinMode(PIN_S2_TRIG, OUTPUT); digitalWrite(PIN_S2_TRIG, LOW);
  pinMode(PIN_S1_ECHO, INPUT);
  pinMode(PIN_S2_ECHO, INPUT);
  pinMode(PIN_IR_OUTER, INPUT_PULLUP);
  pinMode(PIN_IR_INNER, INPUT_PULLUP);

  Serial.begin(115200);
  delay(200);
  Serial.println();
  Serial.printf("EVT:BOOT:%s\n", FW_VERSION);

  // Home the gate to closed (the servo position is unknown after power-up).
  ledcAttach(PIN_SERVO, 50, PWM_BITS);
  servoPulse(SERVO_CLOSED_DEG);
  delay(500);
  servoRelease();
  servoPos = servoTarget = SERVO_CLOSED_DEG;
  Serial.println("EVT:GATE:CLOSED");

  unsigned long now = nowMs = millis();
  lastHostMs = now;           // 15 s of grace for the bridge to start pinging
  usQuietUntil = now + US_QUIET_AFTER_SERVO_MS;
  gateSet(CLOSED, now);
}

void loop() {
  unsigned long now = nowMs = millis();
  { unsigned long u = micros(); if (loopPrevUs && u - loopPrevUs > loopMaxUs) loopMaxUs = u - loopPrevUs; loopPrevUs = u; loopCount++; }
  serialLoop();
  irLoop(now);
  servoLoop(now);
  usLoop(now);
  gateLoop(now);
  buzzApply();

  if (!hostOffline && now - lastHostMs > HOST_TIMEOUT_MS) {
    hostOffline = true;
    Serial.println("EVT:ERR:HOST_TIMEOUT");
  }
  if (now - lastHeartbeat >= HEARTBEAT_MS) {
    lastHeartbeat = now;
    Serial.printf("EVT:HB:%lu\n", now);
  }
}
