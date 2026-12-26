// Types used by main.ino (kept in a header so Arduino's auto-prototypes compile).
#pragma once

// One IR sensor, debounced. stable/raw: -1 unknown, 0 clear, 1 object present.
struct Ir { int pin; const char *name; int stable; int raw; unsigned long changedAt; };

// One ultrasonic slot sensor.
struct Slot {
  int n, trig, echo;
  float hist[3]; int histCount;
  int state;            // -1 unknown, 0 FREE, 1 OCCUPIED
  int pending, agree;   // candidate state and how many readings agreed in a row
  int timeouts; bool errSent;
};

// Gate state machine (context.md Section 7).
enum GateState { CLOSED, OPENING, OPEN_WAIT_CAR, CAR_TRANSIT, CLEARING, CLOSING, HOLD_OPEN };
