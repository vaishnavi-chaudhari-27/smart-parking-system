// Generates docs/wiring/full_circuit.svg  (usage: node gen_full.cjs <out.svg>)
// Final circuit per context.md Section 4, adapted to the measured shield (S outer, G inner;
// power block R3/R4 = 3.3 V) and the spaced divider rows 5 / 10 / 15 used in B1.
const fs = require('fs');
const out = process.argv[2];
const W = 1900, H = 1640;
const s = [];
const esc = x => String(x).replace(/&/g, '&amp;').replace(/</g, '&lt;');
const t = (x, y, txt, o = '') => s.push(`<text x='${x}' y='${y}' ${o}>${esc(txt)}</text>`);
const line = (d, c = '#222', w = 2.5, extra = '') => s.push(`<path d='${d}' fill='none' stroke='${c}' stroke-width='${w}' stroke-linecap='round' stroke-linejoin='round' ${extra}/>`);
const rect = (x, y, w, h, fill, stroke = 'none', rx = 0, extra = '') => s.push(`<rect x='${x}' y='${y}' width='${w}' height='${h}' rx='${rx}' fill='${fill}' stroke='${stroke}' ${extra}/>`);
const dot = (x, y, r, c, extra = '') => s.push(`<circle cx='${x}' cy='${y}' r='${r}' fill='${c}' ${extra}/>`);

// colours
const C = {
  v5: '#d32f2f', v33: '#ef6c00', gnd: '#222', sig: '#1565c0',
  s1echo: '#6d4c41', d34s: '#c62828', d34g: '#f08c00', // already wired (brown, red, orange)
  s2echo: '#7b1fa2', d35s: '#0277bd', d35g: '#546e7a',
  rail5: '#e53935', rail33: '#fb8c00', railG: '#1e88e5',
};

s.push(`<svg xmlns='http://www.w3.org/2000/svg' width='${W}' height='${H}' viewBox='0 0 ${W} ${H}' font-family='Segoe UI, Arial, sans-serif'>`);
rect(0, 0, W, H, '#fff');
t(30, 42, 'Smart Parking — FULL final circuit, pin map v2 (ESP32 + shield, 2× HC-SR04, 2× IR, buzzer, SG90 servo)', "font-size='26' font-weight='700' fill='#111'");
t(30, 68, 'Wire everything with USB UNPLUGGED. Pin map v2 = context.md Section 4.2 (26 Dec 2026). On BOTH headers S is on the outer edge and G next to the ESP32.', "font-size='15' fill='#b00020' font-weight='600'");

const panel = (x, y, w, h, title) => {
  rect(x, y, w, h, '#f7f8fa', '#c9ced6', 10);
  t(x + 16, y + 26, title, "font-size='18' font-weight='700' fill='#1d2a44'");
};

// =====================================================================
// Panel 1: schematic
// =====================================================================
panel(30, 85, 900, 690, '1 · Circuit diagram (schematic)');
const zigH = (x0, x1, y) => { const n = 6, st = (x1 - x0) / n; let p = `M${x0},${y}`; for (let i = 0; i < n; i++) p += ` L${x0 + st * (i + 0.5)},${y + (i % 2 ? 7 : -7)}`; return p + ` L${x1},${y}`; };
const zigV = (x, y0, y1) => { const n = 6, st = (y1 - y0) / n; let p = `M${x},${y0}`; for (let i = 0; i < n; i++) p += ` L${x + (i % 2 ? -7 : 7)},${y0 + st * (i + 0.5)}`; return p + ` L${x},${y1}`; };
const gndSym = (x, y) => line(`M${x},${y} L${x},${y + 8} M${x - 10},${y + 8} L${x + 10},${y + 8} M${x - 6},${y + 13} L${x + 6},${y + 13} M${x - 2},${y + 18} L${x + 2},${y + 18}`, C.gnd, 2);
const flag = (x, y, label, c, anchorEnd) => { // power flag: small bar + text
  line(`M${x},${y - 7} L${x},${y + 7}`, c, 3);
  t(anchorEnd ? x - 6 : x + 6, y + 5, label, `font-size='13' font-weight='700' fill='${c}' ${anchorEnd ? "text-anchor='end'" : ''}`);
};

