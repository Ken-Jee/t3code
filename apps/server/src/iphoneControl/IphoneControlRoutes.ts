import {
  AuthOrchestrationReadScope,
  settingsSecretLiteral,
  type ServerSettings,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import {
  HttpClient,
  HttpClientRequest,
  HttpMethod,
  HttpRouter,
  HttpServerRequest,
  HttpServerResponse,
} from "effect/http";

import { authenticateMediaRequest, failEnvironmentInternal } from "../auth/http.ts";
import * as SessionStore from "../auth/SessionStore.ts";
import { repeatStillFrame } from "../device/mjpegStillFrame.ts";
import { requestUrl } from "../requestUrl.ts";
import * as ServerSettingsService from "../serverSettings.ts";
import {
  formatMjpegPart,
  IPHONE_CONTROL_MJPEG_BOUNDARY,
  IPHONE_CONTROL_ROUTE_PREFIX,
  parseDaemonSnapshotPayload,
  parseViewerInfoPayload,
  type IphoneControlDeviceInfo,
} from "./IphoneControlProtocol.ts";
import {
  openDaemonMjpegStream,
  openDaemonScreenStream,
  queryDaemonSocketOnce,
  type DaemonByteStreamHandle,
} from "./IphoneControlSocket.ts";

const STREAM_RESPONSE_HEADERS = {
  "cache-control": "no-store, no-transform",
  "x-content-type-options": "nosniff",
  "content-security-policy": "default-src 'none'; sandbox",
} as const;

const SYSTEM_DAEMON_SOCKET = "/run/iphone-control/ctl.sock";
const decodeUnknownJson = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Unknown));

const jsonResponse = (body: unknown, status = 200) =>
  HttpServerResponse.jsonUnsafe(body, {
    status,
    headers: {
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });

const normalizeViewerBaseUrl = (raw: string): string | null => {
  const trimmed = raw.trim();
  if (trimmed.length === 0) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return parsed.origin + parsed.pathname.replace(/\/+$/, "");
  } catch {
    return null;
  }
};

const resolveDaemonSocketPath = Effect.fn("IphoneControl.resolveDaemonSocketPath")(function* (
  config: ServerSettings["iphoneControl"],
) {
  const explicit = config.socketPath.trim();
  if (explicit.length > 0) return explicit;
  const env = yield* HostProcess.Environment;
  const envSocket = env.ICTL_SOCKET?.trim() || env.IPHONE_CONTROL_SOCKET?.trim();
  if (envSocket) return envSocket;

  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const home = yield* HostProcess.HomeDirectory;
  const candidates: string[] = [];
  const runtimeDir = env.XDG_RUNTIME_DIR?.trim();
  if (runtimeDir) {
    candidates.push(path.join(runtimeDir, "iphone-control", "ctl.sock"));
  }
  const dataHome = env.XDG_DATA_HOME?.trim() || path.join(home, ".local", "share");
  candidates.push(path.join(dataHome, "iphone-control", "ctl.sock"));
  candidates.push(SYSTEM_DAEMON_SOCKET);

  for (const candidate of candidates) {
    const exists = yield* fs.exists(candidate).pipe(Effect.orElseSucceed(() => false));
    if (exists) return candidate;
  }
  return candidates[0] ?? SYSTEM_DAEMON_SOCKET;
});

const viewerAuthHeaders = (config: ServerSettings["iphoneControl"]): Record<string, string> => {
  const token = settingsSecretLiteral(config.viewerToken).trim();
  return token.length > 0 ? { authorization: `Bearer ${token}` } : {};
};

const streamFromHandle = (
  handle: DaemonByteStreamHandle,
  invalidated: Effect.Effect<void>,
): Stream.Stream<Uint8Array> =>
  Stream.callback<Uint8Array>((queue) =>
    Effect.acquireRelease(
      Effect.sync(() =>
        handle.subscribe(
          (chunk) => {
            Queue.offerUnsafe(queue, chunk);
          },
          () => {
            Queue.endUnsafe(queue);
          },
        ),
      ),
      (unsubscribe) => Effect.sync(unsubscribe),
    ),
  ).pipe(Stream.interruptWhen(invalidated));

