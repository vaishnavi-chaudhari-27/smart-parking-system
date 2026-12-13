// Generates docs/wiring/B1_rail_check.svg
const fs = require('fs');
const out = process.argv[2];
const W = 1500, H = 1180;
const F = "font-family='Segoe UI, Arial, sans-serif'";
let s = [];
const t = (x, y, txt, o = '') => s.push(`<text x='${x}' y='${y}' ${o}>${txt}</text>`);

s.push(`<svg xmlns='http://www.w3.org/2000/svg' width='${W}' height='${H}' viewBox='0 0 ${W} ${H}' ${F}>`);
s.push(`<rect width='${W}' height='${H}' fill='#ffffff'/>`);
// Title
t(30, 42, 'B1 — Rail check: voltage divider into GPIO34 (safe way to measure 5 V / 3.3 V)', "font-size='26' font-weight='700' fill='#111'");
t(30, 68, 'Wire everything with the USB cable UNPLUGGED. Nothing else on the shield. JUMP cap on V + 5V. Probe wire end stays loose until I tell you where to touch.', "font-size='15' fill='#b00020' font-weight='600'");

// Panels
const panel = (x, y, w, h, title) => {
  s.push(`<rect x='${x}' y='${y}' width='${w}' height='${h}' rx='10' fill='#f7f8fa' stroke='#c9ced6'/>`);
  t(x + 16, y + 26, title, "font-size='18' font-weight='700' fill='#1d2a44'");
};
panel(30, 82, 710, 450, '1 · Circuit diagram (schematic)');
panel(760, 82, 710, 450, '2 · ESP32 shield close-up (where the two jumpers go)');
panel(30, 552, 1440, 440, '3 · Breadboard, top view: only rows 5, 10 and 15 are used');

// ---------- 1. Schematic ----------
const sx = 200;
const zig = (x, y0, y1) => {
  const n = 8, step = (y1 - y0) / n; let p = `M${x},${y0}`;
  for (let i = 0; i < n; i++) p += ` L${x + (i % 2 ? -12 : 12)},${y0 + step * (i + 0.5)}`;
  p += ` L${x},${y1}`; return p;
};
const wire = (d, c = '#222', w = 3) => s.push(`<path d='${d}' fill='none' stroke='${c}' stroke-width='${w}' stroke-linecap='round' stroke-linejoin='round'/>`);
// probe
s.push(`<circle cx='${sx}' cy='140' r='10' fill='#fff' stroke='#6d4c41' stroke-width='3'/>`);
t(sx + 22, 136, 'PROBE wire, loose end (brown)', "font-size='15' font-weight='700' fill='#6d4c41'");
t(sx + 22, 155, 'plugged in at E5 (row 5); you touch it to TP-A / TP-B later', "font-size='13' fill='#333'");
wire(`M${sx},150 L${sx},190`);
wire(zig(sx, 190, 270));
t(sx + 26, 222, 'R1 = 1 kΩ', "font-size='16' font-weight='700'");
t(sx + 26, 241, 'bands: brown · black · red · gold', "font-size='13' fill='#333'");
t(sx + 26, 258, 'breadboard B5 ↔ B10', "font-size='13' fill='#333'");
wire(`M${sx},270 L${sx},360`);
s.push(`<circle cx='${sx}' cy='315' r='6' fill='#222'/>`);
t(sx - 16, 312, 'midpoint', "font-size='13' text-anchor='end' fill='#333'");
t(sx - 16, 328, '(row 10)', "font-size='13' text-anchor='end' fill='#333'");
wire(`M${sx},315 L420,315`, '#d4a300', 4);
s.push(`<rect x='420' y='292' width='300' height='48' rx='6' fill='#fff7d1' stroke='#d4a300' stroke-width='2'/>`);
t(432, 312, 'ESP32 GPIO34 (analog input)', "font-size='15' font-weight='700'");
t(432, 330, 'shield D34 row, S pin — RED wire from row 10', "font-size='12.5' fill='#333'");
wire(zig(sx, 360, 440));
t(sx + 26, 392, 'R2 = 2.2 kΩ', "font-size='16' font-weight='700'");
t(sx + 26, 411, 'bands: red · red · red · gold', "font-size='13' fill='#333'");
t(sx + 26, 428, 'breadboard C10 ↔ C15', "font-size='13' fill='#333'");
wire(`M${sx},440 L${sx},470`);
// ground symbol
wire(`M${sx - 22},470 L${sx + 22},470 M${sx - 14},478 L${sx + 14},478 M${sx - 6},486 L${sx + 6},486`);
t(sx + 32, 478, 'GND (row 15) — ORANGE wire → shield D34 row, G pin', "font-size='13' font-weight='600'");
// formula box
s.push(`<rect x='430' y='360' width='292' height='100' rx='6' fill='#eef4ff' stroke='#8aa6d6'/>`);
t(442, 380, 'V(GPIO34) = V(probe) × 2.2 ÷ (1 + 2.2)', "font-size='13.5' font-weight='700'");
t(442, 399, 'probe on 5 V  → 3.44 V at the pin (safe)', "font-size='13'");
t(442, 416, 'probe on 3.3 V → 2.27 V at the pin (safe)', "font-size='13'");
t(442, 433, 'probe on GND → 0 V', "font-size='13'");
t(442, 451, 'Sketch multiplies back by 3.2 ÷ 2.2', "font-size='12.5' fill='#555'");
t(46, 515, 'Why the divider: an ESP32 pin is damaged above 3.3 V. The two resistors scale any voltage up to ~4.8 V down below 3.3 V.', "font-size='12.5' fill='#555'");