// ESP32 box
rect(390, 130, 170, 565, '#263238', '#000', 8);
t(475, 156, 'ESP32', "font-size='18' font-weight='700' fill='#fff' text-anchor='middle'");
t(475, 174, 'DevKit on shield', "font-size='12' fill='#cfd8dc' text-anchor='middle'");
const espL = (y, g, f) => { dot(390, y, 4, '#ffd54f'); t(398, y + 4, `GPIO${g}`, "font-size='12' font-weight='700' fill='#fff'"); t(398, y + 18, f, "font-size='10.5' fill='#b0bec5'"); };
const espR = (y, g, f) => { dot(560, y, 4, '#ffd54f'); t(552, y + 4, `GPIO${g}`, "font-size='12' font-weight='700' fill='#fff' text-anchor='end'"); t(552, y + 18, f, "font-size='10.5' fill='#b0bec5' text-anchor='end'"); };

// module box helper: pins on one side
const modBox = (x, y, w, h, title, sub, pins, side) => {
  rect(x, y, w, h, '#fff', '#90a4ae', 6);
  t(x + w / 2, y + 20, title, "font-size='14' font-weight='700' text-anchor='middle'");
  if (sub) t(x + w / 2, y + 36, sub, "font-size='11' fill='#555' text-anchor='middle'");
  pins.forEach(([name, py]) => {
    const px = side === 'R' ? x + w : x;
    dot(px, py, 4, '#455a64');
    t(side === 'R' ? px - 8 : px + 8, py + 4, name, `font-size='12' fill='#333' ${side === 'R' ? "text-anchor='end'" : ''}`);
  });
};

// Ultrasonic S1 / S2 (left)
const usBlock = (y0, n, trigG, echoG, row) => {
  const vcc = y0 + 55, trig = y0 + 85, echo = y0 + 115, gnd = y0 + 145;
  modBox(55, y0, 130, 175, `HC-SR04  S${n}`, `slot ${n}`, [['Vcc', vcc], ['Trig', trig], ['Echo', echo], ['Gnd', gnd]], 'R');
  // Vcc -> +5V
  line(`M185,${vcc} L215,${vcc}`, C.v5); flag(215, vcc, `+5V (${row} V)`, C.v5);
  // Trig -> GPIO
  line(`M185,${trig} L390,${trig}`, C.sig); t(300, trig - 5, `${row} S`, "font-size='11' fill='#1565c0' text-anchor='middle'");
  espL(trig, trigG, `S${n} TRIG`);
  // Echo -> 1k -> node -> GPIO ; node -> 2.2k -> GND
  line(`M185,${echo} L222,${echo}`, C.gnd, 2.5);
  line(zigH(222, 272, echo), C.gnd, 2.5);
  t(247, echo - 11, '1 kΩ', "font-size='12' font-weight='700' text-anchor='middle'");
  line(`M272,${echo} L390,${echo}`, C.sig);
  dot(300, echo, 4.5, '#222');
  t(345, echo - 5, `${row === 'D32' ? 'D34' : 'D35'} S`, "font-size='11' fill='#1565c0' text-anchor='middle'");
  line(zigV(300, echo + 6, echo + 48), C.gnd, 2.5);
  t(312, echo + 32, '2.2 kΩ', "font-size='12' font-weight='700'");
  gndSym(300, echo + 48);
  espL(echo, echoG, `S${n} ECHO (≈3.4 V max)`);
  // Gnd
  line(`M185,${gnd} L205,${gnd}`, C.gnd); gndSym(205, gnd);
};
usBlock(150, 1, 32, 34, 'D32');
usBlock(400, 2, 33, 35, 'D33');
t(60, 352, 'Echo is 5 V: it MUST go through 1k + 2.2k (≈3.4 V at the pin).', "font-size='11.5' fill='#b00020' font-weight='600'");

