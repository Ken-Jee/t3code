export const IPHONE_CONTROL_ROUTE_PREFIX = "/api/iphone-control";
export const IPHONE_CONTROL_MJPEG_BOUNDARY = "ictl";

export type IphoneControlTransportMode = "viewer" | "socket" | "unconfigured";

export interface IphoneControlDeviceInfo {
  readonly enabled: boolean;
  readonly transport: IphoneControlTransportMode;
  readonly connected: boolean;
  readonly udid: string | null;
  readonly name: string | null;
  readonly iosVersion: string | null;
  readonly width: number | null;
  readonly height: number | null;
  readonly rotation: number;
  readonly route: string | null;
  readonly deviceVideo: boolean;
  readonly video: boolean;
  readonly mjpeg: boolean;
  readonly pollIntervalMs: number;
  readonly warning: string | null;
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function asString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function asFiniteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function parseMajorIosVersion(version: string | null): number | null {
  if (!version) return null;
  const match = /^(\d+)/.exec(version);
  return match?.[1] ? Number.parseInt(match[1], 10) : null;
}

export function encodeFiveByteFrame(kind: number, payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(5 + payload.byteLength);
  out[0] = kind & 0xff;
  const len = payload.byteLength >>> 0;
  out[1] = (len >>> 24) & 0xff;
  out[2] = (len >>> 16) & 0xff;
  out[3] = (len >>> 8) & 0xff;
  out[4] = len & 0xff;
  out.set(payload, 5);
  return out;
}

// Rewrites the daemon's `ScreenMsg::Config` (kind 0) to match `ictl-video/src/device.rs`,
// so browser WebCodecs can consume both viewer-proxied and direct-socket HEVC feeds identically.
export function rewriteScreenStreamConfigFrame(payload: Uint8Array): Uint8Array | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(textDecoder.decode(payload));
  } catch {
    return null;
  }
  const record = asRecord(parsed);
  if (!record) return null;
  const rewritten = {
    ...record,
    annexb: true,
    description: "",
    encoder: typeof record.encoder === "string" && record.encoder ? record.encoder : "iPhone",
    stream: typeof record.stream === "string" ? record.stream : "",
  };
  return encodeFiveByteFrame(0, textEncoder.encode(JSON.stringify(rewritten)));
}

export function formatMjpegPart(jpegBytes: Uint8Array, captureMs?: number): Uint8Array {
  const headerLines = [
    `--${IPHONE_CONTROL_MJPEG_BOUNDARY}`,
    "Content-Type: image/jpeg",
    `Content-Length: ${jpegBytes.byteLength}`,
    ...(captureMs !== undefined ? [`X-Frame-Capture-Ms: ${Math.round(captureMs)}`] : []),
    "",
    "",
  ];
  const header = textEncoder.encode(headerLines.join("\r\n"));
  const footer = textEncoder.encode("\r\n");
  const out = new Uint8Array(header.byteLength + jpegBytes.byteLength + footer.byteLength);
  out.set(header, 0);
  out.set(jpegBytes, header.byteLength);
  out.set(footer, header.byteLength + jpegBytes.byteLength);
  return out;
}

export function parseViewerInfoPayload(
  raw: unknown,
  options: { readonly enabled: boolean; readonly pollIntervalMs: number },
): IphoneControlDeviceInfo {
  const record = asRecord(raw);
  const dstatus = asRecord(record?.dstatus);
  const display = asRecord(record?.display);
  const udid = asString(record?.udid) ?? asString(dstatus?.udid);
  const name =
    asString(record?.name) ??
    asString(record?.model_name) ??
    asString(record?.device) ??
    asString(dstatus?.device_name);
  const iosVersion = asString(record?.version) ?? asString(dstatus?.ios_version);
  const width = asFiniteNumber(record?.width) ?? asFiniteNumber(display?.width);
  const height = asFiniteNumber(record?.height) ?? asFiniteNumber(display?.height);
  const rotation = asFiniteNumber(display?.rotation) ?? 0;
  const deviceVideo = record?.device_video === true;
  // iphone-control viewer returns the active encoder name (e.g. "x264") or true when H.264 video is enabled.
  const video = record?.video === true || asString(record?.video) !== null;
  const route = asString(dstatus?.route) ?? (deviceVideo ? "native" : null);
  const warning =
    asString(record?.warning) ??
    asString(record?.connection_issue) ??
    asString(record?.state_reason);
  const mjpeg = udid !== null && route !== "native";
  return {
    enabled: options.enabled,
    transport: "viewer",
    connected: udid !== null,
    udid,
    name,
    iosVersion,
    width,
    height,
    rotation,
    route,
    deviceVideo,
    video,
    mjpeg,
    pollIntervalMs: options.pollIntervalMs,
    warning,
  };
}

export function parseDaemonSnapshotPayload(
  raw: unknown,
  options: { readonly enabled: boolean; readonly pollIntervalMs: number },
): IphoneControlDeviceInfo {
  const record = asRecord(raw);
  const device = asRecord(record?.device);
  const display = asRecord(record?.display);
  const persisted = asRecord(record?.persisted);
  const persistedScreen = asRecord(persisted?.screen);
  const udid = asString(device?.udid);
  const persistedScreens = asRecord(persisted?.screens);
  const deviceScreen = udid ? asRecord(persistedScreens?.[udid]) : undefined;
  const iosVersion = asString(device?.product_version);
  const majorVersion = parseMajorIosVersion(iosVersion);
  const route =
    asString(record?.route) ?? (majorVersion !== null && majorVersion >= 27 ? "native" : null);
  const width =
    asFiniteNumber(display?.width) ??
    asFiniteNumber(deviceScreen?.width) ??
    asFiniteNumber(persistedScreen?.width);
  const height =
    asFiniteNumber(display?.height) ??
    asFiniteNumber(deviceScreen?.height) ??
    asFiniteNumber(persistedScreen?.height);
  const rotation = asFiniteNumber(display?.rotation) ?? 0;
  const deviceVideo = udid !== null && (majorVersion === null || majorVersion >= 27);
  const mjpeg = udid !== null && route === "wda";
  const warning =
    udid === null
      ? "Daemon is running, waiting for an iPhone over USB or Wi-Fi."
      : asString(record?.error);

  return {
    enabled: options.enabled,
    transport: "socket",
    connected: udid !== null,
    udid,
    name: asString(device?.name),
    iosVersion,
    width,
    height,
    rotation,
    route,
    deviceVideo,
    video: false,
    mjpeg,
    pollIntervalMs: options.pollIntervalMs,
    warning,
  };
}

export function parseDaemonResponseLine(line: string):
  | { readonly ok: true; readonly kind: "text"; readonly text: string }
  | {
      readonly ok: true;
      readonly kind: "image";
      readonly jpegBase64: string;
      readonly caption: string;
    }
  | { readonly ok: false; readonly message: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    return { ok: false, message: "Malformed daemon response" };
  }
  const record = asRecord(parsed);
  if (!record) return { ok: false, message: "Empty daemon response" };
  if (record.ok === false || (typeof record.message === "string" && record.ok !== true)) {
    return { ok: false, message: asString(record.message) ?? "Daemon returned an error" };
  }
  if (typeof record.jpeg_base64 === "string" && record.jpeg_base64.length > 0) {
    return {
      ok: true,
      kind: "image",
      jpegBase64: record.jpeg_base64,
      caption: asString(record.caption) ?? "",
    };
  }
  return {
    ok: true,
    kind: "text",
    text: typeof record.text === "string" ? record.text : "",
  };
}