// ---------- 2. Shield ----------
s.push(`<rect x='790' y='122' width='650' height='380' rx='12' fill='#1f3b6e' stroke='#0f2140' stroke-width='2'/>`);
t(806, 144, 'ESP32 expansion shield (top view)', "font-size='13' fill='#cfe0ff'");
// JUMP header
const jx = [830, 860, 890];
s.push(`<rect x='847' y='160' width='56' height='22' rx='4' fill='#e6e6e6' stroke='#111' stroke-width='1.5' opacity='0.95'/>`);
jx.forEach(x => s.push(`<rect x='${x - 6}' y='165' width='12' height='12' fill='#d9b44a' stroke='#000'/>`));
['3.3V', 'V', '5V'].forEach((l, i) => t(jx[i], 198, l, "font-size='12' fill='#fff' text-anchor='middle'"));
t(915, 176, 'JUMP: cap on V + 5V ✓', "font-size='13' fill='#9df5a8' font-weight='600'");
// header rows
const rows = ['EN', 'VP', 'VN', 'D34', 'D35', 'D32', 'D33', '…'];
const ry = i => 232 + i * 32;
const px = { S: 990, V: 1024, G: 1058 };
['S', 'V', 'G'].forEach(k => t(px[k], 222 - 6, k, "font-size='12' fill='#cfe0ff' text-anchor='middle' font-weight='700'"));
// highlights
s.push(`<rect x='972' y='${ry(1) - 13}' width='140' height='26' rx='5' fill='#ff4d4d' opacity='0.35'/>`);
s.push(`<rect x='972' y='${ry(3) - 13}' width='140' height='26' rx='5' fill='#ffd400' opacity='0.45'/>`);
rows.forEach((r, i) => {
  if (r !== '…') ['G', 'V', 'S'].forEach(k => s.push(`<rect x='${px[k] - 7}' y='${ry(i) - 7}' width='14' height='14' fill='#111' stroke='#d9b44a' stroke-width='2'/>`));
  t(1078, ry(i) + 5, r, `font-size='14' fill='#fff' font-weight='${r === 'D34' || r === 'VP' ? 700 : 400}'`);
});
// TP-A ring
s.push(`<circle cx='${px.V}' cy='${ry(1)}' r='13' fill='none' stroke='#ff3030' stroke-width='3'/>`);
// ESP32 module
s.push(`<rect x='1140' y='180' width='180' height='270' rx='6' fill='#2b2b2b' stroke='#000'/>`);
s.push(`<rect x='1160' y='200' width='140' height='110' rx='4' fill='#9aa3ad'/>`);
t(1230, 250, 'ESP32', "font-size='18' font-weight='700' text-anchor='middle' fill='#222'");
t(1230, 270, 'WROOM-32', "font-size='12' text-anchor='middle' fill='#222'");
t(1230, 360, 'DevKit board', "font-size='13' text-anchor='middle' fill='#ddd'");
s.push(`<rect x='1205' y='440' width='50' height='22' rx='4' fill='#bbb' stroke='#000'/>`);
t(1230, 480, 'USB — UNPLUGGED while wiring', "font-size='12' text-anchor='middle' fill='#ffb3b3' font-weight='600'");
// power block
s.push(`<rect x='1338' y='196' width='88' height='122' rx='5' fill='none' stroke='#7fd3ff' stroke-width='2' stroke-dasharray='5 4'/>`);
for (let c = 0; c < 2; c++) for (let r = 0; r < 4; r++) s.push(`<rect x='${1360 + c * 30 - 6}' y='${215 + r * 28 - 6}' width='12' height='12' fill='#111' stroke='#d9b44a' stroke-width='2'/>`);
t(1382, 340, '2×4 power block', "font-size='12' text-anchor='middle' fill='#7fd3ff' font-weight='700'");
t(1382, 356, '= TP-B (later)', "font-size='12' text-anchor='middle' fill='#7fd3ff'");
// legend on the shield
s.push(`<rect x='806' y='222' width='150' height='250' rx='6' fill='#0f2140' opacity='0.85'/>`);
const lg = [
  ['#ff6b6b', 'RED ring = TP-A'], ['#fff', 'middle pin (V) of the'], ['#fff', 'VP row. Expect ≈ 5 V'],
  ['#fff', ''], ['#ffd400', 'D34 row (highlighted)'], ['#ff8a80', 'S (outer) ← RED'], ['#ffc078', 'G (inner) ← ORANGE'],
  ['#fff', ''], ['#ffb3b3', 'Your shield (photo):'], ['#fff', 'S = outer column,'], ['#fff', 'G = next to the ESP32.'], ['#fff', 'V (middle) stays EMPTY.'],
];
lg.forEach(([c, l], i) => t(816, 244 + i * 19, l, `font-size='12.5' fill='${c}' font-weight='${i % 4 === 0 ? 700 : 400}'`));
// jumpers leaving the shield
const halo = (d, c) => { wire(d, '#ffffff', 8); wire(d, c, 4.5); };
halo(`M${px.G},${ry(3)} C1131,${ry(3)} 1131,${ry(3)} 1128,400 S1112,500 1100,530`, '#f08c00');
halo(`M${px.S},${ry(3)} C965,330 965,470 975,530`, '#c62828');
s.push(`<circle cx='${px.S}' cy='${ry(3)}' r='5' fill='#c62828' stroke='#fff'/>`);
s.push(`<circle cx='${px.G}' cy='${ry(3)}' r='5' fill='#f08c00' stroke='#fff'/>`);
rows.forEach((r, i) => t(1078, ry(i) + 5, r, `font-size='14' fill='#fff' stroke='#1f3b6e' stroke-width='4' paint-order='stroke' font-weight='${r === 'D34' || r === 'VP' ? 700 : 400}'`));
t(1100, 547, 'ORANGE → breadboard row 15 (GND)', "font-size='13' font-weight='700' fill='#b86200'");
t(965, 547, 'RED → breadboard row 10 (signal)', "font-size='13' font-weight='700' fill='#c62828' text-anchor='end'");

