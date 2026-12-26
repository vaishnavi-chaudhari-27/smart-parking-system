// Generates docs/wiring/model_layout.svg  (usage: node gen_layout.cjs <out.svg>)
// Engineering layout of the thermocol model: plan view, two sections, control-room
// detail, wire-run check (all jumpers 20 cm) and a build sheet.
// Plan coordinates are in cm, origin = front-left corner of the board, y towards the back.
const fs = require('fs');
const out = process.argv[2];
const W = 2300, H = 1390;
const s = [];
const esc = x => String(x).replace(/&/g, '&amp;').replace(/</g, '&lt;');
const t = (x, y, txt, o = '') => s.push(`<text x='${x}' y='${y}' ${o}>${esc(txt)}</text>`);
const line = (d, c = '#222', w = 2, extra = '') => s.push(`<path d='${d}' fill='none' stroke='${c}' stroke-width='${w}' stroke-linecap='round' stroke-linejoin='round' ${extra}/>`);
const rect = (x, y, w, h, fill, stroke = 'none', rx = 0, extra = '') => s.push(`<rect x='${x}' y='${y}' width='${w}' height='${h}' rx='${rx}' fill='${fill}' stroke='${stroke}' ${extra}/>`);
const dot = (x, y, r, c, extra = '') => s.push(`<circle cx='${x}' cy='${y}' r='${r}' fill='${c}' ${extra}/>`);
const panel = (x, y, w, h, title) => { rect(x, y, w, h, '#f7f8fa', '#c9ced6', 10); t(x + 16, y + 28, title, "font-size='19' font-weight='700' fill='#1d2a44'"); };
const C = { road: '#3a3f47', kerb: '#cfd4da', mark: '#fff', hub: '#e8eef8', hubLine: '#1f3b6e', slot: '#eef3e6', wall: '#8d6e63',
  us: '#1565c0', ir: '#c62828', servo: '#6a1b9a', buzz: '#ef6c00', wire: '#2e7d32', dim: '#455a64', green: '#cde8c4' };

s.push(`<svg xmlns='http://www.w3.org/2000/svg' width='${W}' height='${H}' viewBox='0 0 ${W} ${H}' font-family='Segoe UI, Arial, sans-serif'>`);
s.push(`<defs><marker id='ar' viewBox='0 0 10 10' refX='9' refY='5' markerWidth='7' markerHeight='7' orient='auto-start-reverse'><path d='M0,0 L10,5 L0,10 z' fill='#455a64'/></marker>
<marker id='arw' viewBox='0 0 10 10' refX='9' refY='5' markerWidth='6' markerHeight='6' orient='auto-start-reverse'><path d='M0,0 L10,5 L0,10 z' fill='#fff'/></marker>
<pattern id='grid' width='17' height='17' patternUnits='userSpaceOnUse'><path d='M17,0 L0,0 0,17' fill='none' stroke='#e3e7ec' stroke-width='1'/></pattern>
<pattern id='hatch' width='8' height='8' patternUnits='userSpaceOnUse' patternTransform='rotate(45)'><line x1='0' y1='0' x2='0' y2='8' stroke='#b0a090' stroke-width='3'/></pattern></defs>`);
rect(0, 0, W, H, '#fff');
t(30, 44, 'Smart Parking — model layout plan (thermocol board 60 × 45 cm, all jumpers 20 cm)', "font-size='28' font-weight='700' fill='#111'");
t(30, 72, 'Design rule: the ESP32 + shield + breadboard sit in a central CONTROL ROOM. The gate and both slot sensors are placed around it so every wire run is ≤ 15.4 cm (20 cm jumpers, ≥ 4.6 cm slack).', "font-size='15' fill='#37474f'");

// =====================================================================
// Panel 1: plan view
// =====================================================================
panel(30, 90, 1110, 930, '1 · Plan view (top), scale 1 cm = 17 px   ·   front edge = audience / laptop side');
const S = 17, OX = 75, OY = 165, BW = 60, BD = 45;
const P = (x, y) => [OX + x * S, OY + (BD - y) * S];
const R = (x0, y0, x1, y1, fill, stroke = 'none', extra = '') => { const [a, b] = P(x0, y1); rect(a, b, (x1 - x0) * S, (y1 - y0) * S, fill, stroke, 0, extra); };
const T = (x, y, txt, o = '') => { const [a, b] = P(x, y); t(a, b, txt, o); };
const L = (pts, c, w = 2, extra = '') => line(pts.map((p, i) => `${i ? 'L' : 'M'}${P(...p).join(',')}`).join(' '), c, w, extra);

