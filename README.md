# Smart Car Parking System (QR + IoT prototype)

A 2-slot smart parking prototype for a B.Tech ENTC final-year project: online booking with mock payment, a QR gate pass, a QR-scanning servo gate with anti-tailgating, ultrasonic slot occupancy with wrong-slot detection, a voice kiosk and an admin dashboard.

| Folder | What it is |
|---|---|
| `server/` | Node.js + Express + Socket.io + MongoDB (Mongoose) backend |
| `client/` | React (Vite) app: `/` driver, `/kiosk` gate kiosk, `/admin` dashboard |
| `bridge/` | Python bridge on the laptop: USB serial to the ESP32 + webcam QR scanning |
| `firmware/` | ESP32 Arduino sketches (`bench_test/`, `main/`) |
| `tools/` | Helper scripts (end-to-end simulator, QR tools) |
| `docs/` | Runbook, progress log, environment and wiring notes |

- How to run it: [docs/RUNBOOK.md](docs/RUNBOOK.md)
- Full specification: [context.md](context.md)

Requires Node.js 22.13+ and Python 3.10+. Secrets go in `server/.env` and `bridge/.env` (copy the `.env.example` files); they are never committed.
