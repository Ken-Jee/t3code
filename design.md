# Design: Remote iPhone (Unofficial Fork Prototype)

> **Unofficial fork notice:** Based on the MIT-licensed [T3 Code](https://github.com/pingdotgg/t3code) source code; not affiliated with, endorsed by, or maintained by T3 Tools, Inc. (see [TRADEMARK.md](./TRADEMARK.md)).

## Goal

Let any thread drive a real iPhone via [`iphone-control`](https://github.com/Derrors/iphone-control) while streaming the live screen beside the conversation inside a clean, dark-mode iPhone Simulator bezel, with real-time agent gesture overlays, inline chat screenshots, and zero-friction setup.

## Architecture (v1)

### 1. Built-in Opt-In MCP Integration & Zero-Friction Setup

- **Contract (`packages/contracts/src/settings.ts`)**: Opt-in `iphoneControl` block on `ServerSettings` (disabled by default; nothing hardcoded):
  - `enabled` (boolean), `binaryPath` (defaults at runtime to `iphone-control` on `$PATH`), `connectionMode` (`local` daemon Unix socket vs `remote` viewer URL), `deviceAddress` (placeholder `<iphone-ip>` / UDID hint), `viewerUrl`, `viewerToken` (stored via `SettingsSecretValue` and redacted on the wire), `socketPath` (optional Unix socket override), `pollIntervalMs`, and `devTools` (`IPHONE_CONTROL_DEV_TOOLS=1`).
- **Provider Injection (`apps/server/src/mcp/resolveAgentTools.ts`)**: When `iphoneControl.enabled` is true, automatically injects the `iphone-control` stdio MCP server (`<binaryPath> mcp`, or `<binaryPath> mcp --url <viewerUrl>` in remote mode with `IPHONE_CONTROL_VIEWER_TOKEN` in env, plus optional `ICTL_SOCKET` / `IPHONE_UDID` / `IPHONE_CONTROL_DEV_TOOLS`) into every provider session unless the user already defined an explicit `iphone-control` MCP server override.
- **Streamlined Settings (`apps/web/src/components/settings/RemoteIphoneSettingsSection.tsx`)**: Inside **Settings → Devices**, exposes a primary **Enable Remote iPhone** switch with a live **Test** probe (device name, codec, round-trip latency in ms), a **Developer MCP tools** switch, and a collapsed-by-default **Connection** accordion whose fields auto-save on blur/Enter.
- **Inline Panel Onboarding (`apps/web/src/components/iphone/RemoteIphonePanel.tsx`)**: Users can also click **Turn on** directly inside the Remote iPhone panel, auto-detect a local daemon with background polling, paste a **Viewer URL?** inline, or launch **Try simulated iPhone** with zero settings detours.

### 2. Live Screen Streaming (Server Bridge → Web UI)

The server exposes authenticated routes under `/api/iphone-control/*` (`apps/server/src/iphoneControl/IphoneControlRoutes.ts`), reusing media-ticket/session auth (`authenticateMediaRequest`) so feeds work locally and remotely without exposing `iphone-control` tokens to the browser:

- `GET /api/iphone-control/info` — Queries `iphone-control viewer` (`GET /api/info`) or the local daemon Unix socket (`{"op":"daemon"}`) for device name, UDID, point dimensions, rotation, route (`native` / `wda` / `hid`), and video capabilities.
- `GET /api/iphone-control/video` — Streams `iphone-control`'s 5-byte framed video stream (`[kind:1][len:4 BE][payload]`: `0=config`, `1=keyframe`, `2=delta`, `3=rotation`):
  1. **iOS 27+ Native HEVC (`?src=device`)**: Direct from daemon `op: "screen_stream"` or viewer `/video?src=device` into browser WebCodecs `VideoDecoder` → `<canvas>`.
  2. **H.264 Transcode fallback**: Viewer `/video` for browsers without HEVC WebCodecs decode (e.g., Firefox or Linux Chrome without HW HEVC).
- `POST /api/iphone-control/ack` — Proxies viewer flow-control acks (`/api/video/ack`, buffered body so `Content-Length` is always present) to avoid Wi-Fi buffer bloat.
- `GET /api/iphone-control/stream` — Proxies WDA/viewer MJPEG (`multipart/x-mixed-replace`) or falls back to server-side screenshot polling (`op: "screenshot"` pushed as MJPEG independent of agent tool calls) when video streaming is unavailable.

### 3. "Remote iPhone" Simulator Panel, Overlays & Inline Chat Screenshots

- **Simulator Bezel Panel (`apps/web/src/components/iphone/RemoteIphonePanel.tsx`)**: Registered as right-panel surface `remote-iphone` (`RightPanelTabs`, `RightPanelSurfaceContent`, shortcut `I`). Renders the live video inside a floating brushed-titanium iPhone bezel (proportional bezel geometry via `fitDeviceFrame`, Dynamic Island pill on matching screen sizes, subtle home indicator, and an active blue glow while an `iphone_*` tool executes). Automatically negotiates `HEVC → H.264 → MJPEG/Poll → Thread Tool Snapshots`, keeps secondary controls tucked inside a quiet `⋯` overflow menu (touch overlay toggle, lower bandwidth, recent gestures replay, simulated iPhone, reconnect, settings), and uses a minimal header bar.
- **Tap/Swipe Overlay (`packages/shared/src/iphoneControlOverlay.ts`, `apps/web/src/components/iphone/RemoteIphoneOverlay.tsx`)**: Pure parser derived directly from the thread's existing `dynamic_tool` turn items (with `compactIphoneControlWireOutput` in `WireProjection.ts` preserving compact element bounds/geometry/delivery fields while stripping large base64 images on the wire):
  - Matches all provider tool-name prefixes (`iphone_*`, `mcp__iphone-control__iphone_*`, `iphone-control.iphone_*`).
  - Renders crisp ripple dots (`iphone_tap`), element highlight boxes + dots (`iphone_tap_element`, parsing both `@(x,y) WxH` text and `structuredContent.elements` bounds from `iphone-control v0.4.1`), hold rings (`iphone_long_press`), SVG trail + arrowheads (`iphone_swipe`), expanded `iphone_batch` steps, and a concise floating gesture pill (`Tap "Spending"`, `Scrolled down`, etc.).
- **Inline Chat Screenshots (`apps/web/src/components/chat/MessagesTimeline.logic.ts`, `TimelineWorkEntryRow.tsx`)**: Renders `iphone_screenshot` attachments inline as clickable thumbnails in the thread timeline, opening in the built-in dark lightbox.

## Expected & Measured Frame Rate

- **Real device (tested over Wi-Fi against `iphone-control v0.4.1` on an iOS 27 device)**:
  - **Viewer H.264 fallback (`x264`, Linux Chromium WebCodecs)**: measured **~32–73 fps** live during active scrolling/transitions over Wi-Fi (drops to ~0 fps on static screens because CoreDevice only emits frames on screen change), with `POST /api/iphone-control/ack` returning `200 OK` every 100 ms.
  - **iOS 27+ Native HEVC (`ScreenStream`)**: advertised by `iphone-control` (`device_video: true`, ~60 fps hardware-encoded on the iPhone, zero host encoding); Linux Chromium lacked HEVC WebCodecs decode and automatically negotiated H.264.
  - **Screenshot polling fallback (`op: "screenshot"`)**: CoreDevice `capturescreenshot` on iOS 27 only supports lossless PNG (re-encoded to JPEG by the daemon); single-shot PNG capture is typically ~1–4 fps over Wi-Fi.
- **Mock Unix socket harness (`pnpm run benchmark:iphone-stream` / `apps/server/scripts/benchmark-iphone-stream.ts` — NOT real iPhone hardware)**:
  - **HEVC `ScreenStream` (uncapped, 24 KB/frame)**: 300 frames in 31.4 ms → **9,556.3 fps** (224.0 MB/s) — confirms the 5-byte Unix-socket bridge adds negligible overhead.
  - **HEVC `ScreenStream` (60 fps paced, 24 KB/frame)**: 120 frames in 1,948.6 ms → **61.6 fps** (1.44 MB/s).
  - **Screenshot Poll → MJPEG (48 KB JPEG base64 round-trip over Unix socket)**:
    - 0 ms simulated capture (pure bridge overhead): avg **0.51 ms** (p50 0.45 ms, p95 0.84 ms)
    - 150 ms simulated device capture: avg **150.94 ms** → **6.62 fps**
    - 300 ms simulated device capture: avg **301.13 ms** → **3.32 fps**
    - 500 ms simulated device capture: avg **501.30 ms** → **1.99 fps**
  - **Takeaway**: The server bridge adds <1 ms per frame; real-world FPS is strictly bounded by the iPhone transport (~60 fps via iOS 27+ HEVC `ScreenStream`, vs ~2–6 fps if forced onto single-shot PNG→JPEG polling).

## v2 Ideas

- **Interactive Click/Drag-to-Tap**: Forward pointer events from the panel to `iphone-control`'s `Touch` / `Tap` / `Swipe` APIs (with operate-scope gating) so users can take over mid-run.
- **Task Steering & Approval Gates**: Bridge `iphone-control`'s `task say` and `iphone_confirm` into the approval/steering UI.
- **Accessibility Overlay & PiP Mini-Player**: Optional element bounding-box inspector and floating picture-in-picture phone view (reusing `ThreadPreviewMiniPlayer`).
- **Multi-Device Picker**: Switch among connected USB/Wi-Fi devices or named `iphone-control` instances directly from the panel header.
