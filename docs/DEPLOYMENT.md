# Deployment guide (VPS, PM2)

Audience: an AI agent (or a person) working in a shell on the VPS. Follow the steps in order. Each step has a check: do not go on until the check passes.

---

## 1. Overview: what runs where

The system has three parts.

| Where | Code | What it does |
|---|---|---|
| **VPS** (this machine) | `server/` + `client/` (built) | Node/Express API, Socket.io live updates, booking rules, QR signing and checking, admin API. Serves the built React app (driver site, kiosk, admin) on the same port. The only part that talks to MongoDB Atlas. **One PM2 process.** |
| **Laptop at the gate** | `bridge/` (Python) | Reads QR codes from a webcam. Talks to the ESP32 over USB serial. Connects to the VPS with Socket.io using `GATEWAY_TOKEN`. Also opens the kiosk page in a browser. |
| **ESP32 on the model** | `firmware/main/` | Gate servo, 2 IR sensors, 2 ultrasonic slot sensors, buzzer. Runs gate safety locally. Keeps the gate closed if the bridge is silent for 15 s. |

```
Phone / admin browser ──http(s)──┐
                                 ▼
              VPS: Node server + React build (PM2, port <PORT>) ──► MongoDB Atlas
                                 ▲
                 Socket.io over the internet (GATEWAY_TOKEN)
                                 │
Laptop: bridge.py ◄── webcam (QR scans)
        │  + kiosk browser tab  http://<VPS>/kiosk
        │ USB serial
        ▼
ESP32 ──► servo, IR × 2, ultrasonic × 2, buzzer
```

How it is deployed:
- The code goes to GitHub and is cloned on the VPS. **Only `server/` and `client/` are used on the VPS.** `bridge/` and `firmware/` are not run here.
- `client` is built into `client/dist`. In production, Express serves that folder: one port serves the pages, the API (`/api`) and the live updates (`/socket.io`).
- Secrets live only in `server/.env` on the VPS. They are never in git.