// Right side modules
const rmod = (y0, title, sub, pins, sigIdx, g, f, rails) => {
  modBox(735, y0, 165, 30 + pins.length * 30 + 10, title, sub, pins.map((p, i) => [p, y0 + 55 + i * 30]), 'L');
  pins.forEach((p, i) => {
    const py = y0 + 55 + i * 30;
    if (i === sigIdx) { line(`M560,${py} L735,${py}`, C.sig); espR(py, g, f); }
    else if (rails[i] === 'G') { line(`M735,${py} L712,${py}`, C.gnd); gndSym(712, py); }
    else if (rails[i] === '33') { line(`M735,${py} L700,${py}`, C.v33); flag(700, py, '+3.3V', C.v33, true); }
    else if (rails[i] === '5') { line(`M735,${py} L700,${py}`, C.v5); flag(700, py, '+5V', C.v5, true); }
  });
};
rmod(130, 'Buzzer MH-FMD', 'active-LOW (低电平触发)', ['VCC', 'I/O', 'GND'], 1, 22, 'BUZZER', ['33', null, 'G']);
rmod(280, 'IR OUTER  HW-201', '4 cm before barrier', ['OUT', 'GND', 'VCC'], 0, 19, 'IR_OUTER', [null, 'G', '33']);
rmod(430, 'IR INNER  HW-201', '4 cm after barrier', ['OUT', 'GND', 'VCC'], 0, 18, 'IR_INNER', [null, 'G', '33']);
rmod(580, 'Servo SG90', 'gate: 0° closed, 90° open', ['orange (sig)', 'red (+5V)', 'brown (GND)'], 0, 23, 'SERVO', [null, '5', 'G']);
t(575, 167, 'D22 S', "font-size='11' fill='#1565c0'");
t(575, 318, 'D19 S', "font-size='11' fill='#1565c0'");
t(575, 468, 'D18 S', "font-size='11' fill='#1565c0'");
t(575, 618, 'D23 S', "font-size='11' fill='#1565c0'");

// capacitor + power summary
const cy = 718;
flag(70, cy, '', C.v5);
t(60, cy - 14, '+5V rail', "font-size='12' font-weight='700' fill='#d32f2f'");
line(`M70,${cy} L110,${cy}`, C.v5);
line(`M110,${cy - 12} L110,${cy + 12}`, '#222', 3);
line(`M122,${cy - 12} Q116,${cy} 122,${cy + 12}`, '#222', 3);
line(`M122,${cy} L160,${cy}`, C.gnd); gndSym(160, cy);
t(104, cy - 18, '+', "font-size='14' font-weight='700'");
t(178, cy - 2, 'C1 470 µF across 5V / GND rails', "font-size='12' font-weight='700'");
t(178, cy + 14, '(curved plate / stripe = negative → GND)', "font-size='11.5' fill='#555'");
t(60, 752, 'Power: USB → ESP32 Type-C → shield. V pins = 5 V (JUMP on V+5V). 3.3 V from power block R3. All GNDs common.', "font-size='12' fill='#333'");
t(60, 769, 'Values measured in B1: power block R1/R2 = 5 V, R3/R4 = 3.3 V, L1–L4 = GND.', "font-size='12' fill='#333'");