// ---------- 3. Breadboard ----------
const bx = n => 120 + (n - 1) * 58;
const letters = ['a', 'b', 'c', 'd', 'e'];
const by = L => 700 + letters.indexOf(L) * 40;
s.push(`<rect x='70' y='655' width='1190' height='225' rx='10' fill='#f1ece2' stroke='#b9ae99' stroke-width='2'/>`);
s.push(`<rect x='70' y='866' width='1190' height='10' fill='#d8cfbd'/>`);
t(665, 897, 'centre gap — the f–j side below it is not used in B1', "font-size='12' fill='#7a6e57' text-anchor='middle'");
// strip highlights
[[5, '#3cc463'], [10, '#ffd400'], [15, '#555']].forEach(([n, c]) =>
  s.push(`<rect x='${bx(n) - 17}' y='680' width='34' height='180' rx='8' fill='${c}' opacity='0.22' stroke='${c}' stroke-width='1.5'/>`));
for (let n = 1; n <= 20; n++) {
  t(bx(n), 674, n, `font-size='12' text-anchor='middle' fill='${[5, 10, 15].includes(n) ? '#000' : '#8a7f6a'}' font-weight='${[5, 10, 15].includes(n) ? 700 : 400}'`);
  letters.forEach(L => s.push(`<rect x='${bx(n) - 5}' y='${by(L) - 5}' width='10' height='10' rx='2' fill='#3b352b'/>`));
}
letters.forEach(L => t(92, by(L) + 5, L, "font-size='14' font-weight='700' text-anchor='middle' fill='#5b513f'"));
// resistor drawer
const resistor = (n0, n1, L, bands) => {
  const y = by(L), x0 = bx(n0), x1 = bx(n1), cx = (x0 + x1) / 2;
  wire(`M${x0},${y} L${x1},${y}`, '#8c8c8c', 3);
  s.push(`<circle cx='${x0}' cy='${y}' r='5' fill='#8c8c8c'/><circle cx='${x1}' cy='${y}' r='5' fill='#8c8c8c'/>`);
  s.push(`<rect x='${cx - 55}' y='${y - 12}' width='110' height='24' rx='11' fill='#e9cfa0' stroke='#8a6c3c' stroke-width='1.5'/>`);
  bands.forEach((c, i) => s.push(`<rect x='${cx - 38 + i * 18 + (i === 3 ? 14 : 0)}' y='${y - 12}' width='9' height='24' fill='${c}'/>`));
  return cx;
};
const r1 = resistor(5, 10, 'b', ['#7a4a1d', '#111', '#d22', '#c9a227']);
const r2 = resistor(10, 15, 'c', ['#d22', '#d22', '#d22', '#c9a227']);
// labels
wire(`M${r1},${by('b') - 13} L${r1},630`, '#8a6c3c', 1.5);
t(r1, 624, 'R1 1 kΩ  (brown-black-red-gold):  B5 → B10', "font-size='14' font-weight='700' text-anchor='middle'");
wire(`M${r2 + 40},${by('c') + 13} L${r2 + 40},${by('e') + 2} M${r2 + 40},885 L${r2 + 40},930`, '#8a6c3c', 1.5);
t(r2 + 40, 946, 'R2 2.2 kΩ  (red-red-red-gold):  C10 → C15', "font-size='14' font-weight='700' text-anchor='middle'");
// jumpers on breadboard
s.push(`<circle cx='${bx(10)}' cy='${by('a')}' r='6' fill='#c62828'/>`);
wire(`M${bx(10)},${by('a')} L${bx(10)},592 L975,592`, '#c62828', 4.5);
t(bx(10) + 12, 586, 'RED jumper: row 10 → shield D34 row, S pin (GPIO34)', "font-size='13.5' font-weight='700' fill='#c62828'");
s.push(`<circle cx='${bx(15)}' cy='${by('a')}' r='6' fill='#f08c00'/>`);
wire(`M${bx(15)},${by('a')} L${bx(15)},636 L1100,636`, '#f08c00', 4.5);
t(bx(15) + 50, 630, 'ORANGE jumper: row 15 → shield D34 row, G pin (GND)', "font-size='13.5' font-weight='700' fill='#b86200'");
// probe
s.push(`<circle cx='${bx(5)}' cy='${by('e')}' r='6' fill='#6d4c41'/>`);
wire(`M${bx(5)},${by('e')} L${bx(5)},930 C${bx(5)},960 ${bx(5) - 40},965 ${bx(5) - 80},955`, '#6d4c41', 4.5);
s.push(`<rect x='${bx(5) - 104}' y='946' width='26' height='16' rx='3' fill='#6d4c41'/>`);
t(bx(5) + 14, 940, 'PROBE jumper (brown): row 5 → loose end', "font-size='13.5' font-weight='700' fill='#6d4c41'");
t(bx(5) + 14, 958, 'Touch nothing with it until I say "touch TP-A".', "font-size='12.5' fill='#6d4c41'");
// redraw key row numbers on top of wires
[10, 15].forEach(n => t(bx(n), 674, n, "font-size='13' text-anchor='middle' font-weight='700' fill='#000' stroke='#f1ece2' stroke-width='5' paint-order='stroke'"));
// strip notes
t(bx(5), 975, '', '');
// right side notes
s.push(`<rect x='1275' y='655' width='180' height='225' rx='8' fill='#fff' stroke='#c9ced6'/>`);
const nt = ['How a breadboard joins holes', '', 'In one numbered row,', 'holes a b c d e are joined', 'by one metal strip.', '', 'Different rows are NOT', 'joined.', '', 'Rows 5, 10, 15 (tinted)', 'must hold nothing else.'];
nt.forEach((l, i) => t(1287, 678 + i * 18, l, `font-size='12.5' fill='#333' font-weight='${i === 0 ? 700 : 400}'`));
t(bx(5), 980, '', '');
// row meaning tags
t(1275, 905, 'row 5 = probe + R1', "font-size='12.5' fill='#6d4c41' font-weight='700'");
t(1275, 923, 'row 10 = R1 + R2 + red', "font-size='12.5' fill='#c62828' font-weight='700'");
t(1275, 941, 'row 15 = R2 + orange (GND)', "font-size='12.5' fill='#b86200' font-weight='700'");

