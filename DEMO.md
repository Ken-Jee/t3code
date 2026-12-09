# Demo Guide: Remote iPhone (Unofficial Fork)

> [!NOTE]
> **Unofficial experimental fork:** This branch (`feat/iphone-control`) is an unofficial prototype based on the MIT-licensed [T3 Code](https://github.com/pingdotgg/t3code) source code. It is **not affiliated with, endorsed by, or maintained by T3 Tools, Inc.** (see [TRADEMARK.md](./TRADEMARK.md)).

Run a coding agent that drives a real iPhone over USB or Wi-Fi (via [`iphone-control`](https://github.com/Derrors/iphone-control)) while streaming the live phone screen beside your thread inside a floating dark-mode iPhone Simulator bezel — complete with real-time tap/long-press/swipe overlays, inline chat screenshot thumbnails with full-screen lightbox, and zero-friction setup.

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
5. _(Optional, recommended if your browser cannot decode HEVC — e.g. Firefox or Linux Chrome without HW HEVC — or if the server runs on a different machine than the iPhone host)_ Start the viewer for H.264 transcoding and LAN streaming:
   ```bash
   # Local host (for H.264 fallback alongside HEVC):
   iphone-control viewer
   # Or expose over LAN HTTPS for a remote host:
   iphone-control viewer --lan
   # Print the bearer login token:
   iphone-control viewer token
   ```

---

## 3. Build & Run This Fork

```bash
git clone https://github.com/Ken-Jee/t3code.git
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

## 4. Quick Setup

### Fastest path: right inside the Remote iPhone panel

1. Open any thread and open **Remote iPhone** in the right-hand panel launcher (or press **`I`**).
2. Click **Turn on** directly inside the empty phone bezel — no need to leave your thread.
3. The panel automatically checks for your local `iphone-control` daemon and starts streaming as soon as your phone is reachable:
   - If the daemon isn't running yet, the panel shows a copyable `iphone-control` command and auto-polls until it connects.
   - Streaming from another host or viewer URL? Click **Viewer URL?**, paste the address (e.g. `https://<iphone-host>:8200`) and optional token, and click **Connect**.
   - _No physical phone handy?_ Click **Try simulated iPhone** (or **More (`⋯`) → Simulated iPhone**) to preview the 30 fps mock iPhone feed and test **Demo tap** / **Demo swipe** overlays immediately.

### Fine-tuning in Settings → Devices → Remote iPhone

- **Enable Remote iPhone:** single primary switch; auto-injects the `iphone-control` MCP server into every agent thread.
- **Test:** live connection probe showing a green check with your device name, active codec (`HEVC`, `H.264`, or `MJPEG`), and round-trip latency in milliseconds.
- **Developer MCP tools:** optional toggle (`IPHONE_CONTROL_DEV_TOOLS=1`) for app logs, crash reports, install/remove, and Web Inspector.
- **Connection (collapsible):** expand only when needed to switch between **Local daemon** and **Remote viewer**, set **Viewer URL** / **Viewer token** (stored in the server secret store and redacted from clients), **Daemon socket path**, **Device address or UDID** (`<iphone-ip>`), **Binary path**, or **Fallback poll interval**. All inputs auto-save on blur or Enter.

---

## 5. What You See During a Live Run (Demo Script)

1. **Floating iPhone Simulator bezel:** The right panel frames your live phone feed inside a minimal brushed-titanium iPhone bezel (Dynamic Island pill on modern Pro/Island screen sizes, subtle home indicator, and a soft blue bezel glow whenever an `iphone_*` tool is actively running).
2. **Prompt the agent:** Open the app you want to test on your phone and send a natural prompt in the thread, for example:
   > _"Test this app on my iPhone — walk through the main tabs, check interactions and edge cases, capture screenshots along the way, and summarize any bugs or polish opportunities."_
   >
   > _(Or a quick 30-second read-only demo: "On my iPhone, open Settings, scroll down to Battery, tap it, check the top three battery-draining apps in the last 24 hours, and summarize them here.")_
3. **Real-time gesture overlays:**
   - Every `iphone_tap` / `iphone_tap_element` draws a crisp target pulse (and element bounding highlight when available) at the exact screen coordinates.
   - Every `iphone_long_press` shows an expanding hold ring; every `iphone_swipe` animates a directional trail and arrowhead.
   - A compact floating pill summarizes the latest touch (e.g. `Tap "Spending"`, `Scrolled down`, `Swiped left`).
   - Use the subtle **`⋯` (More)** menu in the top-right to toggle **Show/Hide agent touches**, replay any gesture from **Recent gestures**, switch **Lower bandwidth**, **Reconnect**, or jump to **Remote iPhone settings**.
4. **Inline chat screenshots:** Any `iphone_screenshot` captured by the agent renders inline in the thread timeline as a crisp clickable thumbnail — click any screenshot to inspect it full-size in the dark lightbox.

---

## 6. Frame Rate & Benchmark Notes (Honest Numbers)

- **Real hardware (tested over Wi-Fi against `iphone-control v0.4.1` on an iOS 27 device):**
  - **Viewer H.264 fallback (`x264` via WebCodecs in Linux Chromium):** measured **~32–73 fps** during active screen updates over Wi-Fi (idles at ~0 fps when the screen is static, since CoreDevice only sends changed frames).
  - **iOS 27+ Native HEVC (`ScreenStream`):** upstream `iphone-control` streams hardware-encoded HEVC directly from CoreDevice at **~60 fps** with zero host encoding; Linux Chromium lacked HW HEVC decode and cleanly auto-negotiated H.264.
  - **Screenshot polling fallback (`op: "screenshot"`):** CoreDevice `capturescreenshot` on iOS 27 only supports lossless PNG (re-encoded to JPEG by the daemon); over Wi-Fi single-shot captures typically yield **~1–4 fps**, which is why the panel always prefers HEVC → H.264 → MJPEG before falling back to polling.
- **Measured server bridge overhead (mock Unix socket — `pnpm run benchmark:iphone-stream` / `node apps/server/scripts/benchmark-iphone-stream.ts`):**
  - HEVC `ScreenStream` uncapped (24 KB/frame): **9,556.3 fps** (224.0 MB/s, 300 frames in 31.4 ms)
  - HEVC `ScreenStream` 60 fps paced (24 KB/frame): **61.6 fps** (1.44 MB/s, 120 frames in 1,948.6 ms)
  - Screenshot poll → MJPEG (48 KB JPEG base64 round-trip, 0 ms mock capture): **0.51 ms avg** (p50 0.45 ms, p95 0.84 ms)
  - Screenshot poll with simulated capture latency: 150 ms → **6.62 fps**, 300 ms → **3.32 fps**, 500 ms → **1.99 fps**