// =====================================================================
// Panel 2: shield header map
// =====================================================================
panel(950, 85, 920, 690, '2 · Shield headers (pin map v2) — what goes on every pin, top → bottom');
const EMPTY = ['—', '#9e9e9e', '#fafafa'];
const V5X = ['EMPTY (5 V!)', '#b00020', '#fff8e1'];
const hdrTable = (tx, title, heads, cw, rows) => {
  const hy = 150, rh = 37, W = cw.reduce((a, b) => a + b);
  const cols = cw.map((_, i) => tx + cw.slice(0, i).reduce((a, b) => a + b, 0));
  t(tx, hy - 12, title, "font-size='14' font-weight='700' fill='#1d2a44'");
  rect(tx, hy, W, rh, '#1f3b6e', 'none', 6);
  heads.forEach((h, i) => t(cols[i] + 8, hy + 24, h, "font-size='12.5' font-weight='700' fill='#fff'"));
  rows.forEach((r, i) => {
    const y = hy + rh * (i + 1);
    const used = r.slice(1).some(c => c !== EMPTY);
    rect(tx, y, W, rh, used ? '#ffffff' : '#f3f3f3', '#d5d9df');
    for (let c = 0; c < 4; c++) {
      const cell = r[c];
      if (typeof cell === 'string') { t(cols[c] + 8, y + 24, cell, `font-size='14' font-weight='${used ? 700 : 400}' fill='${used ? '#111' : '#999'}'`); continue; }
      if (cell === EMPTY) { t(cols[c] + 10, y + 24, '—', "font-size='14' fill='#bbb'"); continue; }
      const [label, col, bg] = cell;
      rect(cols[c] + 4, y + 5, cw[c] - 8, rh - 10, bg, col, 5, "stroke-width='1.5'");
      t(cols[c] + 10, y + 23, label, `font-size='11.5' font-weight='600' fill='${col === C.gnd ? '#222' : col}'`);
    }
  });
};
// LEFT header: S outer (left), G next to ESP32 (right). Columns: Row | S | V | G
hdrTable(965, 'LEFT header (ultrasonic only)', ['Row', 'S (outer)', 'V (5 V)', 'G (by ESP32)'], [52, 150, 100, 138], [
  ['EN', EMPTY, EMPTY, EMPTY],
  ['VP', EMPTY, ['→ bb +5V rail', C.rail5, '#ffebee'], ['→ bb GND rail', C.railG, '#e3f2fd']],
  ['VN', EMPTY, EMPTY, EMPTY],
  ['D34', ['← bb row 10 (S1)', C.d34s, '#ffebee'], EMPTY, ['← bb row 15 (S1)', C.d34g, '#fff3e0']],
  ['D35', ['← bb j10 (S2)', C.d35s, '#e1f5fe'], EMPTY, ['← bb j15 (S2)', C.d35g, '#eceff1']],
  ['D32', ['S1 Trig', C.sig, '#e3f2fd'], ['S1 Vcc', C.v5, '#ffebee'], ['S1 Gnd', C.gnd, '#eeeeee']],
  ['D33', ['S2 Trig', C.sig, '#e3f2fd'], ['S2 Vcc', C.v5, '#ffebee'], ['S2 Gnd', C.gnd, '#eeeeee']],
  ['D25', EMPTY, EMPTY, EMPTY],
  ['D26', EMPTY, EMPTY, EMPTY],
  ['D27', EMPTY, EMPTY, EMPTY],
  ['D14', EMPTY, EMPTY, EMPTY],
  ['D12', EMPTY, EMPTY, EMPTY],
  ['D13', EMPTY, EMPTY, EMPTY],
]);
// RIGHT header: mirrored — G next to ESP32 (left), S outer (right). Columns: G | V | S | Row
const R = (row, g, v, s) => [g, v, s, row];
hdrTable(1420, 'RIGHT header (IR, buzzer, servo) — printed G V S', ['G (by ESP32)', 'V (5 V)', 'S (outer)', 'Row'], [120, 112, 140, 60], [
  R('D23', ['Servo BROWN', '#5d4037', '#efebe9'], ['Servo RED', C.v5, '#ffebee'], ['Servo ORANGE', '#e65100', '#fff3e0']),
  R('D22', ['Buzzer GND', C.gnd, '#eeeeee'], V5X, ['Buzzer I/O', C.sig, '#e3f2fd']),
  R('TX0', EMPTY, EMPTY, EMPTY),
  R('RX0', EMPTY, EMPTY, EMPTY),
  R('D21', EMPTY, EMPTY, EMPTY),
  R('D19', ['IR OUTER GND', C.gnd, '#eeeeee'], V5X, ['IR OUTER OUT', C.sig, '#e3f2fd']),
  R('D18', ['IR INNER GND', C.gnd, '#eeeeee'], V5X, ['IR INNER OUT', C.sig, '#e3f2fd']),
  R('D5', EMPTY, EMPTY, EMPTY),
  R('TX2', EMPTY, EMPTY, EMPTY),
  R('RX2', EMPTY, EMPTY, EMPTY),
  R('D4', EMPTY, EMPTY, EMPTY),
  R('D2', EMPTY, EMPTY, EMPTY),
  R('D15', EMPTY, EMPTY, EMPTY),
]);
// fix: string cells in the right table are in column 3 — hdrTable handles any column
const py0 = 150 + 37 * 14 + 14;
rect(965, py0, 885, 96, '#fff8e1', '#f0c36d', 8);
t(979, py0 + 22, 'Power block (bottom-left, USB-C at bottom): R3 (3rd pin from top, right column, 3.3 V) → breadboard +3.3V rail.', "font-size='12.5' font-weight='700'");
t(979, py0 + 42, 'IR + buzzer VCC go to that +3.3V rail — so the V pins of D22 / D19 / D18 stay EMPTY (they are 5 V).', "font-size='12.5' fill='#b00020' font-weight='600'");
t(979, py0 + 62, 'TX0 / RX0 = USB serial, D5 / D2 / D15 = boot pins: never use.  JUMP cap stays on V + 5V.', "font-size='12.5'");
t(979, py0 + 82, 'Left header D25 / D26 / D27 / D13 are now EMPTY (they were used in map v1).', "font-size='12.5' fill='#2e7d32' font-weight='600'");