// ---------- bottom: checklist + table ----------
s.push(`<rect x='30' y='1006' width='880' height='160' rx='10' fill='#fff4f4' stroke='#e3a3a3'/>`);
t(46, 1032, 'Pre-power checklist (reply "B1 wired, checklist OK" + a photo)', "font-size='16' font-weight='700' fill='#8a0016'");
['☐ USB unplugged the whole time you were wiring.',
  '☐ Nothing else plugged into the shield (no servo, sensors, buzzer, display).',
  '☐ 1 kΩ (brown-black-red) is between rows 5 and 10; 2.2 kΩ (red-red-red) between rows 10 and 15. Not swapped.',
  '☐ Red on the D34 row S pin (outer), orange on the D34 row G pin (inner). Middle V pin EMPTY.',
  '☐ Brown probe end is loose and not touching any metal. JUMP cap still on V + 5V.'
].forEach((l, i) => t(52, 1058 + i * 22, l, "font-size='14' fill='#222'"));
s.push(`<rect x='930' y='1006' width='540' height='160' rx='10' fill='#f7f8fa' stroke='#c9ced6'/>`);
t(946, 1032, 'Resistor colour code (4-band)', "font-size='16' font-weight='700'");
const cc = [['#7a4a1d', 'brown = 1'], ['#111', 'black = 0'], ['#d22', 'red = 2 (or ×100 as 3rd band)'], ['#c9a227', 'gold = ±5% tolerance']];
cc.forEach(([c, l], i) => { s.push(`<rect x='948' y='${1046 + i * 22}' width='16' height='14' fill='${c}'/>`); t(972, 1058 + i * 22, l, "font-size='13.5'"); });
t(1230, 1058, '1 kΩ: 1, 0, ×100', "font-size='13.5' font-weight='700'");
t(1230, 1080, '2.2 kΩ: 2, 2, ×100', "font-size='13.5' font-weight='700'");
t(1230, 1102, 'Read from the end', "font-size='12.5' fill='#555'");
t(1230, 1118, 'away from the gold band.', "font-size='12.5' fill='#555'");
t(946, 1150, 'Not sure? A multimeter on Ω mode reads ~1.0 k and ~2.2 k.', "font-size='12.5' fill='#555'");

s.push('</svg>');
fs.writeFileSync(out, s.join('\n'), 'utf8');
console.log('wrote', out);