// board + grid
R(0, 0, BW, BD, 'url(#grid)', '#90a4ae', "stroke-width='3'");
// landscape
R(0, 16, 14, 45, C.green); R(15, 31.5, 36, 45, C.green); R(36, 34.5, 50, 45, C.green); R(50, 36.5, 60, 45, C.green); R(0, 0, 60, 5, C.green); R(59, 5, 60, 36.5, C.green);
T(2, 42, 'Landscape / garden', "font-size='13' fill='#2e7d32'"); T(2, 40.6, '(trees, signboard', "font-size='12' fill='#2e7d32'"); T(2, 39.4, '"SMART PARKING")', "font-size='12' fill='#2e7d32'");
T(18, 40, 'Footpath + landscape strip (optional LED sign / lamp posts)', "font-size='13' fill='#2e7d32'");
// road: front lane + right aisle
R(0, 5, 59, 13, C.road); R(50, 13, 59, 36.5, C.road);
L([[0, 9], [14, 9]], C.mark, 2, "stroke-dasharray='10 8'"); L([[24, 9], [48, 9]], C.mark, 2, "stroke-dasharray='10 8'");
L([[54.5, 15], [54.5, 34]], C.mark, 2, "stroke-dasharray='10 8'");
// kerbs
R(0, 13, 15, 13.6, C.kerb); R(15, 13, 50, 13.6, C.kerb); R(0, 4.4, 59, 5, '#111');
T(26, 3.6, 'south kerb: matte BLACK paper (so the IR sensors do not see it)', "font-size='12' fill='#111'");
// road labels / arrows
const [ax, ay] = P(0.5, 11.2); line(`M${ax + 100},${ay} L${ax + 5},${ay}`, '#fff', 3, "marker-end='url(#arw)'");
const [bx, by] = P(0.5, 6.6); line(`M${bx + 5},${by} L${bx + 100},${by}`, '#fff', 3, "marker-end='url(#arw)'");
T(7.2, 11.6, 'OUT', "font-size='13' fill='#fff' font-weight='700'"); T(7.2, 6.2, 'IN', "font-size='13' fill='#fff' font-weight='700'");
T(30, 10.2, 'two-way lane 8 cm (one gate for entry + exit)', "font-size='13' fill='#fff'");
const [cx1, cy1] = P(54.5, 14); line(`M${cx1},${cy1 - 5} L${cx1},${cy1 - 120}`, '#fff', 3, "marker-end='url(#arw)'");
t(cx1 + 10, cy1 - 60, 'aisle 9 cm', "font-size='13' fill='#fff' transform='rotate(-90 " + (cx1 + 10) + ' ' + (cy1 - 60) + ")'");

