# Pi setup guide: agridex-demo

**Printable version with diagrams:** [agridex-demo-pi-setup.pdf](agridex-demo-pi-setup.pdf) (same steps).

How to get the demo from GitHub onto the Raspberry Pi, give the Pi internet through the USB WiFi
adapter, install what it needs, and let anyone who joins the Pi's WiFi watch the demo live on
their phone.

```
 phone ──WiFi──► wlan0 (Pi's hotspot, 10.42.0.1) ──► nginx :80 ──► the page
                                                         └── /api ──► demo backend :3002 ◄── Mosquitto ◄── seed + GPS readers

 wlan1 (USB WiFi adapter) ──► home / campus WiFi ──► internet   (for the Pi only: GitHub, packages)
```

- **wlan0** (built-in WiFi) keeps broadcasting the hotspot. Phones join it.
- **wlan1** (USB adapter) gives the Pi itself internet. Phones don't use it; the demo needs no
  internet once installed.
- **Pop-up:** a phone that joins the hotspot shows "Sign in to network" and opens the demo.

Commands assume the repo is cloned to `~/agridex-demo` and the hotspot address is `10.42.0.1`
(NetworkManager's default). Step 4 shows how to check yours.

---

## 1. Internet through the USB adapter (wlan1)

```bash
nmcli device                                          # the adapter should show as wlan1
sudo nmcli device wifi connect "Home WiFi" password "..." ifname wlan1
sudo nmcli connection modify "Home WiFi" connection.interface-name wlan1 connection.autoconnect yes
ping -c3 github.com
```

- `ifname wlan1` + `interface-name wlan1`: this network always uses the adapter, never the
  hotspot's chip, and reconnects at boot.
- The hotspot on wlan0 keeps running.
- Networks with a browser login or eduroam are hard; a phone's hotspot is the easy fallback.

## 2. Get the code from GitHub

```bash
cd ~
git clone https://github.com/agridex-dev/agridex-demo.git
```

If the repo is private, use your GitHub username and a **read-only fine-grained token**
(GitHub → Settings → Developer settings) as the password.

**Updating later** (after a pull request is merged):

```bash
cd ~/agridex-demo
git pull --ff-only                      # only moves forward to GitHub's main; never edit code on the Pi
cd backend && npm ci --omit=dev && cd ..
cd frontend && npm ci && npm run build && cd ..
sudo rm -rf /var/www/agridex-demo && sudo cp -r frontend/dist /var/www/agridex-demo
sudo systemctl restart agridex-demo-backend agridex-demo-seed agridex-demo-gps
```

## 3. Install what the demo needs

```bash
sudo apt update
sudo apt install -y git curl nginx mosquitto nftables

# Node 22: the backend needs 22.9+ (`--env-file-if-exists`); Pi OS's own nodejs is too old
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo bash -
sudo apt install -y nodejs
node -v

# uv runs the Python readers
curl -LsSf https://astral.sh/uv/install.sh | sh

# Backend and page
cd ~/agridex-demo/backend && npm ci --omit=dev && cp -n .env.example .env
cd ~/agridex-demo/frontend && npm ci && npm run build
sudo cp -r ~/agridex-demo/frontend/dist /var/www/agridex-demo   # nginx can't read your home folder

# Download the readers' packages now, so they run without internet later
cd ~/agridex-demo
~/.local/bin/uv run --python 3.11 workers/seed_reader.py --help
~/.local/bin/uv run --python 3.11 workers/gps_reader.py --help
```

- **Mosquitto** (the MQTT broker) starts at boot by itself and only listens on the Pi.
- **GPS serial port** (once, then reboot): `sudo raspi-config nonint do_serial_cons 1`,
  `sudo raspi-config nonint do_serial_hw 0`, and add `dtoverlay=disable-bt` to
  `/boot/firmware/config.txt`. Details in the main README, "GPS on the Pi".

### Start everything at boot (systemd)

Each program becomes a service: it starts at boot and restarts if it crashes. Run these as your
normal user (`$USER` and `$HOME` fill themselves in).

```bash
sudo tee /etc/systemd/system/agridex-demo-backend.service >/dev/null <<EOF
[Unit]
Description=Agridex demo backend (port 3002)
After=network.target mosquitto.service

[Service]
User=$USER
WorkingDirectory=$HOME/agridex-demo/backend
Environment=NODE_ENV=production
ExecStart=/usr/bin/node --env-file-if-exists=.env src/server.js
Restart=always
RestartSec=2

[Install]
WantedBy=multi-user.target
EOF

sudo tee /etc/systemd/system/agridex-demo-seed.service >/dev/null <<EOF
[Unit]
Description=Agridex demo seed reader (GPIO 17 -> MQTT)
After=mosquitto.service

[Service]
User=$USER
SupplementaryGroups=gpio
WorkingDirectory=$HOME/agridex-demo
Environment=SEED_PINS=17:1 UV_OFFLINE=1
ExecStart=$HOME/.local/bin/uv run --python 3.11 workers/seed_reader.py --echo
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
EOF

sudo tee /etc/systemd/system/agridex-demo-gps.service >/dev/null <<EOF
[Unit]
Description=Agridex demo GPS reader (serial -> MQTT)
After=mosquitto.service

[Service]
User=$USER
SupplementaryGroups=dialout
WorkingDirectory=$HOME/agridex-demo
Environment=GPS_SERIAL_PORT=/dev/serial0 UV_OFFLINE=1
ExecStart=$HOME/.local/bin/uv run --python 3.11 workers/gps_reader.py
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
EOF

sudo systemctl daemon-reload
sudo systemctl enable --now agridex-demo-backend agridex-demo-seed agridex-demo-gps
```

- `UV_OFFLINE=1`: the readers use only the packages downloaded above; no internet at the expo.
- `--echo`: every seed shows in the log: `journalctl -u agridex-demo-seed -f`.
- Different pin or more rows: change `SEED_PINS` (e.g. `17:1,27:2`), then
  `sudo systemctl daemon-reload && sudo systemctl restart agridex-demo-seed`.

## 4. Phones see the demo live

### Find the hotspot's details

```bash
nmcli -f NAME,TYPE,DEVICE connection show
nmcli -g 802-11-wireless.mode,ipv4.method,ipv4.addresses connection show "<hotspot name>"
```

Expect `ap`, `shared`, and an address (empty = `10.42.0.1`). If it's different, use your address
in place of `10.42.0.1` below.

### nginx: the page on port 80, `/api` to the backend

```bash
sudo tee /etc/nginx/sites-available/agridex-demo >/dev/null <<'EOF'
server {
    listen 80 default_server;
    server_name _;
    root /var/www/agridex-demo;
    index index.html;

    # Pop-up: on the hotspot, any other address redirects to the demo
    set $captive "";
    if ($server_addr = "10.42.0.1") { set $captive "ap"; }
    if ($host != "10.42.0.1") { set $captive "${captive}-other"; }
    if ($captive = "ap-other") { return 302 http://10.42.0.1/; }

    location /api/ {
        proxy_pass http://127.0.0.1:3002;
        proxy_http_version 1.1;
        proxy_set_header Connection "";
        proxy_buffering off;          # live push: pass each update straight through
        proxy_read_timeout 1h;        # keep the live stream open
    }

    location / {
        try_files $uri $uri/ /index.html;
    }
}
EOF
sudo ln -sf /etc/nginx/sites-available/agridex-demo /etc/nginx/sites-enabled/
sudo rm -f /etc/nginx/sites-enabled/default
sudo nginx -t && sudo systemctl reload nginx
```

- `proxy_buffering off` matters: without it nginx collects the live updates and the number on
  phones lags or freezes.
- The `$server_addr` check limits the redirect to the hotspot, so a laptop on the home network
  can still open the Pi's other address.

### The pop-up (captive portal)

Two pieces: every name a phone looks up answers with the Pi, and phones get no internet through
the Pi. A phone that finds "no internet" and lands on a redirect shows "Sign in to network".

```bash
# 1. DNS: NetworkManager's hotspot reads extra settings from this folder
sudo mkdir -p /etc/NetworkManager/dnsmasq-shared.d
echo 'address=/#/10.42.0.1' | sudo tee /etc/NetworkManager/dnsmasq-shared.d/agridex-captive.conf

# 2. Firewall: nothing from the hotspot (wlan0) is passed on to the internet
sudo tee /etc/nftables.conf >/dev/null <<'EOF'
#!/usr/sbin/nft -f
flush ruleset
table inet agridex_captive {
    chain forward {
        type filter hook forward priority -10; policy accept;
        iifname "wlan0" drop
    }
}
EOF
sudo systemctl enable --now nftables

# Restart the hotspot so it picks up the DNS setting (connected phones drop for a moment)
sudo nmcli connection up "<hotspot name>"
```

- `/etc/nftables.conf` replaces the whole firewall file. On a fresh Pi OS it's empty; if
  someone added rules there, add the `table` block to it instead.
- If phones should get internet after all: delete `agridex-captive.conf`, remove the `table`
  block, `sudo systemctl restart nftables`, then `sudo nmcli connection up "<hotspot name>"`.

### Try it

1. Join the hotspot on a phone. iPhone: the demo opens by itself. Android: tap
   "Sign in to Wi-Fi network".
2. No pop-up? Open `http://10.42.0.1` (or any address).
3. Drop two seeds: the number jumps to 2, then back to 0 three seconds later.

Phones may say "No internet" for this network: that's expected; stay connected. Turning off
mobile data stops some Android phones from switching away.

## If something isn't working

```bash
systemctl status agridex-demo-backend agridex-demo-seed agridex-demo-gps nginx mosquitto
journalctl -u agridex-demo-seed -f       # prints "row 1: 2 seeds" when seeds drop
curl -s http://127.0.0.1/api/live        # the demo's data through nginx
cat /dev/serial0                         # GPS sentences ($GN..., $GP...) after the reboot
```

| Symptom | Likely cause |
|---|---|
| Page loads, number never moves | Seed service not running, wiring, or `SEED_PINS` |
| Number moves on the Pi, frozen on phones | `proxy_buffering off` missing in nginx |
| No pop-up | Phone-dependent; `http://10.42.0.1` still works. Check `agridex-captive.conf` and restart the hotspot |
| GPS: no fix indoors | Needs an external active antenna on the HAT; seeds still count without it |
