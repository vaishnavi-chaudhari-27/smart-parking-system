// Bench test sketch (context.md Section 9, compressed "full build" plan).
// The whole circuit is wired once; each part is tested on its own command.
//
// Type a command in the serial monitor (115200 baud) and press Enter:
//   IRDIAG is each IR OUT wire connected? (pull-up vs pull-down test)
//   PINS   echo-path check: voltage at both divider midpoints (D34, D35)
//   B1     rail check: GPIO34 through the 1k/2.2k divider (B1 wiring only)
//   BUZZ   buzzer: 200 ms beep every 2 s (active-LOW, idle HIGH = silent)
//   SERVO  servo on GPIO13: slow sweep 0 -> 90 -> 0, repeated
//   IR     IR sensors: prints OUTER / INNER whenever one changes (1 = something in front)
//   US     ultrasonic: distance of S1 and S2 in cm, -1 = no echo
//   ALL    everything at once (B6): servo sweeps, buzzer beeps, IR and US print
//   STOP   stop everything, buzzer silent, servo detached
//
// Always printed: EVT:BOOT:<version> at start, EVT:HB:<uptimeMs> every 2 s.
// A new EVT:BOOT while the servo moves = brownout reset (report it).

#include <ESP32Servo.h>

const char *FW_VERSION = "bench-1.4";
const unsigned long HEARTBEAT_MS = 2000;

// Pin map (context.md Section 4.2). Do not change without asking.
const int PIN_S1_TRIG = 32;
const int PIN_S1_ECHO = 34;  // via 1k / 2.2k divider, input-only
const int PIN_S2_TRIG = 33;
const int PIN_S2_ECHO = 35;  // via 1k / 2.2k divider, input-only
const int PIN_IR_OUTER = 19;  // right header (pin map v2, 26 Dec 2026)
const int PIN_IR_INNER = 18;
const int PIN_BUZZER = 22;   // active-LOW: HIGH = off
const int PIN_SERVO = 23;

const int ADC_PIN_B1 = 34;
const float DIVIDER_RATIO = 3.2f / 2.2f;

const int SERVO_CLOSED = 0, SERVO_OPEN = 90;
const unsigned long SERVO_STEP_MS = 5;     // 1 degree per 5 ms = about 450 ms per move
const unsigned long SERVO_HOLD_MS = 1000;  // pause at each end
const unsigned long ECHO_TIMEOUT_US = 25000;  // about 4 m; no echo -> -1

Servo gate;

bool tPins = false, tB1 = false, tBuzz = false, tServo = false, tIr = false, tUs = false;

unsigned long lastHeartbeat = 0;
String inputLine;

// ---------- B1 ----------
unsigned long lastB1 = 0;
const char *classify(int raw) {
  if (raw <= 100) return "GND (or probe not touching)";
  if (raw >= 3900) return "5V";
  if (raw >= 2400 && raw <= 3300) return "3.3V";
  return "UNCLEAR (check the probe contact)";
}
void runB1(unsigned long now) {
  if (now - lastB1 < 500) return;
  lastB1 = now;
  int r[5];
  for (int i = 0; i < 5; i++) r[i] = analogRead(ADC_PIN_B1);
  for (int i = 0; i < 5; i++)
    for (int j = i + 1; j < 5; j++)
      if (r[j] < r[i]) { int t = r[i]; r[i] = r[j]; r[j] = t; }
  float pinV = analogReadMilliVolts(ADC_PIN_B1) / 1000.0f;
  Serial.printf("B1:ADC=%d probe~%.2fV => %s\n", r[2], pinV * DIVIDER_RATIO, classify(r[2]));
}

// ---------- PINS: echo-path diagnostic (both divider midpoints) ----------
unsigned long lastPins = 0;
void runPins(unsigned long now) {
  if (now - lastPins < 500) return;
  lastPins = now;
  float v34 = analogReadMilliVolts(34) / 1000.0f, v35 = analogReadMilliVolts(35) / 1000.0f;
  Serial.printf("PINS:D34=%.2fV(in~%.1fV) D35=%.2fV(in~%.1fV)\n", v34, v34 * DIVIDER_RATIO, v35, v35 * DIVIDER_RATIO);
}

// ---------- IRDIAG: is each IR OUT wire actually connected? ----------
// A connected HW-201 drives its OUT pin, so pull-up and pull-down give the same reading.
// An unconnected pin just follows the internal pull: HIGH with pull-up, LOW with pull-down.
void irDiag() {
  int pins[2] = {PIN_IR_OUTER, PIN_IR_INNER};
  const char *names[2] = {"OUTER", "INNER"};
  for (int k = 0; k < 2; k++) {
    pinMode(pins[k], INPUT_PULLUP); delay(5); int up = digitalRead(pins[k]);
    pinMode(pins[k], INPUT_PULLDOWN); delay(5); int down = digitalRead(pins[k]);
    pinMode(pins[k], INPUT);
    const char *v = (up && !down) ? "NOT CONNECTED (pin floats)" : (up ? "connected, clear (HIGH)" : "connected, BLOCKED (LOW)");
    Serial.printf("IRDIAG:%s GPIO%d pullup=%d pulldown=%d => %s\n", names[k], pins[k], up, down, v);
  }
}

// ---------- Buzzer ----------
unsigned long buzzCycleStart = 0;
void buzzerOff() { digitalWrite(PIN_BUZZER, HIGH); }
void runBuzz(unsigned long now) {
  unsigned long t = (now - buzzCycleStart) % 2000;
  digitalWrite(PIN_BUZZER, t < 200 ? LOW : HIGH);
}