// control room (hub)
R(15, 16, 36, 31.5, C.hub, C.hubLine, "stroke-width='3'");
T(15.6, 30.2, 'CONTROL ROOM (removable roof)', "font-size='14' font-weight='700' fill='#1f3b6e'");
T(15.6, 29.1, '21 × 15.5 cm, walls 6 cm high', "font-size='12' fill='#1f3b6e'");
// shield (rotated 180°: EN at the south end)
R(20, 17, 26, 25.5, '#263238', '#000');
T(20.6, 24.4, 'ESP32', "font-size='13' fill='#fff' font-weight='700'"); T(20.6, 23.4, '+ shield', "font-size='12' fill='#cfd8dc'"); T(20.6, 22.4, 'rotated', "font-size='12' fill='#ffd54f'"); T(20.6, 21.5, '180°', "font-size='12' fill='#ffd54f'");
for (let i = 0; i < 7; i++) { const [a, b] = P(20.4, 17.3 + i * 0.36); dot(a, b, 2.2, '#ffd54f'); const [c, d] = P(25.6, 17.3 + i * 0.36); dot(c, d, 2.2, '#ffd54f'); }
R(22, 25.5, 24, 26.6, '#90a4ae'); T(21.2, 27.4, 'USB-C → laptop', "font-size='11' fill='#37474f'");
// breadboard (vertical)
R(27.5, 17, 33, 25.3, '#fffdf5', '#bcae8f');
for (let r = 0; r < 18; r++) for (let c = 0; c < 6; c++) { const [a, b] = P(28.4 + c * 0.75, 17.6 + r * 0.42); dot(a, b, 1.2, '#9e9e9e'); }
L([[27.8, 17.2], [27.8, 25.1]], '#fb8c00', 3); L([[32.7, 17.2], [32.7, 25.1]], '#e53935', 3);
T(27.7, 25.9, 'breadboard', "font-size='12' fill='#6d5d3b'");
// capacitor + buzzer
const [cpx, cpy] = P(33.9, 24); dot(cpx, cpy, 7, '#263238'); t(cpx + 10, cpy + 4, 'C1', "font-size='11'");
R(27, 15.7, 30, 16.6, C.buzz); T(30.3, 15.9, 'buzzer', "font-size='11' fill='#e65100'");
// reach circle
const [rcx, rcy] = P(23, 21); s.push(`<circle cx='${rcx}' cy='${rcy}' r='${17 * S}' fill='none' stroke='#2e7d32' stroke-width='2' stroke-dasharray='6 6'/>`);
const [rlx, rly] = P(23 - 12, 21 + 12); t(rlx - 70, rly - 6, '17 cm reach (20 cm jumper − slack)', "font-size='12' fill='#2e7d32' font-weight='600'");

// gate
R(15.9, 13.6, 18.1, 15.8, C.servo); T(17.5, 12.0, 'SG90 servo', "font-size='12' fill='#fff' font-weight='700'");
L([[17, 13.6], [17, 5.4]], '#ffeb3b', 7); L([[17, 13.6], [17, 5.4]], '#d32f2f', 7, "stroke-dasharray='9 9'");
T(17.4, 6.0, 'barrier arm 9 cm (ice-cream stick)', "font-size='12' fill='#fff'");
// IR sensors + beams
const irBox = (x, name) => { R(x - 1.5, 13.6, x + 1.5, 15.0, C.ir); T(x - 1.6, 15.5, name, "font-size='12' fill='#c62828' font-weight='700'");
  L([[x, 13.5], [x, 7]], C.ir, 1.6, "stroke-dasharray='4 4'"); };
irBox(13, 'IR OUTER'); irBox(21, 'IR INNER');
// dimensions gate
const dimH = (x0, x1, y, txt) => { const [a, b] = P(x0, y), [c] = P(x1, y); line(`M${a},${b} L${c},${b}`, C.dim, 1.4, "marker-start='url(#ar)' marker-end='url(#ar)'"); t((a + c) / 2, b - 5, txt, "font-size='12' fill='#263238' text-anchor='middle' font-weight='600'"); };
const dimV = (x, y0, y1, txt) => { const [a, b] = P(x, y0), [, d] = P(x, y1); line(`M${a},${b} L${a},${d}`, C.dim, 1.4, "marker-start='url(#ar)' marker-end='url(#ar)'"); t(a - 6, (b + d) / 2 + 4, txt, "font-size='12' fill='#263238' text-anchor='end' font-weight='600'"); };
dimH(13, 17, 3.0, '4 cm'); dimH(17, 21, 3.0, '4 cm');
// QR scan point + camera
R(8.2, 13.6, 10.4, 16.5, '#fff', '#37474f'); T(7.0, 17.0, 'QR scan post', "font-size='12' fill='#37474f' font-weight='700'");
const [cmx, cmy] = P(4, 19.5); rect(cmx - 14, cmy - 10, 28, 20, '#37474f', 'none', 4); dot(cmx + 4, cmy, 6, '#90caf9');
t(cmx - 30, cmy - 16, 'C270 camera on stand', "font-size='12' fill='#37474f' font-weight='700'");
line(`M${cmx + 12},${cmy + 8} L${P(9.3, 15.5).join(',')}`, '#37474f', 1.5, "stroke-dasharray='5 4' marker-end='url(#ar)'");
// slots
R(36, 16, 50, 34, C.slot); L([[36, 16], [50, 16]], C.wall, 4); L([[36, 34], [50, 34]], C.wall, 4); L([[36, 25], [48, 25]], '#fff', 3);
L([[36, 31.5], [36, 34]], C.wall, 4);
T(41, 22.4, 'SLOT 1', "font-size='18' font-weight='700' fill='#33691e'"); T(41, 31.4, 'SLOT 2', "font-size='18' font-weight='700' fill='#33691e'");
T(41.2, 18.4, '14 × 9 cm', "font-size='12' fill='#33691e'");
// wheel stops + parked car outline in slot 2
L([[39, 17.5], [39, 23.5]], '#795548', 5); L([[39, 26.5], [39, 32.5]], '#795548', 5);
T(37.0, 16.8, 'wheel stop', "font-size='11' fill='#5d4037'");
R(39.2, 27.7, 46.7, 31.3, 'none', '#1565c0', "stroke-width='2' stroke-dasharray='5 4'"); T(43.8, 26.4, 'toy car', "font-size='11' fill='#1565c0'");
// ultrasonic sensors in the hub wall
const usBox = (y, name) => { R(34.0, y - 2.25, 36, y + 2.25, C.us); T(36.4, y + 3.4, name, "font-size='12' fill='#0d47a1' font-weight='700'");
  const [a, b] = P(36, y); s.push(`<path d='M${a},${b} L${a + 13 * S},${b - 3.5 * S} L${a + 13 * S},${b + 3.5 * S} Z' fill='#1565c0' opacity='0.10'/>`); };