**Port:** this guide writes `<PORT>` everywhere. The VPS runs other projects, so **do not assume 3000**: pick a free port in step 5a, write it in `server/.env` as `PORT=`, and use the same number in every command and URL below. (3000 is only the app's default when `PORT` is not set.)

URLs once it is running:

| Page | URL |
|---|---|
| Driver site | `http://<VPS-IP>:<PORT>/` |
| Kiosk | `http://<VPS-IP>:<PORT>/kiosk` |
| Admin | `http://<VPS-IP>:<PORT>/admin` |
| Health check | `http://<VPS-IP>:<PORT>/api/health` |

---

## 2. Rules for the agent

1. **Never print, log, commit or echo secrets.** That covers the values in `server/.env`: `MONGODB_URI`, `QR_SECRET`, `GATEWAY_TOKEN`, `ADMIN_KEY`. When you check them, print only the variable names or `set`/`missing`.
2. **Never commit or push from the VPS.** The VPS only pulls.
3. **Ask the human before you:**
   - install system packages, or anything global (`npm -g`, `apt`)
   - change firewall rules
   - edit nginx
   - reboot
   - delete files outside the project folder
4. Do not run the test suite on the VPS against the real database. Tests use `parking_test`, and they are run on the laptop.
5. Do not change application code on the VPS. If something needs a code fix, report it. The fix is made on the laptop, pushed, and pulled here.
6. If a step fails, stop. Show the error output (without secrets) and say what you think is wrong.

---

## 3. Requirements

| Need | Check | Expected |
|---|---|---|
| Node 22.13 or newer | `node -v` | `v22.13.x` or newer |
| npm | `npm -v` | any recent version |
| git | `git --version` | any |
| PM2 | `pm2 -v` | a version number. If missing, ask the human, then run `npm install -g pm2` |
| Outbound internet | `curl -sI https://github.com` | HTTP 200 or 301 |

From the human you need:
- the GitHub repo URL
- the Atlas connection string
- three new random secrets, or permission to generate them (step 5)
- the VPS public IP

---

## 4. Get the code

```bash
cd ~
git clone <GITHUB_REPO_URL> smartpark
cd smartpark
git log --oneline -1
```

Check: the folder contains `server/`, `client/` and `package.json`.

---

## 5. Configure secrets: `server/.env`

### 5a. Choose a free port

Other projects on this VPS may already use common ports (3000, 5000, 8080…). List the ports in use:

```bash
sudo ss -ltnp          # or without sudo: ss -ltn
pm2 list               # other PM2 apps (check their PORT settings too)
```

Pick a port that is **not** in the list, for example `3100`:

```bash
ss -ltn | grep -q ':3100 ' && echo "3100 BUSY, pick another" || echo "3100 free"
```

Use that number as `<PORT>` in everything below, and tell the human which one you chose. If nginx is used (step 9), the port only has to be free locally: users reach the site on 80/443.

### 5b. Create the file

```bash
cp server/.env.example server/.env
chmod 600 server/.env
```

To generate each secret (run it 3 times, one per value; do not print the results into shared logs):

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Edit `server/.env` so it contains:

```
NODE_ENV=production
PORT=<PORT>                        # a FREE port chosen in step 5a (not hardcoded)
MONGODB_URI=<Atlas URI from the human; the database name in the path, e.g. /parking_dev or /parking>
QR_SECRET=<random 64 hex>
GATEWAY_TOKEN=<random 64 hex>      # the laptop's bridge\.env must use the SAME value
ADMIN_KEY=<random 64 hex>          # give it to the human privately; used for the admin page and kiosk unlock
RATE_PER_HOUR=100
CORS_ORIGINS=http://<VPS-IP>:<PORT>  # exact origin(s) users open, comma-separated
TIME_ZONE=Asia/Kolkata
# TRUST_PROXY=1                    # set only if nginx runs in front (step 9)
# ENABLE_SIMULATOR=true            # only if the human wants the admin simulator in production (default off)
```

Check (this prints only names, no values):

```bash
for k in NODE_ENV PORT MONGODB_URI QR_SECRET GATEWAY_TOKEN ADMIN_KEY CORS_ORIGINS; do
  grep -q "^$k=." server/.env && echo "$k set" || echo "$k MISSING"; done
```

All seven must say `set`.

**Atlas:** the VPS public IP must be on the Atlas Network Access list. The human adds it in the Atlas website. Without it, the server cannot connect to the database.

---

## 6. Install and build

```bash
cd ~/smartpark
npm --prefix client ci             # full install: the build needs vite (a dev dependency)
npm --prefix client run build      # creates client/dist
npm --prefix server ci --omit=dev  # runtime dependencies only
```

Check: `ls client/dist/index.html` exists, and `npm` reported no errors (warnings are fine).

---

## 7. Start with PM2

PM2 must start the server **from `server/`**, because the server loads `server/.env` from its working directory.

```bash
cd ~/smartpark/server
pm2 start src/index.js --name smartpark --time
pm2 save
pm2 startup        # prints one command; ask the human before running it (it uses sudo)
```

Checks:

```bash
pm2 status                                   # smartpark: online, restarts not climbing
curl -s http://localhost:<PORT>/api/health     # {"ok":true,"db":"connected","dbName":"..."}
curl -sI http://localhost:<PORT>/ | head -1    # HTTP/1.1 200 OK (React app served)
pm2 logs smartpark --lines 30 --nostream     # "[db] connected", "[http] listening ... (production, ...)"
```

The log line should say `production` and must not say `simulator on`, unless `ENABLE_SIMULATOR=true` was asked for.

If `db` is not `connected`:
- the VPS IP is missing from the Atlas list, or
- `MONGODB_URI` is wrong.

Report which one. Do not print the URI.

---

## 8. Open it to the outside

Ask the human first. With `ufw`:

```bash
sudo ufw allow 22/tcp     # keep SSH open first
sudo ufw allow <PORT>/tcp   # or 80/443 if nginx is used (step 9)
sudo ufw status
```

Check from outside (the human's phone or laptop): `http://<VPS-IP>:<PORT>/api/health` returns `"ok":true`.

---

## 9. Optional: nginx in front, with HTTPS

Do this only if the human asks for it. You need a domain or subdomain for a normal Let's Encrypt certificate.

```nginx
server {
    listen 80;
    server_name <domain>;
    location / {
        proxy_pass http://127.0.0.1:<PORT>;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;     # Socket.io WebSocket
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

Then:
1. Run `sudo certbot --nginx -d <domain>`.
2. In `server/.env`, set `TRUST_PROXY=1` and `CORS_ORIGINS=https://<domain>`.
3. Run `pm2 restart smartpark`.
4. Close port <PORT> in ufw and allow 80/443 instead.

---

## 10. Connect the gate laptop (done on the laptop, not here)

Tell the human to set these in `bridge\.env` on the laptop:

```
SERVER_URL=http://<VPS-IP>:<PORT>      # or https://<domain>
GATEWAY_TOKEN=<same value as on the VPS>
```

Then on the laptop: `bridge\venv\Scripts\python.exe bridge\bridge.py`.

Check on the VPS: `pm2 logs smartpark` shows `gateway BRIDGE_CONNECTED`. On the kiosk page, the Bridge pill turns green, and the Gate controller pill turns green once the ESP32 is plugged in.

---

## 11. Update after a new `git push`

```bash
cd ~/smartpark
git pull
npm --prefix client ci && npm --prefix client run build
npm --prefix server ci --omit=dev
pm2 restart smartpark
curl -s http://localhost:<PORT>/api/health
```

---

## 12. Day-to-day commands

| Task | Command |
|---|---|
| Status | `pm2 status` |
| Live logs | `pm2 logs smartpark` |
| Restart | `pm2 restart smartpark` |
| Stop | `pm2 stop smartpark` |
| Reset demo data (deletes ALL bookings and events in the configured DB; ask first) | `cd ~/smartpark/server && npm run seed -- --reset`, then `pm2 restart smartpark` |

## 13. Troubleshooting

| Symptom | Likely cause |
|---|---|
| `Missing required environment variable` in the logs | `server/.env` is missing a value, or PM2 was not started from `server/` |
| health shows `db` not connected | the VPS IP is not on the Atlas list, or the URI is wrong |
| The page loads, but bookings fail with a CORS error | `CORS_ORIGINS` doesn't exactly match the browser address (scheme, IP or domain, port) |
| The kiosk shows "Gate offline", the Bridge pill is red | the laptop bridge isn't running, `SERVER_URL` is wrong, or `GATEWAY_TOKEN` differs |
| The Bridge pill is green, but Gate controller is red | the ESP32 is unplugged from the laptop, or the Arduino Serial Monitor is holding the port |
| A QR pass made earlier says invalid | it was made by a different server (a different `QR_SECRET`). Book again on this server |
| The page is blank on a deep link, e.g. `/kiosk` | `client/dist` is missing: rebuild (step 6) and restart |
