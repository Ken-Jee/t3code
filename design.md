# Design: Remote iPhone in T3 Code (v1 Prototype)

## Goal

Let any T3 Code thread drive a real iPhone via [`iphone-control`](https://github.com/Derrors/iphone-control) while streaming the live phone screen beside the conversation in a **Remote iPhone** side panel, with the agent's taps, long-presses, and swipes overlaid in real time.

## Architecture (v1)

### 1. Built-in Opt-In MCP Integration & Settings

- **Contract (`packages/contracts/src/settings.ts`)**: Adds an opt-in `iphoneControl` block to `ServerSettings` (disabled by default; nothing hardcoded):
  - `enabled` (boolean), `binaryPath` (defaults at runtime to `iphone-control` on `$PATH`), `connectionMode` (`local` daemon Unix socket vs `remote` viewer URL), `deviceAddress` (placeholder `<iphone-ip>` / UDID hint), `viewerUrl`, `viewerToken` (stored via `SettingsSecretValue` and redacted on the wire), `socketPath` (optional Unix socket override), `pollIntervalMs`, and `devTools` (`IPHONE_CONTROL_DEV_TOOLS=1`).
- **Provider Injection (`apps/server/src/mcp/resolveAgentTools.ts`)**: When `iphoneControl.enabled` is true, automatically injects the `iphone-control` stdio MCP server (`<binaryPath> mcp`, or `<binaryPath> mcp --url <viewerUrl>` in remote mode with `IPHONE_CONTROL_VIEWER_TOKEN` in env, plus optional `ICTL_SOCKET` / `IPHONE_UDID` / `IPHONE_CONTROL_DEV_TOOLS`) into every provider session unless the user already defined an explicit `iphone-control` MCP server override.
- **Settings UI (`apps/web/src/components/settings/IntegrationsSettings.tsx`, `RemoteIphoneSettingsSection.tsx`)**: Adds a **Remote iPhone** card inside **Settings → Devices** (always visible and indexed in Settings search) with the opt-in toggle and user-editable paths/addresses.

### 2. Live Screen Streaming (Server Bridge → Web UI)

T3 Server exposes authenticated routes under `/api/iphone-control/*` (`apps/server/src/iphoneControl/IphoneControlRoutes.ts`), reusing T3's media-ticket/session auth (`authenticateMediaRequest`) so the feed works locally and over T3 Connect / Tailscale without exposing `iphone-control` tokens to the browser:

- `GET /api/iphone-control/info` — Queries `iphone-control viewer` (`GET /api/info`) or the local daemon Unix socket (`{"op":"daemon"}`) for device name, UDID, point dimensions, rotation, route (`native` / `wda` / `hid`), and video capabilities.
- `GET /api/iphone-control/video` — Streams `iphone-control`'s 5-byte framed video stream (`[kind:1][len:4 BE][payload]`: `0=config`, `1=keyframe`, `2=delta`, `3=rotation`):
  1. **iOS 27+ Native HEVC (`?src=device`)**: Direct from daemon `op: "screen_stream"` or viewer `/video?src=device` into browser WebCodecs `VideoDecoder` → `<canvas>`.
  2. **H.264 Transcode fallback**: Viewer `/video` for browsers without HEVC WebCodecs decode (e.g., Firefox or Linux Chrome without HW HEVC).
- `POST /api/iphone-control/ack` — Proxies viewer flow-control acks (`/api/video/ack`) to avoid Wi-Fi buffer bloat.
- `GET /api/iphone-control/stream` — Proxies WDA/viewer MJPEG (`multipart/x-mixed-replace`) or falls back to T3 server-side screenshot polling (`op: "screenshot"` pushed as MJPEG independent of agent tool calls) when video streaming is unavailable.

### 3. "Remote iPhone" Side Panel & Gesture Overlays

- **Panel (`apps/web/src/components/iphone/RemoteIphonePanel.tsx`)**: Registered as right-panel surface `remote-iphone` (`RightPanelTabs`, `RightPanelSurfaceContent`, shortcut `I`). Automatically negotiates `HEVC → H.264 → MJPEG/Poll → Thread Tool Snapshots`, shows live measured FPS and transport badge, and offers an explicit **Simulated Preview** mode for local UI demos without a physical device.
- **Tap/Swipe Overlay (`packages/shared/src/iphoneControlOverlay.ts`)**: Pure parser derived directly from the thread's existing `dynamic_tool` turn items (with `compactIphoneControlWireOutput` in `WireProjection.ts` preserving compact element bounds/geometry/delivery fields while stripping large base64 images on the wire):
  - Matches all provider tool-name prefixes (`iphone_*`, `mcp__iphone-control__iphone_*`, `iphone-control.iphone_*`).
  - Renders finite pulse dots (`iphone_tap`), element highlight boxes + dots (`iphone_tap_element`, parsing both `@(x,y) WxH` text and `structuredContent.elements` bounds from `iphone-control v0.4.1`), hold rings (`iphone_long_press`), SVG trail + arrows (`iphone_swipe`), expanded `iphone_batch` steps, and extracts `iphone_screenshot` geometry/fallback frames.

## Expected & Measured Frame Rate

- **Real device (tested over Wi-Fi against `iphone-control v0.4.1` on an iOS 27 device)**:
  - **Viewer H.264 fallback (`x264`, Linux Chromium WebCodecs)**: measured **~32–73 fps** live during active scrolling/transitions over Wi-Fi (drops to ~0 fps on static screens because CoreDevice only emits frames on screen change), with `POST /api/iphone-control/ack` returning `200 OK` every 100 ms.
  - **iOS 27+ Native HEVC (`ScreenStream`)**: advertised by `iphone-control` (`device_video: true`, ~60 fps hardware-encoded on the iPhone, zero host encoding); not measured natively in Linux Chromium because the local Chromium build lacked HEVC WebCodecs decode and automatically negotiated H.264.
  - **Screenshot polling fallback (`op: "screenshot"`)**: CoreDevice `capturescreenshot` on iOS 27 only supports lossless PNG (re-encoded to JPEG by the daemon); upstream itself moved screen-settle checks off PNG polling onto the 60 fps HEVC feed because single-shot PNG capture is typically ~1–4 fps over Wi-Fi.
- **Mock Unix socket harness (`pnpm run benchmark:iphone-stream` / `apps/server/scripts/benchmark-iphone-stream.ts` — NOT real iPhone hardware)**:
  - **HEVC `ScreenStream` (uncapped, 24 KB/frame)**: 300 frames in 31.4 ms → **9,556.3 fps** (224.0 MB/s) — confirms T3's 5-byte Unix-socket framing bridge adds negligible overhead.
  - **HEVC `ScreenStream` (60 fps paced, 24 KB/frame)**: 120 frames in 1,948.6 ms → **61.6 fps** (1.44 MB/s).
  - **Screenshot Poll → MJPEG (48 KB JPEG base64 round-trip over Unix socket)**:
    - 0 ms simulated capture (pure T3/socket overhead): avg **0.51 ms** (p50 0.45 ms, p95 0.84 ms)
    - 150 ms simulated device capture: avg **150.94 ms** → **6.62 fps**
    - 300 ms simulated device capture: avg **301.13 ms** → **3.32 fps**
    - 500 ms simulated device capture: avg **501.30 ms** → **1.99 fps**
  - **Takeaway**: T3's server bridge adds <1 ms per frame; real-world FPS is strictly bounded by the iPhone transport (~60 fps via iOS 27+ HEVC `ScreenStream`, vs ~2–6 fps if forced onto single-shot PNG→JPEG polling).

## v2 Ideas

- **Interactive Click/Drag-to-Tap**: Forward pointer events from the panel to `iphone-control`'s `Touch` / `Tap` / `Swipe` APIs (with operate-scope gating) so users can take over mid-run.
- **Task Steering & Approval Gates**: Bridge `iphone-control`'s `task say` and `iphone_confirm` into T3's approval/steering UI.
- **Accessibility Overlay & PiP Mini-Player**: Optional element bounding-box inspector and floating picture-in-picture phone view (reusing `ThreadPreviewMiniPlayer`).
- **Multi-Device Picker**: Switch among connected USB/Wi-Fi devices or named `iphone-control` instances directly from the panel header.