usBox(20.5, 'US S1'); usBox(29.5, 'US S2');
dimV(51.2, 16, 25, '9'); dimH(36, 50, 35.4, '14 cm slot length');
// overall dimensions
dimH(0, 60, -1.6, '60 cm'); dimV(-1.2, 0, 45, '45 cm');
dimV(-1.2 + 0.0001, 5, 13, '');
// section markers
const secMark = (x0, y0, x1, y1, lab) => { L([[x0, y0], [x1, y1]], '#d81b60', 2, "stroke-dasharray='14 6 3 6'"); T(x0 - 0.6, y0 - 1.2, lab, "font-size='15' font-weight='800' fill='#d81b60'"); T(x1 - 0.6, y1 + 0.5, lab, "font-size='15' font-weight='800' fill='#d81b60'"); };
secMark(17.8, 3.6, 17.8, 15.9, 'A'); secMark(30.5, 20.5, 52, 20.5, 'B');

// legend
const lgY = OY + BD * S + 50;
[['IR sensor HW-201', C.ir], ['Ultrasonic HC-SR04', C.us], ['Servo SG90', C.servo], ['Buzzer', C.buzz], ['ESP32 + shield', '#263238'], ['Breadboard', '#bcae8f'], ['A–A / B–B = sections', '#d81b60']].forEach(([n, c], i) => {
  rect(OX + i * 148, lgY, 16, 16, c, 'none', 3); t(OX + i * 148 + 22, lgY + 13, n, "font-size='12.5' fill='#333'"); });