// ---------- Servo ----------
int servoPos = SERVO_CLOSED, servoTarget = SERVO_OPEN;
unsigned long servoLastStep = 0, servoHoldUntil = 0;
void servoStart() {
  if (!gate.attached()) gate.attach(PIN_SERVO, 500, 2400);
  gate.write(servoPos);
  servoTarget = SERVO_OPEN;
  servoHoldUntil = millis() + 300;
  Serial.println("SERVO:START:sweeping 0 -> 90 -> 0");
}
void servoStop() {
  if (gate.attached()) gate.detach();
}
void runServo(unsigned long now) {
  if (now < servoHoldUntil || now - servoLastStep < SERVO_STEP_MS) return;
  servoLastStep = now;
  if (servoPos == servoTarget) {
    Serial.printf("SERVO:AT:%d\n", servoPos);
    servoTarget = (servoTarget == SERVO_OPEN) ? SERVO_CLOSED : SERVO_OPEN;
    servoHoldUntil = now + SERVO_HOLD_MS;
    return;
  }
  servoPos += (servoTarget > servoPos) ? 1 : -1;
  gate.write(servoPos);
}

// ---------- IR (HW-201: OUT goes LOW when something is in front) ----------
int irOuter = -1, irInner = -1;
void runIr(unsigned long now, bool force) {
  int o = digitalRead(PIN_IR_OUTER) == LOW ? 1 : 0;
  int i = digitalRead(PIN_IR_INNER) == LOW ? 1 : 0;
  if (force || o != irOuter || i != irInner) {
    irOuter = o; irInner = i;
    Serial.printf("IR:OUTER=%d INNER=%d\n", o, i);
  }
}

// ---------- Ultrasonic ----------
unsigned long lastUs = 0;
float readCm(int trig, int echo) {
  digitalWrite(trig, LOW);
  delayMicroseconds(3);
  digitalWrite(trig, HIGH);
  delayMicroseconds(10);
  digitalWrite(trig, LOW);
  unsigned long us = pulseIn(echo, HIGH, ECHO_TIMEOUT_US);
  if (us == 0) return -1;
  return us / 58.0f;
}
void runUs(unsigned long now) {
  if (now - lastUs < 300) return;
  lastUs = now;
  float d1 = readCm(PIN_S1_TRIG, PIN_S1_ECHO);
  delay(30);  // let S1's sound die out before S2 fires (bench only)
  float d2 = readCm(PIN_S2_TRIG, PIN_S2_ECHO);
  Serial.printf("US:S1=%.1f S2=%.1f\n", d1, d2);
}

// ---------- Commands ----------
void stopAll() {
  tPins = tB1 = tBuzz = tServo = tIr = tUs = false;
  buzzerOff();
  servoStop();
}
void startTest(const String &name) {
  if (!name.length()) return;
  Serial.print("ACK:");
  Serial.println(name);
  if (name == "STOP") { stopAll(); Serial.println("TEST:STOP"); return; }
  if (name == "IRDIAG") { stopAll(); irDiag(); return; }
  if (name == "PINS") { stopAll(); tPins = true; return; }
  if (name == "B1") { stopAll(); tB1 = true; return; }
  if (name == "BUZZ") { stopAll(); tBuzz = true; buzzCycleStart = millis(); return; }
  if (name == "SERVO") { stopAll(); tServo = true; servoStart(); return; }
  if (name == "IR") { stopAll(); tIr = true; runIr(millis(), true); return; }
  if (name == "US") { stopAll(); pinMode(PIN_S1_ECHO, INPUT); pinMode(PIN_S2_ECHO, INPUT); tUs = true; return; }
  if (name == "ALL") {
    stopAll();
    tBuzz = tServo = tIr = tUs = true;
    buzzCycleStart = millis();
    servoStart();
    runIr(millis(), true);
    return;
  }
  Serial.print("INFO:unknown command '");
  Serial.print(name);
  Serial.println("'. Available: PINS B1 BUZZ SERVO IR US ALL STOP");
}

void setup() {
  // Buzzer silent before anything else (active-LOW).
  digitalWrite(PIN_BUZZER, HIGH);
  pinMode(PIN_BUZZER, OUTPUT);
  pinMode(PIN_S1_TRIG, OUTPUT);
  pinMode(PIN_S2_TRIG, OUTPUT);
  digitalWrite(PIN_S1_TRIG, LOW);
  digitalWrite(PIN_S2_TRIG, LOW);
  pinMode(PIN_S1_ECHO, INPUT);
  pinMode(PIN_S2_ECHO, INPUT);
  pinMode(PIN_IR_OUTER, INPUT);
  pinMode(PIN_IR_INNER, INPUT);
  analogSetPinAttenuation(34, ADC_11db);
  analogSetPinAttenuation(35, ADC_11db);
  // Servo is NOT attached at boot, so it never moves until SERVO or ALL is typed.

  Serial.begin(115200);
  delay(300);
  Serial.println();
  Serial.print("EVT:BOOT:");
  Serial.println(FW_VERSION);
  Serial.println("INFO:commands B1 BUZZ SERVO IR US ALL STOP");
}

void loop() {
  unsigned long now = millis();

  while (Serial.available()) {
    char c = Serial.read();
    if (c == '\n' || c == '\r') {
      inputLine.trim();
      inputLine.toUpperCase();
      startTest(inputLine);
      inputLine = "";
    } else if (inputLine.length() < 40) {
      inputLine += c;
    }
  }

  if (tPins) runPins(now);
  if (tB1) runB1(now);
  if (tBuzz) runBuzz(now);
  if (tServo) runServo(now);
  if (tIr) runIr(now, false);
  if (tUs) runUs(now);

  if (now - lastHeartbeat >= HEARTBEAT_MS) {
    lastHeartbeat = now;
    Serial.print("EVT:HB:");
    Serial.println(now);
  }
}
