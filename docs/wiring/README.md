# Wiring diagrams

One image per hardware step: a schematic, a shield close-up and a breadboard view.

| Step | Image |
|---|---|
| B1 rail check (divider into GPIO34) | [B1_rail_check.png](B1_rail_check.png) ([svg](B1_rail_check.svg)) |
| Full final circuit (all modules) | [full_circuit.png](full_circuit.png) ([svg](full_circuit.svg)) |

The images are generated from `src/gen_<step>.cjs` (plain Node, no deps):
`node docs/wiring/src/gen_b1.cjs docs/wiring/B1_rail_check.svg`.
The PNG is rendered with `src/render_svg.cjs` (needs `playwright-core` and Microsoft Edge; not a project dependency).