// =====================================================================
// Panel 2: Section A–A (gate)
// =====================================================================
panel(1160, 90, 540, 410, '2 · Section A–A — entry gate (looking along the road)');
{ const k = 24, x0 = 1230, gy = 440;
  const X = c => x0 + c * k, Y = h => gy - h * k;
  t(1180, 136, 'Servo lies on its side, shaft along the road: the arm swings UP to', "font-size='12.5' fill='#333'");
  t(1180, 154, 'open, like a real boom barrier. Closed, its tip rests on the far kerb.', "font-size='12.5' fill='#333'");
  rect(X(-1.5), Y(0), k * 14, 12, '#bdbdbd');
  t(X(-1.5), gy + 30, 'base 10–20 mm   ·   lane 8 cm between the kerbs', "font-size='12' fill='#555'");
  rect(X(0), Y(0.2), 8 * k, 0.2 * k + 1, C.road);
  rect(X(-1.2), Y(0.6), 1.2 * k, 0.6 * k, '#111'); t(X(-1.4), Y(0.6) - 6, 'black kerb', "font-size='11' fill='#111'");
  rect(X(8), Y(0.6), 3.2 * k, 0.6 * k, C.kerb, '#999');
  rect(X(8.2), Y(1.6), 2.7 * k, 1.0 * k, '#a1887f'); t(X(11.1), Y(1.0), '1 cm block', "font-size='11' fill='#5d4037'");
  rect(X(8.4), Y(3.8), 2.3 * k, 2.2 * k, C.servo); t(X(8.2), Y(3.8) - 8, 'SG90', "font-size='12.5' fill='#6a1b9a' font-weight='700'");
  dot(X(8.7), Y(2.6), 5, '#fff');
  line(`M${X(8.7)},${Y(2.6)} L${X(-0.6)},${Y(2.6)}`, '#ffeb3b', 8); line(`M${X(8.7)},${Y(2.6)} L${X(-0.6)},${Y(2.6)}`, '#d32f2f', 8, "stroke-dasharray='10 10'");
  t(X(-1.4), Y(2.6) - 14, 'CLOSED 0° (2.6 cm high)', "font-size='12' fill='#b71c1c' font-weight='600'");
  line(`M${X(8.7)},${Y(2.6)} L${X(8.7)},${Y(10.6)}`, '#d32f2f', 3, "stroke-dasharray='6 5'");
  t(X(9.0), Y(9.6), 'OPEN (90°)', "font-size='12' fill='#b71c1c' font-weight='600'");
  t(X(9.0), Y(9.6) + 15, 'arm vertical', "font-size='11.5' fill='#b71c1c'");
  rect(X(8.25), Y(1.95), 0.9 * k, 0.8 * k, C.ir, 'none', 2); line(`M${X(8.2)},${Y(1.55)} L${X(0.2)},${Y(1.55)}`, C.ir, 1.6, "stroke-dasharray='4 3'");
  t(X(-1.5), gy + 48, 'red dashes = IR beam at 1.5 cm (sensors 4 cm before / after the arm)', "font-size='11.5' fill='#c62828'");
  t(1180, 255, 'Car height ≈ 3 cm > 2.6 cm: the closed arm', "font-size='12' fill='#333'");
  t(1180, 272, 'really blocks the car.', "font-size='12' fill='#333'");
}

// =====================================================================
// Panel 3: Section B–B (slot)
// =====================================================================
panel(1720, 90, 550, 410, '3 · Section B–B — slot sensor (looking from the side)');
{ const k = 22, x0 = 1800, gy = 420; const X = c => x0 + c * k, Y = h => gy - h * k;
  rect(X(-3), Y(0), 24 * k, 14, '#bdbdbd');
  rect(X(-3), Y(6), 3 * k, 6 * k, 'url(#hatch)', '#6d4c41'); t(X(-3), Y(6.3), 'control-room wall', "font-size='12' fill='#5d4037' font-weight='600'");
  rect(X(-0.9), Y(3.2), 0.9 * k, 2.4 * k, C.us); t(X(-2.9), Y(3.6) - 4, 'HC-SR04 inside,', "font-size='11.5' fill='#0d47a1' font-weight='700'"); t(X(-2.9), Y(3.6) + 10, 'eyes through 2 holes', "font-size='11.5' fill='#0d47a1'");
  dot(X(0), Y(2.0), 6, '#90a4ae');
  s.push(`<path d='M${X(0)},${Y(2.0)} L${X(20)},${Y(-0.2)} L${X(20)},${Y(5.6)} Z' fill='#1565c0' opacity='0.08'/>`);
  rect(X(0), Y(0.1), 14 * k, 0.1 * k + 1, '#9ccc65'); t(X(5), gy + 26, 'slot floor 14 cm', "font-size='12' fill='#33691e'");
  rect(X(3), Y(0.7), 0.5 * k, 0.7 * k, '#795548'); t(X(2.6), Y(0.9) - 2, 'stop', "font-size='11' fill='#5d4037'");
  rect(X(3.6), Y(3.0), 7.5 * k, 2.6 * k, '#90caf9', '#1565c0', 6); dot(X(4.6), Y(0.45), 7, '#222'); dot(X(10.1), Y(0.45), 7, '#222');
  line(`M${X(0)},${Y(4.2)} L${X(3.6)},${Y(4.2)}`, C.dim, 1.4, "marker-start='url(#ar)' marker-end='url(#ar)'"); t(X(0.2), Y(4.2) - 8, '≈ 3.5 cm', "font-size='12' font-weight='700'");
  line(`M${X(0)},${Y(7.2)} L${X(14)},${Y(7.2)}`, C.dim, 1.4, "marker-start='url(#ar)' marker-end='url(#ar)'"); t(X(4.3), Y(7.2) - 8, '14 cm slot, then 9 cm aisle', "font-size='12' font-weight='600'");
  line(`M${X(-0.4)},${Y(0)} L${X(-0.4)},${Y(2.0)}`, C.dim, 1.2, "marker-start='url(#ar)' marker-end='url(#ar)'"); t(X(-0.55), Y(0.9), '2 cm', "font-size='11.5' text-anchor='end' font-weight='700'");
  rect(1740, 128, 510, 70, '#e8f5e9', '#a5d6a7', 6);
  t(1752, 148, 'Car parked → ≈ 3–4 cm  (< 12 cm) → OCCUPIED', "font-size='13.5' fill='#1b5e20' font-weight='700'");
  t(1752, 168, 'Empty → back wall/aisle ≈ 23 cm or no echo (> 14 cm) → FREE', "font-size='13.5' fill='#1b5e20' font-weight='700'");
  t(1752, 188, 'Works with the firmware as it is (thresholds 12 / 14 cm).', "font-size='12.5' fill='#2e7d32'");
}

