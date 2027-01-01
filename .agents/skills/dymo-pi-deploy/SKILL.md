---
name: dymo-pi-deploy
description: Cross-build, deploy and run the DYMO LabelWriter server on a Raspberry Pi Zero 2 W (Linux arm64), including sysroot setup, USB permissions, service lifecycle and verification. Use when deploying to a Pi or debugging ARM64 host issues.
---

# DYMO Pi Zero 2 W deploy

The Pi Zero 2 W runs a Cortex-A53 (ARMv8.0-A). Blood's default arm64 release
target is ARMv8.2-A, so cross-build with `BLOOD_CPU=generic` and a 64-bit
Raspberry Pi OS (`aarch64`).

## Cross-build

```sh
blood check
blood test
BLOOD_CPU=generic blood build --target linux-arm64 -o dymo-server-arm64
file dymo-server-arm64   # ELF 64-bit LSB, ARM aarch64
```

If Clang cannot find an aarch64 sysroot with glibc + `libusb-1.0`, create a
clang wrapper that supplies `--target=aarch64-linux-gnu --sysroot=<dir>` and run:

```sh
BLOOD_CPU=generic BLOOD_CC=/path/to/aarch64-clang-wrapper \
  blood build --target linux-arm64 -o dymo-server-arm64
```

Copy the binary and the static `web/` directory (never `data/` or secrets):

```sh
scp dymo-server-arm64 ubuntu@<pi>:/home/ubuntu/dymo-server
scp -r web ubuntu@<pi>:/home/ubuntu/web
```

## Host prerequisites on the Pi

```sh
sudo apt-get update
sudo apt-get install -y libusb-1.0-0
```

The printer is `0922:0028`, `0922:0029` or `0922:002a`. Grant access via udev,
or add the service user to `lp` (log out/in after group changes):

```sh
echo 'SUBSYSTEM=="usb", ATTR{idVendor}=="0922", MODE="0666"' | \
  sudo tee /etc/udev/rules.d/91-dymo.rules
sudo udevadm control --reload-rules && sudo udevadm trigger
```

Do not add a user to `wheel` just for printer access; that is admin privilege,
not USB permission. On Ubuntu the admin group is usually `sudo`, on Arch
`wheel`.

## Run and verify

```sh
cd /home/ubuntu
mkdir -p data
DYMO_PORT=8080 DYMO_DATA_DIR="$PWD/data" DYMO_WEB_DIR="$PWD/web" \
  ./dymo-server >server.log 2>&1 &
curl -s http://127.0.0.1:8080/api/config
curl -s http://127.0.0.1:8080/api/printer/status
```

For LAN access set `DYMO_BIND=any`. `DYMO_API_TOKEN` is optional; when set, all
`/api/*` calls require `Authorization: Bearer <token>`. Binding LAN without a
token logs a `dymo.server` `lan_without_auth` warning and is unauthenticated.
Use a systemd unit or similar service manager for unattended start; verify with
`systemctl status`, the JSON status endpoint and `/tmp`/service logs.

## Safety

- **Never send `ESC U` (SKU query) by default** — it can hang USB until power
  cycle. Use the GUI/status endpoint; only `dymo.main -- status --sku` sends it
  explicitly.
- Do not print a real label unless the user asked; use mock/test paths first.
- Do not connect to a user's Pi over SSH without explicit permission. Deploy
  with the user's approved host/credentials only.
- Keep binaries, `data/`, logs with device info and tokens out of git.
- If the printer disappears on standby, wake it physically; check `lsusb`,
  `/dev/bus/usb/*` permissions and `dymo.usb` debug logs.

## Related

- `dymo-labelwriter` — full architecture, protocol invariants and debugging.
- `dymo-ui-qa` — verify the web UI before deploying.
