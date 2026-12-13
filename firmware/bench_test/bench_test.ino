// Bench test sketch (context.md Section 9). One sketch, one test at a time.
//
// Type a test name in the serial monitor (115200 baud) and press Enter:
//   B1    rail check: reads GPIO34 through the 1k/2.2k divider every 500 ms
//   STOP  stop the running test
// Later tests (B2..B7) are added here one at a time.
//
// Always printed: EVT:BOOT:<version> at start, EVT:HB:<uptimeMs> every 2 s.
// GPIO used so far: 34 (input only, ADC) and 25 (buzzer, held HIGH = silent).

const char *FW_VERSION = "bench-0.2";
const unsigned long HEARTBEAT_MS = 2000;

const int PIN_BUZZER = 25;  // active-LOW buzzer: HIGH = off
const int PIN_ADC = 34;     // B1 probe divider midpoint (later: S1 echo)

// Divider: probe -> 1k -> GPIO34 -> 2.2k -> GND, so GPIO34 sees 2.2 / 3.2 of the probed voltage.
const float DIVIDER_RATIO = 3.2f / 2.2f;

enum Test { TEST_NONE, TEST_B1 };  // (plain "B1" is already an Arduino binary constant)
Test running = TEST_NONE;

unsigned long lastHeartbeat = 0;
unsigned long lastSample = 0;
String inputLine;

const char *classify(int raw) {
  if (raw <= 100) return "GND (or probe not touching)";
  if (raw >= 3900) return "5V";
  if (raw >= 2400 && raw <= 3300) return "3.3V";
  return "UNCLEAR (check the probe contact)";
}

void startTest(const String &name) {
  if (name == "B1") {
    running = TEST_B1;
    Serial.println("TEST:B1:START:touch the probe wire to one pin at a time");
  } else if (name == "STOP") {
    running = TEST_NONE;
    Serial.println("TEST:STOP");
  } else if (name.length()) {
    Serial.print("INFO:unknown command '");
    Serial.print(name);
    Serial.println("'. Available: B1, STOP");
  }
}

void runB1(unsigned long now) {
  if (now - lastSample < 500) return;
  lastSample = now;
  // Median of 5 readings to ignore a bad contact moment.
  int r[5];
  for (int i = 0; i < 5; i++) r[i] = analogRead(PIN_ADC);
  for (int i = 0; i < 5; i++)
    for (int j = i + 1; j < 5; j++)
      if (r[j] < r[i]) { int t = r[i]; r[i] = r[j]; r[j] = t; }
  int raw = r[2];
  float pinV = analogReadMilliVolts(PIN_ADC) / 1000.0f;
  Serial.print("B1:ADC=");
  Serial.print(raw);
  Serial.print(" probe~");
  Serial.print(pinV * DIVIDER_RATIO, 2);
  Serial.print("V => ");
  Serial.println(classify(raw));
}

void setup() {
  // Buzzer off before anything else (active-LOW), to avoid a chirp once it is wired.
  digitalWrite(PIN_BUZZER, HIGH);
  pinMode(PIN_BUZZER, OUTPUT);
  pinMode(PIN_ADC, INPUT);
  analogSetPinAttenuation(PIN_ADC, ADC_11db);  // 0 - about 3.1 V range

  Serial.begin(115200);
  delay(300);  // let the USB-serial link settle (only at boot)
  Serial.println();
  Serial.print("EVT:BOOT:");
  Serial.println(FW_VERSION);
  Serial.println("INFO:type B1 then Enter to start the rail check, STOP to stop");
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

  if (running == TEST_B1) runB1(now);

  if (now - lastHeartbeat >= HEARTBEAT_MS) {
    lastHeartbeat = now;
    Serial.print("EVT:HB:");
    Serial.println(now);
  }
}