// =====================================================================
// Panel 4: control-room detail
// =====================================================================
panel(1160, 520, 540, 500, '4 · Control room detail (top view)');
{ const hx = X => 1190 + (X - 15) * 22.86, hy = Y => 865 - (Y - 16) * 19.35;
  rect(hx(15), hy(31.5), 480, 300, C.hub, C.hubLine, 6, "stroke-width='3'");
  t(hx(15.4), hy(30.6), 'USB-C cable exits the back wall → laptop', "font-size='12' fill='#37474f'");
  // shield
  rect(hx(20), hy(25.5), hx(26) - hx(20), hy(17) - hy(25.5), '#263238', '#000', 5);
  rect(hx(22.2), hy(25.5) - 2, 40, 14, '#90a4ae', 'none', 2);
  t(hx(20.4), hy(23.6), 'ESP32', "font-size='15' fill='#fff' font-weight='700'"); t(hx(20.4), hy(22.6), 'on shield', "font-size='12' fill='#cfd8dc'");
  t(hx(20.4), hy(21.2), 'turned 180°', "font-size='12' fill='#ffd54f'"); t(hx(20.4), hy(20.3), 'EN end ↓', "font-size='12' fill='#ffd54f'");
  for (let i = 0; i < 7; i++) { dot(hx(20.25), hy(17.25) - i * 7, 3, '#ffd54f'); dot(hx(25.75), hy(17.25) - i * 7, 3, '#ffd54f'); }
  t(hx(25.3), hy(25.5) + 14, 'R3', "font-size='11' fill='#ffcc80' font-weight='700'");
  // breadboard
  rect(hx(27.5), hy(25.3), hx(33) - hx(27.5), hy(17) - hy(25.3), '#fffdf5', '#bcae8f', 5);
  line(`M${hx(27.8)},${hy(25.0)} L${hx(27.8)},${hy(17.3)}`, '#fb8c00', 4); line(`M${hx(32.7)},${hy(25.0)} L${hx(32.7)},${hy(17.3)}`, '#e53935', 4);
  t(hx(28.1), hy(24.4), '3.3 V', "font-size='11' fill='#e65100' font-weight='700'"); t(hx(31.0), hy(24.4), '5 V', "font-size='11' fill='#c62828' font-weight='700'");
  t(hx(28.1), hy(19.3), 'dividers', "font-size='11' fill='#555'"); t(hx(28.1), hy(18.6), '5/10/15', "font-size='11' fill='#555'");
  t(hx(27.5), hy(25.3) - 6, 'breadboard (long side front→back)', "font-size='11.5' fill='#6d5d3b' font-weight='600'");
  dot(hx(33.9), hy(24), 7, '#263238'); t(hx(33.2), hy(24) - 10, 'C1', "font-size='11'");
  // sensors in the east wall
  rect(hx(34), hy(22.75), hx(36) - hx(34), hy(18.25) - hy(22.75), C.us); rect(hx(34), hy(31.4), hx(36) - hx(34), hy(27.25) - hy(31.4), C.us);
  t(hx(34.1), hy(20.5) + 4, 'S1', "font-size='13' fill='#fff' font-weight='700'"); t(hx(34.1), hy(29.5) + 4, 'S2', "font-size='13' fill='#fff' font-weight='700'");
  // buzzer
  rect(hx(27), hy(16) - 4, hx(30) - hx(27), 12, C.buzz); t(hx(30.3), hy(16) + 8, 'buzzer (hole in the front wall)', "font-size='11' fill='#e65100'");
  // header labels
  t(1196, hy(21.0), 'RIGHT header', "font-size='12' fill='#6a1b9a' font-weight='700'");
  ['D23 servo', 'D22 buzzer', 'D19/D18 IR', '→ faces the gate'].forEach((l, i) => t(1196, hy(21.0) + 16 + i * 15, l, "font-size='11.5' fill='#6a1b9a'"));
  const notes = [
    'LEFT header (east side, facing the slots): D34 D35 D32 D33 → S1, S2, dividers.',
    'Why turn the shield 180°? Each header then faces the parts it feeds, and',
    'the used rows (next to the EN end) sit at the south end, nearest the gate',
    'and the breadboard. Pin map v2 does NOT change: only the board turns round.',
    'Fix shield + breadboard with double-sided tape; the roof lifts off for the viva.',
  ];
  notes.forEach((n, i) => t(1180, 898 + i * 21, n, `font-size='12.5' fill='${i ? '#333' : '#0d47a1'}' ${i ? '' : "font-weight='700'"}`));
}