// =====================================================================
// Panel 3: breadboard
// =====================================================================
panel(30, 795, 1150, 600, '3 · Breadboard (top view) — dividers + power rails');
const bx = n => 120 + (n - 1) * 46;      // columns 1..20
const top0 = 900;
const Y = { r5o: top0, rGi: top0 + 22, a: top0 + 55, b: top0 + 80, c: top0 + 105, d: top0 + 130, e: top0 + 155, f: top0 + 200, g: top0 + 225, h: top0 + 250, i: top0 + 275, j: top0 + 300, rBi: top0 + 333, r33o: top0 + 355 };
rect(70, top0 - 18, 960, 392, '#f1ece2', '#b9ae99', 10, "stroke-width='2'");
rect(70, Y.e + 14, 960, Y.f - Y.e - 28, '#e2d8c4');
t(550, Y.e + 27, 'centre gap', "font-size='11' fill='#7a6e57' text-anchor='middle'");
// rails
const rail = (y, c, label) => {
  line(`M80,${y - 9} L1020,${y - 9}`, c, 1.5, "opacity='0.6'");
  for (let n = 1; n <= 20; n++) rect(bx(n) - 4, y - 4, 8, 8, '#3b352b', 'none', 2);
  t(1040, y + 4, label, `font-size='12' font-weight='700' fill='${c}'`);
};
rail(Y.r5o, C.rail5, '+5V rail (red, outer)');
rail(Y.rGi, C.railG, 'GND rail (blue, inner)');
rail(Y.rBi, '#9e9e9e', 'blue rail: unused');
rail(Y.r33o, C.rail33, '+3.3V rail (red, outer)');
// strips
const L = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'];
[[5, '#3cc463'], [10, '#ffd400'], [15, '#9e9e9e']].forEach(([n, c]) => {
  rect(bx(n) - 14, Y.a - 12, 28, Y.e - Y.a + 24, c, c, 6, "opacity='0.22'");
  rect(bx(n) - 14, Y.f - 12, 28, Y.j - Y.f + 24, c, c, 6, "opacity='0.22'");
});
for (let n = 1; n <= 20; n++) {
  L.forEach(l => rect(bx(n) - 4, Y[l] - 4, 8, 8, '#3b352b', 'none', 2));
}
L.forEach(l => t(90, Y[l] + 4, l, "font-size='12' font-weight='700' text-anchor='middle' fill='#5b513f'"));
const resistor = (n0, n1, y, bands, label, ly) => {
  const x0 = bx(n0), x1 = bx(n1), cx = (x0 + x1) / 2;
  line(`M${x0},${y} L${x1},${y}`, '#8c8c8c', 2.5);
  dot(x0, y, 4, '#8c8c8c'); dot(x1, y, 4, '#8c8c8c');
  rect(cx - 42, y - 9, 84, 18, '#e9cfa0', '#8a6c3c', 9);
  bands.forEach((c, i) => rect(cx - 28 + i * 13 + (i === 3 ? 10 : 0), y - 9, 7, 18, c));
  t(cx, ly, label, "font-size='11.5' font-weight='700' text-anchor='middle'");
};
const BR = ['#7a4a1d', '#111', '#d22', '#c9a227'], RR = ['#d22', '#d22', '#d22', '#c9a227'];
// S1 (a-e) — already wired
resistor(5, 10, Y.b, BR, '', 0);
resistor(10, 15, Y.c, RR, '', 0);
// S2 (f-j) — new
resistor(5, 10, Y.i, BR, '', 0);
resistor(10, 15, Y.h, RR, '', 0);
// wire stubs with tags
const stub = (x, y, x2, y2, c, tag, anchor = 'middle', ty) => {
  dot(x, y, 5.5, c);
  line(`M${x},${y} L${x2},${y2}`, c, 4);
  t(x2, ty ?? (y2 < y ? y2 - 6 : y2 + 15), tag, `font-size='11.5' font-weight='700' fill='${c}' text-anchor='${anchor}'`);
};
stub(bx(5), Y.e, bx(5) + 28, Y.e + 2, C.s1echo, '', 'middle');
t(bx(5) - 60, Y.e + 2, '', '');
// S1 echo (brown) e5 -> out the left/top
line(`M${bx(5)},${Y.e} C${bx(5) - 40},${Y.e} ${bx(3)},${Y.r5o - 30} ${bx(2)},${top0 - 45}`, C.s1echo, 4);
t(bx(2) - 10, top0 - 52, 'BROWN ✓ e5 → S1 Echo', "font-size='11.5' font-weight='700' fill='#6d4c41'");
line(`M${bx(10)},${Y.a} L${bx(10)},${top0 - 45}`, C.d34s, 4); dot(bx(10), Y.a, 5.5, C.d34s);
t(bx(10), top0 - 52, 'RED ✓ a10 → D34 S', "font-size='11.5' font-weight='700' fill='#c62828' text-anchor='middle'");
line(`M${bx(15)},${Y.a} L${bx(15)},${top0 - 45}`, C.d34g, 4); dot(bx(15), Y.a, 5.5, C.d34g);
t(bx(15) + 6, top0 - 52, 'ORANGE ✓ a15 → D34 G', "font-size='11.5' font-weight='700' fill='#e67700'");
// 5V / GND feeds and capacitor (top rails)
line(`M${bx(19)},${Y.r5o} L${bx(19)},${top0 - 66}`, C.rail5, 4); dot(bx(19), Y.r5o, 5.5, C.rail5);
line(`M${bx(20)},${Y.rGi} L${bx(20)},${top0 - 90}`, C.railG, 4); dot(bx(20), Y.rGi, 5.5, C.railG);
t(bx(19) - 6, top0 - 70, '→ shield VP row V', "font-size='11.5' font-weight='700' fill='#e53935' text-anchor='end'");
t(bx(20) + 4, top0 - 94, '→ shield VP row G', "font-size='11.5' font-weight='700' fill='#1e88e5' text-anchor='end'");
// capacitor at col 17 (+ in 5V rail, stripe in GND rail)
const cx0 = bx(13);
line(`M${cx0 - 8},${Y.r5o} L${cx0 - 8},${top0 - 30}`, '#888', 2);
line(`M${cx0 + 8},${Y.rGi} L${cx0 + 8},${top0 - 30}`, '#888', 2);
rect(cx0 - 15, top0 - 80, 30, 52, '#1b1b1b', '#000', 6);
rect(cx0 + 5, top0 - 80, 10, 52, '#c9b46a', 'none', 0, "opacity='0.9'");
dot(cx0 - 8, Y.r5o, 4.5, '#888'); dot(cx0 + 8, Y.rGi, 4.5, '#888');
t(cx0 - 22, top0 - 34, 'C1 470µF', "font-size='11.5' font-weight='700' text-anchor='end'");
t(cx0 - 22, top0 - 20, 'stripe → GND', "font-size='11' fill='#555' text-anchor='end'");
// S2 wires (f-j side)
line(`M${bx(5)},${Y.f} C${bx(5) - 30},${Y.f} ${bx(2)},${Y.r33o + 30} ${bx(2)},${Y.r33o + 55}`, C.s2echo, 4); dot(bx(5), Y.f, 5.5, C.s2echo);
t(bx(2) - 10, Y.r33o + 70, 'NEW f5 → S2 Echo', "font-size='11.5' font-weight='700' fill='#7b1fa2'");
line(`M${bx(10)},${Y.j} L${bx(10)},${Y.r33o + 55}`, C.d35s, 4); dot(bx(10), Y.j, 5.5, C.d35s);
t(bx(10), Y.r33o + 70, 'NEW j10 → D35 S', "font-size='11.5' font-weight='700' fill='#0277bd' text-anchor='middle'");
line(`M${bx(15)},${Y.j} L${bx(15)},${Y.r33o + 55}`, C.d35g, 4); dot(bx(15), Y.j, 5.5, C.d35g);
t(bx(15), Y.r33o + 70, 'NEW j15 → D35 G', "font-size='11.5' font-weight='700' fill='#546e7a' text-anchor='middle'");
// 3.3V rail feeds
[[17, 'R3'], [18, 'IR-O'], [19, 'IR-I'], [20, 'BUZ']].forEach(([n, lab]) => {
  dot(bx(n), Y.r33o, 5.5, C.rail33);
  line(`M${bx(n)},${Y.r33o} L${bx(n)},${Y.r33o + 32}`, C.rail33, 3.5);
  t(bx(n), Y.r33o + 48, lab, "font-size='11.5' font-weight='700' fill='#e65100' text-anchor='middle'");
});
['+3.3V rail wires (cols 17–20):', 'R3 ← power block R3', 'IR-O = IR OUTER VCC', 'IR-I = IR INNER VCC', 'BUZ = buzzer VCC'].forEach((l, i) =>
  t(1045, Y.r33o + 30 + i * 16, l, `font-size='11.5' fill='#e65100' font-weight='${i ? 400 : 700}'`));