const screenshotPollMjpegStream = (
  socketPath: string,
  pollIntervalMs: number,
  invalidated: Effect.Effect<void>,
): Stream.Stream<Uint8Array> => {
  const targetInterval = Math.max(50, Math.min(2000, Math.round(pollIntervalMs)));
  const pullFrame: Effect.Effect<Uint8Array | null> = Effect.gen(function* () {
    const started = yield* Clock.currentTimeMillis;
    const reply = yield* Effect.promise(() =>
      queryDaemonSocketOnce(socketPath, { op: "screenshot", region: null }, 8_000),
    );
    const elapsed = (yield* Clock.currentTimeMillis) - started;
    if (reply.ok && reply.kind === "image") {
      const jpeg = Buffer.from(reply.jpegBase64, "base64");
      const remaining = targetInterval - elapsed;
      if (remaining > 0) {
        yield* Effect.sleep(Duration.millis(remaining));
      }
      return formatMjpegPart(jpeg, elapsed);
    }
    yield* Effect.sleep(Duration.millis(Math.max(500, targetInterval)));
    return null;
  });

  return repeatStillFrame(
    Stream.unfold(0, () => pullFrame.pipe(Effect.map((part) => [part, 0] as const))).pipe(
      Stream.filter((part): part is Uint8Array => part !== null),
      Stream.interruptWhen(invalidated),
    ),
  );
};

const proxyViewerHttp = Effect.fn("IphoneControl.proxyViewerHttp")(function* (
  request: HttpServerRequest.HttpServerRequest,
  upstreamUrl: string,
  config: ServerSettings["iphoneControl"],
  invalidated: Effect.Effect<void>,
) {
  const httpClient = HttpClient.withScope(yield* HttpClient.HttpClient);
  const method = request.method;
  if (!HttpMethod.isHttpMethod(method)) {
    return HttpServerResponse.text("Method Not Allowed", { status: 405 });
  }
  const isBodyless = method === "GET" || method === "HEAD";
  const bufferedBody = isBodyless
    ? null
    : yield* request.arrayBuffer.pipe(
        Effect.map((buf) => new Uint8Array(buf)),
        Effect.orElseSucceed(() => new Uint8Array(0)),
      );
  // Buffer small POSTs (such as `/api/video/ack`) so Content-Length is sent; iphone-control viewer rejects chunked POST with 411.
  const upstreamRequest = HttpClientRequest.make(method)(upstreamUrl).pipe(
    HttpClientRequest.setHeaders({
      ...viewerAuthHeaders(config),
      "x-ictl-lang": "en",
      ...(request.headers["content-type"]
        ? { "content-type": request.headers["content-type"] }
        : {}),
    }),
    bufferedBody === null
      ? (self) => self
      : HttpClientRequest.bodyUint8Array(
          bufferedBody,
          request.headers["content-type"] ?? "application/json",
        ),
  );

  const response = yield* httpClient
    .execute(upstreamRequest)
    .pipe(Effect.orElseSucceed(() => null));
  if (response === null) {
    return HttpServerResponse.text("Could not reach iphone-control viewer", { status: 502 });
  }
  const contentType = response.headers["content-type"];
  const body = contentType?.startsWith("multipart/x-mixed-replace")
    ? repeatStillFrame(response.stream)
    : response.stream;
  return HttpServerResponse.stream(body.pipe(Stream.interruptWhen(invalidated)), {
    status: response.status,
    headers: STREAM_RESPONSE_HEADERS,
    ...(contentType ? { contentType } : {}),
  });
});