// =====================================================================
// Panel 5: wire-run check
// =====================================================================
panel(1720, 520, 550, 500, '5 · Wire-run check (straight distance, 20 cm jumpers)');
{ const rows = [
    ['IR OUTER OUT/GND', 'D19 S/G (right hdr)', 8.4],
    ['IR OUTER VCC', '3.3 V rail (breadboard)', 15.4],
    ['IR INNER OUT/GND', 'D18 S/G', 4.3],
    ['IR INNER VCC', '3.3 V rail', 7.8],
    ['Buzzer I/O, GND, VCC', 'D22 S/G + 3.3 V rail', 8.2],
    ['Servo plug (own 25 cm lead)', 'D23 S/V/G', 4.4],
    ['US S1 Vcc/Trig/Gnd', 'D32 V/S/G (left hdr)', 9.6],
    ['US S1 Echo', 'breadboard row 5 (a–e)', 4.7],
    ['US S2 Vcc/Trig/Gnd', 'D33 V/S/G', 14.2],
    ['US S2 Echo', 'breadboard f5', 12.7],
    ['Divider rows 10/15 → D34, D35', 'left header S/G', 6.0],
    ['VP V/G → 5 V / GND rails', 'breadboard', 3.0],
    ['Power block R3 → 3.3 V rail', 'breadboard', 3.2],
  ];
  const x = 1735, y0 = 560, cw = [200, 190, 70, 60];
  rect(x, y0, cw.reduce((a, b) => a + b), 28, '#1f3b6e', 'none', 5);
  ['From', 'To', 'cm', 'OK?'].forEach((h, i) => t(x + cw.slice(0, i).reduce((a, b) => a + b, 0) + 8, y0 + 19, h, "font-size='13' font-weight='700' fill='#fff'"));
  rows.forEach((r, i) => {
    const y = y0 + 28 + i * 27; rect(x, y, cw.reduce((a, b) => a + b), 27, i % 2 ? '#fff' : '#f1f4f8');
    t(x + 8, y + 18, r[0], "font-size='12'"); t(x + cw[0] + 8, y + 18, r[1], "font-size='12'");
    const ok = r[2] <= 16; t(x + cw[0] + cw[1] + 8, y + 18, r[2].toFixed(1), `font-size='12.5' font-weight='700' fill='${r[2] > 14 ? '#e65100' : '#222'}'`);
    t(x + cw[0] + cw[1] + cw[2] + 12, y + 18, ok ? '✓' : '✗', `font-size='15' font-weight='800' fill='${ok ? '#2e7d32' : '#c62828'}'`);
  });
  const yy = y0 + 28 + rows.length * 27 + 22;
  t(1735, yy, 'Longest run 15.4 cm → every 20 cm jumper fits with ≥ 4.6 cm slack', "font-size='13' font-weight='700' fill='#2e7d32'");
  t(1735, yy + 18, 'for going up/down walls. Orange = keep this route direct (no detours).', "font-size='12.5' fill='#333'");
  t(1735, yy + 36, 'Run wires through 1 cm holes in the control-room walls,', "font-size='12.5' fill='#333'");
  t(1735, yy + 53, 'never across the road or under the barrier arm.', "font-size='12.5' fill='#333'");
}