// column numbers on top of everything
for (let n = 1; n <= 20; n++) {
  const k = [5, 10, 15].includes(n);
  t(bx(n), Y.e + 27 + (k ? 0 : 0), '', '');
  t(bx(n), top0 + 38, n, `font-size='11' text-anchor='middle' font-weight='${k ? 700 : 400}' fill='${k ? '#000' : '#8a7f6a'}' stroke='#f1ece2' stroke-width='4' paint-order='stroke'`);
}
// legend for the dividers
t(1045, top0 + 90, 'S1 divider (a–e, done ✓)', "font-size='12' font-weight='700'");
t(1045, top0 + 107, '1k  b5–b10', "font-size='12'");
t(1045, top0 + 123, '2.2k c10–c15', "font-size='12'");
t(1045, top0 + 225, 'S2 divider (f–j, NEW)', "font-size='12' font-weight='700' fill='#7b1fa2'");
t(1045, top0 + 242, '1k  i5–i10', "font-size='12'");
t(1045, top0 + 258, '2.2k h10–h15', "font-size='12'");
t(50, 1385, 'a–e and f–j are separate: row 10 on the a–e side is NOT joined to row 10 on the f–j side. Rails run the full length of the board.', "font-size='12' fill='#555'");

// =====================================================================
// Panel 4: modules
// =====================================================================
panel(1200, 795, 670, 600, '4 · Each module: pin → where it goes');
const card = (x, y, w, h, title, lines) => {
  rect(x, y, w, h, '#fff', '#90a4ae', 8);
  t(x + 12, y + 22, title, "font-size='14' font-weight='700'");
  lines.forEach(([pin, to, c], i) => {
    dot(x + 20, y + 44 + i * 21, 5, c);
    t(x + 32, y + 48 + i * 21, pin, "font-size='12.5' font-weight='700'");
    t(x + 105, y + 48 + i * 21, to, `font-size='12.5' fill='#333'`);
  });
};
card(1215, 835, 320, 120, 'HC-SR04 S1 (slot 1)  — F-F ×3, M-F ×1', [['Vcc', 'D32 row V', C.v5], ['Trig', 'D32 row S', C.sig], ['Echo', 'breadboard e5 (brown ✓)', C.s1echo], ['Gnd', 'D32 row G', C.gnd]]);
card(1540, 835, 320, 120, 'HC-SR04 S2 (slot 2)  — F-F ×3, M-F ×1', [['Vcc', 'D33 row V', C.v5], ['Trig', 'D33 row S', C.sig], ['Echo', 'breadboard f5 (NEW)', C.s2echo], ['Gnd', 'D33 row G', C.gnd]]);
card(1215, 965, 320, 100, 'IR OUTER HW-201 (OUT GND VCC)', [['OUT', 'D19 row S', C.sig], ['GND', 'D19 row G', C.gnd], ['VCC', '+3.3V rail (next to R3)', C.v33]]);
card(1540, 965, 320, 100, 'IR INNER HW-201 (OUT GND VCC)', [['OUT', 'D18 row S', C.sig], ['GND', 'D18 row G', C.gnd], ['VCC', '+3.3V rail (next to R3)', C.v33]]);
card(1215, 1075, 320, 100, 'Buzzer MH-FMD (VCC I/O GND)', [['VCC', '+3.3V rail (next to R3)', C.v33], ['I/O', 'D22 row S', C.sig], ['GND', 'D22 row G', C.gnd]]);
card(1540, 1075, 320, 100, 'Servo SG90 — plug straight on D23', [['orange', 'D23 row S (outer edge)', '#e65100'], ['red', 'D23 row V (middle)', C.v5], ['brown', 'D23 row G (next to ESP32)', '#5d4037']]);
card(1215, 1185, 645, 78, 'Capacitor C1 470 µF 25 V — straight into the breadboard', [['+ leg', '+5V rail (red, outer), column 13', C.v5], ['stripe', 'GND rail (blue, inner), column 13 — the pale stripe side is NEGATIVE', C.gnd]]);
rect(1215, 1273, 645, 108, '#fff3f3', '#e3a3a3', 8);
t(1229, 1295, 'Never do these (they destroy parts):', "font-size='13.5' font-weight='700' fill='#b00020'");
['• Echo straight into a shield pin (5 V into a 3.3 V GPIO).', '• Any VCC on a G pin, or IR / buzzer VCC on a V pin (V = 5 V).', '• Capacitor backwards (stripe on +5V). • Shield USB5V port + ESP32 USB at the same time.'].forEach((l, i) => t(1229, 1317 + i * 20, l, "font-size='12.5' fill='#333'"));