const fetchViewerInfo = Effect.fn("IphoneControl.fetchViewerInfo")(function* (
  viewerBase: string,
  config: ServerSettings["iphoneControl"],
) {
  const httpClient = yield* HttpClient.HttpClient;
  const req = HttpClientRequest.get(`${viewerBase}/api/info`).pipe(
    HttpClientRequest.setHeaders({ ...viewerAuthHeaders(config), "x-ictl-lang": "en" }),
  );
  const response = yield* Effect.gen(function* () {
    const res = yield* httpClient.execute(req);
    if (res.status < 200 || res.status >= 300) {
      return { ok: false as const, status: res.status };
    }
    const body: unknown = yield* res.json;
    return { ok: true as const, body };
  }).pipe(
    Effect.timeout(Duration.seconds(4)),
    Effect.orElseSucceed(() => ({ ok: false as const, status: 502 })),
  );

  if (!response.ok) {
    return {
      enabled: config.enabled,
      transport: "viewer",
      connected: false,
      udid: null,
      name: null,
      iosVersion: null,
      width: null,
      height: null,
      rotation: 0,
      route: null,
      deviceVideo: false,
      video: false,
      mjpeg: false,
      pollIntervalMs: config.pollIntervalMs,
      warning:
        response.status === 401 || response.status === 403
          ? "iphone-control viewer rejected the token. Check Viewer token in Settings → Devices."
          : `Could not reach iphone-control viewer at ${viewerBase}.`,
    } satisfies IphoneControlDeviceInfo;
  }

  return parseViewerInfoPayload(response.body, {
    enabled: config.enabled,
    pollIntervalMs: config.pollIntervalMs,
  });
});

const fetchSocketInfo = Effect.fn("IphoneControl.fetchSocketInfo")(function* (
  config: ServerSettings["iphoneControl"],
) {
  const socketPath = yield* resolveDaemonSocketPath(config);
  const reply = yield* Effect.promise(() =>
    queryDaemonSocketOnce(socketPath, { op: "daemon" }, 4_000),
  );
  if (!reply.ok || reply.kind !== "text") {
    return {
      enabled: config.enabled,
      transport: "socket",
      connected: false,
      udid: null,
      name: null,
      iosVersion: null,
      width: null,
      height: null,
      rotation: 0,
      route: null,
      deviceVideo: false,
      video: false,
      mjpeg: false,
      pollIntervalMs: config.pollIntervalMs,
      warning: reply.ok
        ? "Unexpected daemon response."
        : `Could not connect to iphone-control daemon (${socketPath}): ${reply.message}`,
    } satisfies IphoneControlDeviceInfo;
  }

  const parsed = yield* decodeUnknownJson(reply.text).pipe(Effect.orElseSucceed(() => null));
  if (parsed === null) {
    return {
      enabled: config.enabled,
      transport: "socket",
      connected: false,
      udid: null,
      name: null,
      iosVersion: null,
      width: null,
      height: null,
      rotation: 0,
      route: null,
      deviceVideo: false,
      video: false,
      mjpeg: false,
      pollIntervalMs: config.pollIntervalMs,
      warning: "Daemon returned unreadable JSON.",
    } satisfies IphoneControlDeviceInfo;
  }
  return parseDaemonSnapshotPayload(parsed, {
    enabled: config.enabled,
    pollIntervalMs: config.pollIntervalMs,
  });
});

