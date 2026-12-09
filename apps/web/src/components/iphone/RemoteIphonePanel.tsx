import type { ScopedThreadRef } from "@t3tools/contracts";
import {
  extractIphoneControlActivity,
  type IphoneControlGesture,
} from "@t3tools/shared/iphoneControlOverlay";
import { Link } from "@tanstack/react-router";
import { msg, T, useGT, useMessages, Var } from "gt-react";
import {
  EyeIcon,
  EyeOffIcon,
  GaugeIcon,
  PlayIcon,
  RefreshCwIcon,
  SettingsIcon,
  SmartphoneIcon,
  SquareIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Spinner } from "~/components/ui/spinner";
import { fitDeviceFrame } from "~/components/device/deviceFrameLayout";
import { PreviewPanelShell, type PreviewPanelMode } from "~/components/preview/PreviewPanelShell";
import { m, type MessageResolver } from "~/i18n/messages";
import { observeResize } from "~/lib/observeResize";
import { useThreadVisibleTurnItems } from "~/state/entities";
import {
  iphoneControlEndpointUrl,
  renewIphoneControlAccess,
  useIphoneControlAccess,
} from "~/state/iphoneControl";
import {
  DEMO_PHONE_HEIGHT,
  DEMO_PHONE_WIDTH,
  drawSimulatedIphoneFrame,
} from "./RemoteIphoneDemoCanvas";
import { RemoteIphoneOverlay } from "./RemoteIphoneOverlay";

interface RemoteIphoneInfo {
  readonly enabled: boolean;
  readonly transport: "viewer" | "socket" | "unconfigured";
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

type ActiveFeedKind =
  | "idle"
  | "connecting"
  | "hevc"
  | "h264"
  | "mjpeg"
  | "poll"
  | "tool-snapshot"
  | "simulated"
  | "error";

const DEFAULT_POINT_WIDTH = 430;
const DEFAULT_POINT_HEIGHT = 932;

const hexToBytes = (hex: string): Uint8Array => {
  const pairs = hex.match(/../g);
  if (!pairs) return new Uint8Array(0);
  return Uint8Array.from(pairs, (byte) => Number.parseInt(byte, 16));
};

const randomFeedId = (): string => {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (value) => value.toString(16).padStart(2, "0")).join("");
};

function gestureChipLabel(gesture: IphoneControlGesture, resolve: MessageResolver = m): string {
  if (gesture.kind === "tap") {
    return gesture.label
      ? resolve(msg`Tap ${{ label: gesture.label }}`)
      : resolve(msg`Tap (${{ x: Math.round(gesture.x) }},${{ y: Math.round(gesture.y) }})`);
  }
  if (gesture.kind === "long_press") {
    return resolve(msg`Hold (${{ x: Math.round(gesture.x) }},${{ y: Math.round(gesture.y) }})`);
  }
  return resolve(
    msg`Swipe (${{ fromX: Math.round(gesture.fromX) }},${{ fromY: Math.round(gesture.fromY) }})→(${{ toX: Math.round(gesture.toX) }},${{ toY: Math.round(gesture.toY) }})`,
  );
}

