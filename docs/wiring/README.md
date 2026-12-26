# Wiring diagrams

One image per hardware step: a schematic, a shield close-up and a breadboard view.

| Step | Image |
|---|---|
| B1 rail check (divider into GPIO34) | [B1_rail_check.png](B1_rail_check.png) ([svg](B1_rail_check.svg)) |
| Full final circuit (all modules) | [full_circuit.png](full_circuit.png) ([svg](full_circuit.svg)) |

The images are generated from `src/gen_<step>.cjs` (plain Node, no deps):
`node docs/wiring/src/gen_b1.cjs docs/wiring/B1_rail_check.svg`.
The PNG is rendered with `src/render_svg.cjs` (needs `playwright-core` and Microsoft Edge; not a project dependency).

## Model layout (thermocol board)

- [model_layout.png](model_layout.png) ([SVG](model_layout.svg)): plan view of the 60 × 45 cm board, gate and slot sections, control-room detail, wire-run check (all runs ≤ 15.4 cm for 20 cm jumpers), build sheet. Regenerate: `node src/gen_layout.cjs model_layout.svg`, then render the PNG as above.
- Proposed change from context.md §4.7: ultrasonic sensors face the car nose from the control-room wall (2 cm high) instead of hanging 15 cm overhead. Awaiting user confirmation.
