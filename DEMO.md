# Demo Guide: Remote iPhone in T3 Code

Run a coding agent in T3 Code that drives a real iPhone over USB or Wi-Fi (via [`iphone-control`](https://github.com/Derrors/iphone-control)) while streaming the live phone screen beside your thread in the **Remote iPhone** side panel, with agent taps, long-presses, and swipes overlaid in real time.

> **Safety reminder:** `iphone-control` drives a real phone. Keep tool confirmation enabled before any action that pays, deletes, sends messages, or changes account settings. Never commit tokens, UDIDs, passcodes, or real device IPs.

---

## 1. Install & Build `iphone-control`

### Option A: Official release installer (macOS or Linux)

```bash
# macOS / Linux (signed installer)
curl -fsSLo iphone-control-install.sh https://github.com/Derrors/iphone-control/releases/latest/download/install.sh
sh iphone-control-install.sh

# Or Homebrew (macOS / Linux)
brew install derrors/tap/iphone-control && brew services start iphone-control
```

### Option B: Build from source (requires Rust toolchain + `usbmuxd` on Linux)

```bash
git clone https://github.com/Derrors/iphone-control.git
cd iphone-control
cargo build --release --bin iphone-control
# Binary is at: ./target/release/iphone-control
```

On Debian/Ubuntu Linux, ensure `usbmuxd` is installed for initial USB pairing:

```bash
sudo apt install usbmuxd
```

---

## 2. Pair & Connect Your iPhone (USB → Wi-Fi)

1. Plug your iPhone (**iOS 27+ recommended** — native accessibility + CoreDevice HID + ~60 fps hardware HEVC, no Mac, no Xcode, no Apple ID required) into the host machine with a data USB cable.
2. Run the guided setup once:
   ```bash
   iphone-control
   ```
   Follow the prompts on the phone (**Trust This Computer**, enable **Developer Mode**).
3. Enable wireless Wi-Fi control (optional, recommended for demos):
   ```bash
   iphone-control wifi on
   ```
   Unplug the USB cable — the daemon stays connected over Wi-Fi within seconds.
4. Verify the daemon and device are ready:
   ```bash
   iphone-control status
   iphone-control doctor
   ```
5. _(Optional, recommended if your browser cannot decode HEVC — e.g. Firefox or Linux Chrome without HW HEVC — or if T3 Code runs on a different machine than the iPhone host)_ Start the viewer for H.264 transcoding and LAN streaming:
   ```bash
   # Local host (for H.264 fallback alongside HEVC):
   iphone-control viewer
   # Or expose over LAN HTTPS for a remote T3 server:
   iphone-control viewer --lan
   # Print the bearer login token:
   iphone-control viewer token
   ```

---

## 3. Build & Run This T3 Code Fork

```bash
git clone https://github.com/<your-fork>/t3code.git
cd t3code
git checkout feat/iphone-control
pnpm install --frozen-lockfile
```

### Run in development mode

```bash
pnpm run dev
```

### Or build & run the production bundle

```bash
pnpm run build
pnpm run start
```

---

## 4. Enable Remote iPhone in T3 Code

1. Open T3 Code in your browser and go to **Settings → Devices**.
2. Scroll to the **Remote iPhone** section:
   - Toggle **Enable Remote iPhone** on.
   - **Binary path:** leave blank to use `iphone-control` from `PATH`, or enter your custom path (e.g. `/path/to/iphone-control/target/release/iphone-control`).
   - **Connection mode:**
     - **Local daemon** (default): T3 connects directly to `iphone-control daemon`'s Unix socket (`ctl.sock`) for ~60 fps iOS 27+ HEVC streaming and spawns `iphone-control mcp` over stdio for agents.
     - **Remote viewer:** enter your viewer URL (e.g. `https://<iphone-host>:8200`) and paste the token from `iphone-control viewer token` (stored in T3's server secret store and redacted from clients).
   - **Device address or UDID:** optional placeholder `<iphone-ip>` or specific UDID when multiple devices are attached.
   - Click **Save**.
3. Open any thread, open the right-hand panel, and select **Remote iPhone** (or press **`I`** in the surface launcher).
   - _No physical phone handy?_ Click **Try Simulated Preview** (or **Simulate** in the panel header) to inspect the live 30 fps mock iPhone feed and test **Demo tap** / **Demo swipe** overlays immediately.

---

## 5. 30-Second Video Demo Script

1. **Setup on screen (0:00–0:05):** Open a T3 Code thread on the left and the **Remote iPhone** side panel on the right showing your live iPhone Home Screen (`HEVC · ~60 fps` badge in the header).
2. **Prompt the agent (0:05–0:10):** Send this read-only, visually dramatic prompt:
   > _"On my iPhone, open Settings, scroll down to Battery, tap it, check the top three battery-draining apps in the last 24 hours, then return to the Home Screen and summarize them here."_
3. **Live execution (0:10–0:25):**
   - Watch the live phone screen animate in real time beside the chat as `iphone-control` launches **Settings**, scrolls, and taps **Battery**.
   - Each `iphone_swipe` draws an animated directional trail/arrow over the live screen; each `iphone_tap` / `iphone_tap_element` pulses a green target ring and element box at the exact point coordinates.
   - Click any chip in the bottom gesture bar to replay its overlay marker.
4. **Wrap-up (0:25–0:30):** The agent returns to the Home Screen and posts the 3-app summary in the thread.

---

## 6. Frame Rate & Benchmark Notes (Honest Numbers)

- **Real hardware (tested over Wi-Fi against `iphone-control v0.4.1` on an iOS 27 device):**
  - **Viewer H.264 fallback (`x264` via WebCodecs in Linux Chromium):** measured **~32–73 fps** during active screen updates over Wi-Fi (idles at ~0 fps when the screen is static, since CoreDevice only sends changed frames).
  - **iOS 27+ Native HEVC (`ScreenStream`):** upstream `iphone-control` streams hardware-encoded HEVC directly from CoreDevice at **~60 fps** with zero host encoding; Linux Chromium lacked HW HEVC decode and cleanly auto-negotiated H.264.
  - **Screenshot polling fallback (`op: "screenshot"`):** CoreDevice `capturescreenshot` on iOS 27 only supports lossless PNG (re-encoded to JPEG by the daemon); over Wi-Fi single-shot captures typically yield **~1–4 fps**, which is why the panel always prefers HEVC → H.264 → MJPEG before falling back to polling.
- **Measured T3 bridge overhead (mock Unix socket — `pnpm run benchmark:iphone-stream` / `node apps/server/scripts/benchmark-iphone-stream.ts`):**
  - HEVC `ScreenStream` uncapped (24 KB/frame): **9,556.3 fps** (224.0 MB/s, 300 frames in 31.4 ms)
  - HEVC `ScreenStream` 60 fps paced (24 KB/frame): **61.6 fps** (1.44 MB/s, 120 frames in 1,948.6 ms)
  - Screenshot poll → MJPEG (48 KB JPEG base64 round-trip, 0 ms mock capture): **0.51 ms avg** (p50 0.45 ms, p95 0.84 ms)
  - Screenshot poll with simulated capture latency: 150 ms → **6.62 fps**, 300 ms → **3.32 fps**, 500 ms → **1.99 fps**