// =====================================================================
// Panel 5: checklist
// =====================================================================
rect(30, 1410, 1840, 215, '#fff4f4', '#e3a3a3', 10);
t(46, 1436, 'Pre-power checklist — move one part at a time (USB unplugged), then reply "ready" so it can be tested', "font-size='16' font-weight='700' fill='#8a0016'");
[
  '☐ USB unplugged the whole time. Brown probe wire is no longer loose: its female end is on the S1 Echo pin.',
  '☐ S1 divider unchanged (done in B1). S2 divider on the f–j side: 1k i5–i10, 2.2k h10–h15 (1k = brown-black-red, 2.2k = red-red-red).',
  '☐ Right header D22 / D19 / D18 rows: only S and G used, V pins EMPTY. D32 / D33 rows: V, S and G all used (ultrasonic needs 5 V).',
  '☐ Servo plug on D23 (right header): orange on the outer S pin, brown next to the ESP32.',
  '☐ Capacitor stripe leg in the blue GND rail. VP row V → red +5V rail, VP row G → blue GND rail. Power block R3 → +3.3V rail (other side).',
  '☐ Three VCC wires (IR OUTER, IR INNER, buzzer) in the +3.3V rail. No bare metal touching. JUMP cap still on V + 5V.',
  '☐ Jumpers used: 12 F-F (sensors, IR, buzzer to shield) and 12 M-F (breadboard ↔ shield / modules), 3 of them already in place.',
].forEach((l, i) => t(52, 1464 + i * 22, l, "font-size='14' fill='#222'"));

s.push('</svg>');
fs.writeFileSync(out, s.join('\n'), 'utf8');
console.log('wrote', out);