// =====================================================================
// Panel 6: build sheet
// =====================================================================
panel(30, 1040, 2240, 330, '6 · Build sheet — materials, steps, calibration');
const col = (x, title, lines) => { t(x, 1095, title, "font-size='16' font-weight='700' fill='#1f3b6e'"); lines.forEach((l, i) => t(x, 1122 + i * 21, l, "font-size='13.5' fill='#222'")); };
col(55, 'Materials', [
  '• Thermocol sheet 60 × 45 cm, 15–20 mm thick (base)',
  '• 3–5 mm thermocol or mount board for walls (control room, slot walls)',
  '• Black chart paper (road), white paint/tape (lane marks)',
  '• Green paper / grass sheet, small trees (landscape)',
  '• 2 ice-cream sticks (barrier arm, glue to the servo horn)',
  '• 1 cm wooden/thermocol block (servo stand), toothpicks',
  '• Hot glue, double-sided foam tape, pins, zip ties',
  '• Toy car(s) up to 8 × 4 × 4 cm (1:64 die-cast). Light colour',
  '  or a WHITE sticker on the sides helps the IR sensors.',
  '• Removable roof for the control room (shows the electronics)',
]);
col(620, 'Build steps (in this order)', [
  '1. Draw the grid on the base: front lane y 5–13 cm, aisle x 50–59 cm.',
  '2. Mark and stick the control room walls (x 15–36, y 16–31.5).',
  '3. Cut two 16 mm holes per ultrasonic sensor in the control-room',
  '   EAST wall, centred 2 cm above the floor, at y = 20.5 and 29.5 cm.',
  '4. Fix shield (EN pointing to the road) + breadboard inside with tape.',
  '5. Glue the servo block at x = 17 on the road-side kerb; servo on its',
  '   side, arm across the lane; arm end touches the far kerb when closed.',
  '6. Fix IR OUTER at x = 13 and IR INNER at x = 21 on the kerb,',
  '   eyes 1.5 cm high, pointing across the lane at the black kerb.',
  '7. Slot walls + wheel stops 3 cm from the sensor wall.',
  '8. Wire one module at a time (USB unplugged), per full_circuit.png.',
  '9. Landscape, signboard, QR scan post and the camera stand last.',
]);
col(1220, 'Calibration (with the bench commands / Phase 8)', [
  '• IR pots: obstacle LED ON only when the car is in front, OFF when',
  '  the lane is empty (the black far kerb must not trigger it).',
  '• Each slot: empty → FREE, car on the stop → OCCUPIED (≈ 3–4 cm).',
  '  If the empty slot reads < 14 cm, check nothing sits in the beam.',
  '• Gate: arm closed rests on the far kerb, open = vertical;',
  '  the car must pass under nothing when open.',
  '• Camera: QR held 15–25 cm from the C270 at the scan post,',
  '  good light, no glare.',
  '• Then run the 3 Phase 8 tests: 3 clean runs, replayed QR, offline.',
]);
col(1760, 'Design notes for the viva', [
  '• Central control room = shortest wiring, neat',
  '  model, electronics protected and visible.',
  '• One gate serves entry AND exit: the order of',
  '  IR OUTER/INNER gives the direction.',
  '• Sensors 4 cm either side of the arm: the gate',
  '  closes only 1.2 s after the car fully clears.',
  '• Ultrasonic sensors face the car nose (2 cm',
  '  high) instead of hanging overhead: a 3 cm toy',
  '  car under a 15 cm overhead sensor would read',
  '  12 cm, right at the threshold. Nose-on gives',
  '  a clear 3 cm vs 23 cm difference.',
  '  (Change from context.md §4.7, confirm first.)',
]);

s.push('</svg>');
fs.writeFileSync(out, s.join('\n'));
console.log('wrote', out);