export function RemoteIphonePanel(props: {
  readonly mode: PreviewPanelMode;
  readonly threadRef: ScopedThreadRef;
  readonly visible: boolean;
}) {
  const { environmentId } = props.threadRef;
  const gt = useGT();
  const resolveMessage = useMessages();
  const access = useIphoneControlAccess(environmentId);
  const visibleItems = useThreadVisibleTurnItems(props.threadRef);
  const overlayState = extractIphoneControlActivity(visibleItems.map((entry) => entry.item));

  const [info, setInfo] = useState<RemoteIphoneInfo | null>(null);
  const [feedKind, setFeedKind] = useState<ActiveFeedKind>("idle");
  const [feedError, setFeedError] = useState<string | null>(null);
  const [mjpegUrl, setMjpegUrl] = useState<string | null>(null);
  const [measuredFps, setMeasuredFps] = useState<number | null>(null);
  const [streamRotation, setStreamRotation] = useState<number | null>(null);
  const [lowBandwidth, setLowBandwidth] = useState(false);
  const [showOverlay, setShowOverlay] = useState(true);
  const [simulated, setSimulated] = useState(false);
  const [connectEpoch, setConnectEpoch] = useState(0);
  const [selectedGestureId, setSelectedGestureId] = useState<string | null>(null);
  const [replayGeneration, setReplayGeneration] = useState(0);
  const [demoGestures, setDemoGestures] = useState<ReadonlyArray<IphoneControlGesture>>([]);
  const [stageSize, setStageSize] = useState({ width: 0, height: 0 });

  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const stageRef = (element: HTMLDivElement | null) => {
    if (!element) return;
    const update = () => {
      const rect = element.getBoundingClientRect();
      setStageSize((current) =>
        current.width === rect.width && current.height === rect.height
          ? current
          : { width: rect.width, height: rect.height },
      );
    };
    update();
    return observeResize(element, update);
  };

  const allGestures =
    simulated && overlayState.gestures.length === 0 ? demoGestures : overlayState.gestures;
  const latestGesture = allGestures.at(-1) ?? null;
  const activeGesture =
    (selectedGestureId ? allGestures.find((gesture) => gesture.id === selectedGestureId) : null) ??
    latestGesture;
  const recentGestures = allGestures.slice(-5);
  const simActiveLabel =
    overlayState.latestAction?.label ??
    (latestGesture ? gestureChipLabel(latestGesture, resolveMessage) : null);

  const basePointWidth = simulated
    ? DEMO_PHONE_WIDTH
    : (info?.width ?? overlayState.screenSize?.width ?? DEFAULT_POINT_WIDTH);
  const basePointHeight = simulated
    ? DEMO_PHONE_HEIGHT
    : (info?.height ?? overlayState.screenSize?.height ?? DEFAULT_POINT_HEIGHT);
  const activeRotation = simulated ? 0 : (streamRotation ?? info?.rotation ?? 0);
  const landscape = activeRotation === 90 || activeRotation === 270;
  const pointWidth = landscape
    ? Math.max(basePointWidth, basePointHeight)
    : Math.min(basePointWidth, basePointHeight);
  const pointHeight = landscape
    ? Math.min(basePointWidth, basePointHeight)
    : Math.max(basePointWidth, basePointHeight);

  const frame = fitDeviceFrame(pointWidth / pointHeight, stageSize.width, stageSize.height, 0);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives simulated 30 fps canvas rendering when user enables simulated preview mode
  useEffect(() => {
    if (!simulated || !props.visible) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    canvas.width = DEMO_PHONE_WIDTH;
    canvas.height = DEMO_PHONE_HEIGHT;
    setFeedKind("simulated");
    setFeedError(null);
    setMjpegUrl(null);

    let raf = 0;
    let frameCount = 0;
    let lastDraw = 0;
    const frameTimes: number[] = [];

    const tick = (now: number) => {
      if (now - lastDraw >= 33) {
        lastDraw = now;
        frameCount += 1;
        drawSimulatedIphoneFrame(ctx, frameCount, new Date(), simActiveLabel);
        frameTimes.push(now);
        while (frameTimes.length > 0 && now - frameTimes[0]! > 1000) {
          frameTimes.shift();
        }
        if (frameCount % 8 === 0) {
          setMeasuredFps(frameTimes.length);
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(raf);
    };
  }, [simulated, props.visible, simActiveLabel]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- connects to the server's live iphone-control video/MJPEG bridge and decodes WebCodecs frames onto the canvas
  useEffect(() => {
    if (simulated || !props.visible || !access) return;

    const controller = new AbortController();
    let decoder: VideoDecoder | null = null;
    let ackTimer: ReturnType<typeof setInterval> | null = null;
    let fpsTimer: ReturnType<typeof setInterval> | null = null;

    const stopVideoResources = () => {
      if (ackTimer !== null) {
        clearInterval(ackTimer);
        ackTimer = null;
      }
      if (fpsTimer !== null) {
        clearInterval(fpsTimer);
        fpsTimer = null;
      }
      if (decoder && decoder.state !== "closed") {
        try {
          decoder.close();
        } catch {
          // Decoder already closed.
        }
      }
      decoder = null;
    };

    const run = async () => {
      setFeedKind("connecting");
      setFeedError(null);
      setMjpegUrl(null);
      setMeasuredFps(null);

      let currentAccess = access;
      const fetchInfo = async () => {
        const url = iphoneControlEndpointUrl(currentAccess, "/info");
        let response = await fetch(url, {
          cache: "no-store",
          credentials: currentAccess.credentials ? "include" : "same-origin",
          signal: controller.signal,
        });
        if (response.status === 401) {
          const renewed = await renewIphoneControlAccess(environmentId);
          if (!renewed) return response;
          currentAccess = renewed;
          response = await fetch(iphoneControlEndpointUrl(currentAccess, "/info"), {
            cache: "no-store",
            credentials: currentAccess.credentials ? "include" : "same-origin",
            signal: controller.signal,
          });
        }
        return response;
      };

      let nextInfo: RemoteIphoneInfo | null = null;
      let infoError: string | null = null;
      try {
        const res = await fetchInfo();
        if (!res.ok) {
          infoError = `HTTP ${res.status}`;
        } else {
          nextInfo = (await res.json()) as RemoteIphoneInfo;
        }
      } catch (error) {
        if (controller.signal.aborted) return;
        infoError =
          error instanceof Error
            ? error.message
            : m(msg("Could not reach the T3 Remote iPhone bridge."));
      }

      if (controller.signal.aborted) return;
      if (!nextInfo || infoError !== null) {
        setInfo(null);
        setFeedKind("error");
        setFeedError(infoError ?? m(msg("Could not reach the T3 Remote iPhone bridge.")));
        return;
      }
      setInfo(nextInfo);
      setStreamRotation(nextInfo.rotation);

      if (!nextInfo.enabled || !nextInfo.connected || !nextInfo.udid) {
        setFeedKind("idle");
        setFeedError(nextInfo.warning);
        return;
      }

      const nextFeedId = () => `${connectEpoch}-${randomFeedId()}`;

      const tryWebCodecs = async (useDeviceHevc: boolean): Promise<boolean> => {
        if (typeof VideoDecoder === "undefined") return false;
        const canvas = canvasRef.current;
        if (!canvas) return false;
        const ctx = canvas.getContext("2d");
        if (!ctx) return false;

        const params: Record<string, string> = {
          udid: nextInfo.udid!,
          feed: nextFeedId(),
          ...(useDeviceHevc ? { src: "device" } : {}),
          ...(lowBandwidth ? { low: "1" } : {}),
        };
        const videoUrl = iphoneControlEndpointUrl(currentAccess, "/video", params);
        const response = await fetch(videoUrl, {
          cache: "no-store",
          credentials: currentAccess.credentials ? "include" : "same-origin",
          signal: controller.signal,
        });
        if (!response.ok || !response.body) return false;

        let gotFirstFrame = false;
        let streamId = "";
        let recvBytes = 0;
        let ackedBytes = 0;
        let ackInFlight = false;
        let timestampUs = 0;
        let cropPadding = false;
        let rotation = nextInfo.rotation;
        let framesInWindow = 0;

        fpsTimer = setInterval(() => {
          if (!controller.signal.aborted && gotFirstFrame) {
            setMeasuredFps(framesInWindow);
            framesInWindow = 0;
          }
        }, 1000);

        ackTimer = setInterval(() => {
          if (!streamId || recvBytes === ackedBytes || ackInFlight || controller.signal.aborted) {
            return;
          }
          const bytes = recvBytes;
          ackInFlight = true;
          void fetch(iphoneControlEndpointUrl(currentAccess, "/ack"), {
            method: "POST",
            credentials: currentAccess.credentials ? "include" : "same-origin",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ stream: streamId, bytes }),
            signal: controller.signal,
          })
            .then((ackRes) => {
              if (ackRes.ok) ackedBytes = Math.max(ackedBytes, bytes);
            })
            .catch(() => undefined)
            .finally(() => {
              ackInFlight = false;
            });
        }, 100);

        const onFrame = (videoFrame: VideoFrame) => {
          if (controller.signal.aborted) {
            videoFrame.close();
            return;
          }
          let sw = videoFrame.displayWidth;
          let sh = videoFrame.displayHeight;
          if (cropPadding && nextInfo.width && nextInfo.height) {
            const pw = Math.min(nextInfo.width, nextInfo.height);
            const ph = Math.max(nextInfo.width, nextInfo.height);
            const scale = Math.round(sw / pw) || 1;
            sw = Math.min(sw, Math.round(pw * scale));
            sh = Math.min(sh, Math.round(ph * scale));
          }
          const turned = rotation === 90 || rotation === 270;
          const targetW = turned ? sh : sw;
          const targetH = turned ? sw : sh;
          if (canvas.width !== targetW || canvas.height !== targetH) {
            canvas.width = targetW;
            canvas.height = targetH;
          }
          if (rotation !== 0) {
            ctx.save();
            ctx.translate(targetW / 2, targetH / 2);
            ctx.rotate((rotation * Math.PI) / 180);
            ctx.drawImage(videoFrame, 0, 0, sw, sh, -sw / 2, -sh / 2, sw, sh);
            ctx.restore();
          } else {
            ctx.drawImage(videoFrame, 0, 0, sw, sh, 0, 0, sw, sh);
          }
          videoFrame.close();
          framesInWindow += 1;
          if (!gotFirstFrame) {
            gotFirstFrame = true;
            setFeedKind(useDeviceHevc ? "hevc" : "h264");
            setFeedError(null);
          }
        };

        const reader = response.body.getReader();
        const decoderText = new TextDecoder();
        let buffer = new Uint8Array(0);
        let failed = false;

        try {
          while (!controller.signal.aborted && !failed) {
            const { value, done } = await reader.read();
            if (done || !value) break;
            recvBytes += value.byteLength;
            const combined = new Uint8Array(buffer.byteLength + value.byteLength);
            combined.set(buffer, 0);
            combined.set(value, buffer.byteLength);
            buffer = combined;

            while (buffer.byteLength >= 5) {
              const len =
                ((buffer[1]! << 24) | (buffer[2]! << 16) | (buffer[3]! << 8) | buffer[4]!) >>> 0;
              if (buffer.byteLength < 5 + len) break;
              const kind = buffer[0]!;
              const payload = buffer.subarray(5, 5 + len);
              buffer = buffer.subarray(5 + len);

              if (kind === 0) {
                const cfg = JSON.parse(decoderText.decode(payload)) as {
                  codec: string;
                  annexb?: boolean;
                  description?: string;
                  stream?: string;
                };
                const videoConfig: VideoDecoderConfig = cfg.annexb
                  ? { codec: cfg.codec, optimizeForLatency: true }
                  : {
                      codec: cfg.codec,
                      description: hexToBytes(cfg.description ?? ""),
                      optimizeForLatency: true,
                    };
                const support = await VideoDecoder.isConfigSupported(videoConfig).catch(() => ({
                  supported: false,
                }));
                if (!support.supported) {
                  failed = true;
                  break;
                }
                cropPadding = Boolean(cfg.annexb);
                streamId = cfg.stream ?? "";
                decoder = new VideoDecoder({
                  output: onFrame,
                  error: () => {
                    failed = true;
                  },
                });
                decoder.configure(videoConfig);
              } else if (kind === 3) {
                const rotPayload = JSON.parse(decoderText.decode(payload)) as {
                  rotation?: number;
                };
                if (typeof rotPayload.rotation === "number") {
                  rotation = rotPayload.rotation;
                  setStreamRotation(rotation);
                }
              } else if (decoder && decoder.state === "configured") {
                timestampUs += 16_667;
                decoder.decode(
                  new EncodedVideoChunk({
                    type: kind === 1 ? "key" : "delta",
                    timestamp: timestampUs,
                    data: payload,
                  }),
                );
              }
            }
          }
        } catch {
          // Connection ended or aborted; caller decides whether to fall back.
        }
        reader.releaseLock();
        stopVideoResources();
        return gotFirstFrame;
      };

      if (nextInfo.deviceVideo) {
        const hadFrames = await tryWebCodecs(true);
        if (controller.signal.aborted) return;
        if (hadFrames) {
          setFeedKind("error");
          setFeedError(m(msg("HEVC video stream disconnected.")));
          return;
        }
      }

      if (nextInfo.video) {
        const hadFrames = await tryWebCodecs(false);
        if (controller.signal.aborted) return;
        if (hadFrames) {
          setFeedKind("error");
          setFeedError(m(msg("H.264 video stream disconnected.")));
          return;
        }
      }

      if (controller.signal.aborted) return;
      const pollFallback = !nextInfo.mjpeg && nextInfo.transport === "socket";
      const streamUrl = iphoneControlEndpointUrl(currentAccess, "/stream", {
        udid: nextInfo.udid,
        feed: nextFeedId(),
        ...(pollFallback ? { mode: "poll" } : {}),
      });
      setMjpegUrl(streamUrl);
      setFeedKind(pollFallback ? "poll" : "mjpeg");
    };

    void run();

    return () => {
      controller.abort();
      stopVideoResources();
    };
  }, [simulated, props.visible, access, environmentId, lowBandwidth, connectEpoch]);

  const triggerDemoTap = () => {
    const id = `demo-tap-${Date.now()}`;
    const tap: IphoneControlGesture = {
      kind: "tap",
      id,
      itemId: id,
      tool: "iphone_tap_element",
      x: 215,
      y: 334,
      count: 1,
      // oxlint-disable-next-line t3code/no-untranslated-copy -- matches the simulated English iOS Settings row label
      label: "Battery",
      bounds: { x: 24, y: 306, width: 382, height: 54 },
      status: "completed",
    };
    setDemoGestures((prev) => [...prev.slice(-7), tap]);
    setSelectedGestureId(null);
    setReplayGeneration((n) => n + 1);
  };

  const triggerDemoSwipe = () => {
    const id = `demo-swipe-${Date.now()}`;
    const swipe: IphoneControlGesture = {
      kind: "swipe",
      id,
      itemId: id,
      tool: "iphone_swipe",
      fromX: 215,
      fromY: 710,
      toX: 215,
      toY: 230,
      seconds: 0.3,
      hold: 0,
      status: "completed",
    };
    setDemoGestures((prev) => [...prev.slice(-7), swipe]);
    setSelectedGestureId(null);
    setReplayGeneration((n) => n + 1);
  };

  const effectiveFeedKind: ActiveFeedKind =
    !simulated &&
    (feedKind === "idle" || feedKind === "error") &&
    overlayState.latestScreenshot !== null
      ? "tool-snapshot"
      : feedKind;

  const showCanvas =
    simulated ||
    effectiveFeedKind === "hevc" ||
    effectiveFeedKind === "h264" ||
    effectiveFeedKind === "connecting";
  const showMjpeg =
    !simulated &&
    (effectiveFeedKind === "mjpeg" || effectiveFeedKind === "poll") &&
    mjpegUrl !== null;
  const showToolSnapshot =
    !simulated &&
    !showMjpeg &&
    effectiveFeedKind === "tool-snapshot" &&
    overlayState.latestScreenshot !== null;
  const hasVisual =
    simulated ||
    effectiveFeedKind === "hevc" ||
    effectiveFeedKind === "h264" ||
    showMjpeg ||
    showToolSnapshot;

  const transportBadge = (() => {
    switch (effectiveFeedKind) {
      case "hevc":
        return measuredFps !== null ? `HEVC · ${measuredFps} fps` : "HEVC";
      case "h264":
        return measuredFps !== null ? `H.264 · ${measuredFps} fps` : "H.264";
      case "mjpeg":
        return "MJPEG";
      case "poll":
        return gt`Poll · ${{ ms: info?.pollIntervalMs ?? 250 }} ms`;
      case "tool-snapshot":
        return gt`Tool snapshot`;
      case "simulated":
        return measuredFps !== null ? gt`Simulated · ${{ fps: measuredFps }} fps` : gt`Simulated`;
      case "connecting":
        return gt`Connecting…`;
      case "error":
        return gt`Disconnected`;
      case "idle":
        return gt`Idle`;
    }
  })();

  return (
    <PreviewPanelShell mode={props.mode}>
      <div className="flex h-full min-h-0 flex-col bg-background">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 px-3 py-2">
          <div className="flex min-w-0 items-center gap-2">
            <SmartphoneIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
            <span className="truncate text-xs font-medium text-foreground">
              {simulated ? <T>Simulated iPhone</T> : info?.name ? info.name : <T>Remote iPhone</T>}
            </span>
            {info?.iosVersion && !simulated ? (
              <Badge variant="outline" size="sm">
                {`iOS ${info.iosVersion}`}
              </Badge>
            ) : null}
            <Badge
              variant={
                effectiveFeedKind === "hevc" ||
                effectiveFeedKind === "h264" ||
                effectiveFeedKind === "mjpeg"
                  ? "success"
                  : effectiveFeedKind === "simulated" || effectiveFeedKind === "poll"
                    ? "warning"
                    : effectiveFeedKind === "error"
                      ? "error"
                      : "secondary"
              }
              size="sm"
            >
              {transportBadge}
            </Badge>
          </div>

          <div className="flex items-center gap-1">
            <Button
              size="xs"
              variant={showOverlay ? "secondary" : "ghost"}
              onClick={() => setShowOverlay((value) => !value)}
              title={gt`Toggle agent tap and swipe overlay`}
            >
              {showOverlay ? <EyeIcon aria-hidden /> : <EyeOffIcon aria-hidden />}
              <T>Overlay</T>
            </Button>
            {!simulated ? (
              <>
                <Button
                  size="xs"
                  variant={lowBandwidth ? "secondary" : "ghost"}
                  onClick={() => setLowBandwidth((value) => !value)}
                  title={gt`Lower video bitrate over slow Wi-Fi`}
                >
                  <GaugeIcon aria-hidden />
                  <T>Low BW</T>
                </Button>
                <Button
                  size="xs"
                  variant="ghost"
                  onClick={() => setConnectEpoch((n) => n + 1)}
                  title={gt`Reconnect live stream`}
                >
                  <RefreshCwIcon aria-hidden />
                </Button>
              </>
            ) : null}
            <Button
              size="xs"
              variant={simulated ? "secondary" : "outline"}
              onClick={() => {
                setSimulated((value) => !value);
                setSelectedGestureId(null);
              }}
            >
              {simulated ? <SquareIcon aria-hidden /> : <PlayIcon aria-hidden />}
              {simulated ? <T>Stop sim</T> : <T>Simulate</T>}
            </Button>
            <Button
              size="xs"
              variant="ghost"
              render={<Link to="/settings/devices" />}
              title={gt`Configure Remote iPhone in Settings → Devices`}
            >
              <SettingsIcon aria-hidden />
            </Button>
          </div>
        </div>

        <div
          ref={stageRef}
          className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-black/95 p-3"
        >
          {hasVisual || feedKind === "connecting" ? (
            <div
              className="relative overflow-hidden rounded-3xl bg-black shadow-2xl ring-1 ring-white/15"
              style={{
                width: Math.max(120, Math.round(frame.width)),
                height: Math.max(200, Math.round(frame.height)),
              }}
            >
              <canvas
                ref={canvasRef}
                className={
                  showCanvas && (simulated || feedKind === "hevc" || feedKind === "h264")
                    ? "block size-full object-contain"
                    : "hidden"
                }
              />
              {showMjpeg ? (
                <img
                  src={mjpegUrl}
                  alt={gt`Live iPhone screen`}
                  className="block size-full object-contain select-none"
                  draggable={false}
                  onError={() => {
                    setFeedKind("error");
                    setFeedError(gt`MJPEG stream ended.`);
                  }}
                />
              ) : null}
              {showToolSnapshot && overlayState.latestScreenshot ? (
                <img
                  src={overlayState.latestScreenshot.dataUrl}
                  alt={gt`Latest iPhone screenshot from thread`}
                  className="block size-full object-contain select-none"
                  draggable={false}
                />
              ) : null}
              {feedKind === "connecting" && !simulated ? (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/70 text-xs text-muted-foreground">
                  <Spinner size="sm" />
                  <span>
                    <T>Connecting to iPhone stream…</T>
                  </span>
                </div>
              ) : null}
              {showOverlay ? (
                <RemoteIphoneOverlay
                  screenWidth={pointWidth}
                  screenHeight={pointHeight}
                  activeGesture={activeGesture}
                  recentGestures={recentGestures}
                  replayGeneration={replayGeneration}
                />
              ) : null}
            </div>
          ) : (
            <div className="flex max-w-xs flex-col items-center gap-3 text-center">
              <div className="flex size-10 items-center justify-center rounded-xl bg-white/8 text-white/80">
                <SmartphoneIcon className="size-5" aria-hidden />
              </div>
              <div className="space-y-1">
                <p className="text-sm font-medium text-white">
                  {info?.enabled === false ? (
                    <T>Remote iPhone is turned off</T>
                  ) : (
                    <T>Waiting for iphone-control</T>
                  )}
                </p>
                <p className="text-xs text-white/65">
                  {feedError ?? (
                    <T>
                      Enable Remote iPhone in Settings → Devices and run the iphone-control daemon
                      or viewer to stream your iPhone live here.
                    </T>
                  )}
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2">
                <Button size="sm" variant="default" render={<Link to="/settings/devices" />}>
                  <SettingsIcon aria-hidden />
                  <T>Open Settings</T>
                </Button>
                <Button size="sm" variant="outline" onClick={() => setSimulated(true)}>
                  <PlayIcon aria-hidden />
                  <T>Try Simulated Preview</T>
                </Button>
              </div>
            </div>
          )}
        </div>

        <div className="flex flex-col gap-1.5 border-t border-border/60 bg-card/50 px-3 py-2">
          <div className="flex items-center justify-between gap-2 text-2xs text-muted-foreground">
            <span className="truncate font-mono">
              {overlayState.latestAction ? (
                overlayState.latestAction.label
              ) : (
                <T>
                  <Var>{Math.round(pointWidth)}</Var>×<Var>{Math.round(pointHeight)}</Var> pt ·
                  Waiting for agent gestures
                </T>
              )}
            </span>
            {simulated ? (
              <div className="flex shrink-0 items-center gap-1">
                <Button size="xs" variant="outline" onClick={triggerDemoTap}>
                  <T>Demo tap</T>
                </Button>
                <Button size="xs" variant="outline" onClick={triggerDemoSwipe}>
                  <T>Demo swipe</T>
                </Button>
              </div>
            ) : (
              <span className="shrink-0 font-mono text-3xs">
                <T>
                  <Var>{Math.round(pointWidth)}</Var>×<Var>{Math.round(pointHeight)}</Var> pt
                </T>
              </span>
            )}
          </div>

          {recentGestures.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1">
              {recentGestures.map((gesture) => {
                const isSelected = activeGesture?.id === gesture.id;
                return (
                  <Button
                    key={gesture.id}
                    size="xs"
                    variant={isSelected ? "secondary" : "ghost"}
                    onClick={() => {
                      setSelectedGestureId(gesture.id);
                      setReplayGeneration((n) => n + 1);
                    }}
                  >
                    {gestureChipLabel(gesture, resolveMessage)}
                  </Button>
                );
              })}
            </div>
          ) : null}
        </div>
      </div>
    </PreviewPanelShell>
  );
}