const handleRequest = Effect.fn("IphoneControl.handleRequest")(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest;
  const url = requestUrl(request);
  if (Option.isNone(url)) {
    return HttpServerResponse.text("Bad Request", { status: 400 });
  }
  const subPath = url.value.pathname.slice(IPHONE_CONTROL_ROUTE_PREFIX.length) || "/";
  if (!["/info", "/video", "/stream", "/ack"].includes(subPath)) {
    return HttpServerResponse.text("Not Found", { status: 404 });
  }

  const session = yield* authenticateMediaRequest(AuthOrchestrationReadScope);
  const sessions = yield* SessionStore.SessionStore;
  const invalidated = sessions.awaitInvalidation(session.sessionId).pipe(
    Effect.catchTags({
      SessionCredentialVerificationError: (error) =>
        failEnvironmentInternal("internal_error", error).pipe(Effect.ignore),
    }),
  );

  const serverSettings = yield* ServerSettingsService.ServerSettingsService;
  const settings = yield* serverSettings.getSettings;
  const config = settings.iphoneControl;
  const viewerBase = normalizeViewerBaseUrl(config.viewerUrl);
  const useViewer =
    viewerBase !== null && (config.connectionMode === "remote" || viewerBase.length > 0);

  if (subPath === "/info") {
    const probe = url.value.searchParams.get("probe") === "1";
    if (!config.enabled && !probe) {
      return jsonResponse({
        enabled: false,
        transport: "unconfigured",
        connected: false,
        udid: null,
        name: null,
        iosVersion: null,
        width: null,
        height: null,
        rotation: 0,
        route: null,
        deviceVideo: false,
        video: false,
        mjpeg: false,
        pollIntervalMs: config.pollIntervalMs,
        warning: "Remote iPhone is off. Enable it to connect.",
      } satisfies IphoneControlDeviceInfo);
    }
    const info = useViewer
      ? yield* fetchViewerInfo(viewerBase, config)
      : yield* fetchSocketInfo(config);
    return jsonResponse(info);
  }

  if (!config.enabled) {
    return HttpServerResponse.text("Remote iPhone integration is disabled in Settings.", {
      status: 503,
    });
  }

  const upstreamSearch = new URLSearchParams(url.value.search);
  upstreamSearch.delete("wsTicket");
  upstreamSearch.delete("hostId");
  const udid = upstreamSearch.get("udid") ?? undefined;
  const lowBandwidth = upstreamSearch.get("low") === "1";
  const src = upstreamSearch.get("src");
  const mode = upstreamSearch.get("mode");

  if (subPath === "/ack") {
    if (!useViewer) return HttpServerResponse.empty({ status: 204 });
    return yield* proxyViewerHttp(request, `${viewerBase}/api/video/ack`, config, invalidated);
  }

  if (subPath === "/video") {
    if (useViewer) {
      const qs = upstreamSearch.size > 0 ? `?${upstreamSearch.toString()}` : "";
      return yield* proxyViewerHttp(request, `${viewerBase}/video${qs}`, config, invalidated);
    }
    // Direct daemon socket only serves iOS 27+ device HEVC (`src=device`); host H.264 requires `iphone-control viewer`.
    if (src !== "device") {
      return HttpServerResponse.text(
        "Host H.264 transcoding requires iphone-control viewer; direct socket supports device HEVC only.",
        { status: 404 },
      );
    }
    const socketPath = yield* resolveDaemonSocketPath(config);
    const opened = yield* Effect.promise(() =>
      openDaemonScreenStream(socketPath, { udid, lowBandwidth }),
    );
    if (!opened.ok) {
      return HttpServerResponse.text(opened.message, { status: opened.status });
    }
    return HttpServerResponse.stream(streamFromHandle(opened, invalidated), {
      status: 200,
      contentType: opened.contentType,
      headers: STREAM_RESPONSE_HEADERS,
    });
  }

  // `/stream`: viewer MJPEG, daemon WDA MJPEG, or server-side screenshot-polling MJPEG fallback.
  if (useViewer && mode !== "poll") {
    const qs = upstreamSearch.size > 0 ? `?${upstreamSearch.toString()}` : "";
    return yield* proxyViewerHttp(request, `${viewerBase}/stream${qs}`, config, invalidated);
  }

  const socketPath = yield* resolveDaemonSocketPath(config);
  if (mode !== "poll") {
    const openedMjpeg = yield* Effect.promise(() => openDaemonMjpegStream(socketPath, { udid }));
    if (openedMjpeg.ok) {
      return HttpServerResponse.stream(
        repeatStillFrame(streamFromHandle(openedMjpeg, invalidated)),
        {
          status: 200,
          contentType: openedMjpeg.contentType,
          headers: STREAM_RESPONSE_HEADERS,
        },
      );
    }
  }

  return HttpServerResponse.stream(
    screenshotPollMjpegStream(socketPath, config.pollIntervalMs, invalidated),
    {
      status: 200,
      contentType: `multipart/x-mixed-replace; boundary=${IPHONE_CONTROL_MJPEG_BOUNDARY}`,
      headers: STREAM_RESPONSE_HEADERS,
    },
  );
});

export const layer = HttpRouter.add("*", `${IPHONE_CONTROL_ROUTE_PREFIX}/*`, handleRequest());
