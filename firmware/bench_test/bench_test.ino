// Bench test sketch (context.md Section 9).
// Current test: B0 - boot only. Nothing is wired; no GPIO is touched.
// Expected serial output at 115200 baud:
//   EVT:BOOT:bench-0.1
//   EVT:HB:<uptimeMs>   (every 2 s)
// Later bench tests (B1..B7) are added to this sketch one at a time.

const char *FW_VERSION = "bench-0.1";
const unsigned long HEARTBEAT_MS = 2000;

unsigned long lastHeartbeat = 0;

void setup() {
  Serial.begin(115200);
  delay(300);  // let the USB-serial link settle (only at boot)
  Serial.println();
  Serial.print("EVT:BOOT:");
  Serial.println(FW_VERSION);
  Serial.print("INFO:chip=");
  Serial.print(ESP.getChipModel());
  Serial.print(" rev=");
  Serial.print(ESP.getChipRevision());
  Serial.print(" cores=");
  Serial.print(ESP.getChipCores());
  Serial.print(" flashMB=");
  Serial.println(ESP.getFlashChipSize() / (1024 * 1024));
}

void loop() {
  unsigned long now = millis();
  if (now - lastHeartbeat >= HEARTBEAT_MS) {
    lastHeartbeat = now;
    Serial.print("EVT:HB:");
    Serial.println(now);
  }
}
