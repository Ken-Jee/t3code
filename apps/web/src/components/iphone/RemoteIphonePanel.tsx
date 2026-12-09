import {
  AuthSettingsWriteScope,
  type ScopedThreadRef,
  type ThreadId,
  type TurnItemId,
} from "@t3tools/contracts";
import {
  extractIphoneControlActivity,
  extractIphoneToolOutputImageCount,
  normalizeIphoneControlToolName,
  type IphoneControlGesture,
} from "@t3tools/shared/iphoneControlOverlay";
import { Link } from "@tanstack/react-router";
import { msg, T, useGT, useMessages } from "gt-react";
import {
  CheckIcon,
  CopyIcon,
  EyeIcon,
  EyeOffIcon,
  GaugeIcon,
  MoreHorizontalIcon,
  PlayIcon,
  RefreshCwIcon,
  SettingsIcon,
  SmartphoneIcon,
  SquareIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { useAssetUrls } from "~/assets/assetUrls";
import { fitDeviceFrame } from "~/components/device/deviceFrameLayout";
import { PreviewPanelShell, type PreviewPanelMode } from "~/components/preview/PreviewPanelShell";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "~/components/ui/menu";
import { Spinner } from "~/components/ui/spinner";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { m, type MessageResolver } from "~/i18n/messages";
import { observeResize } from "~/lib/observeResize";
import { cn } from "~/lib/utils";
import { useThreadShell, useThreadVisibleTurnItems } from "~/state/entities";
import {
  iphoneControlEndpointUrl,
  renewIphoneControlAccess,
  useIphoneControlAccess,
} from "~/state/iphoneControl";
import { formatEnvironmentQueryError } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { useEnvironmentScope } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";
import { toastManager } from "~/components/ui/toast";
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
  | "reconnecting"
  | "hevc"
  | "h264"
  | "mjpeg"
  | "poll"
  | "tool-snapshot"
  | "simulated"
  | "error";

const DEFAULT_POINT_WIDTH = 430;
const DEFAULT_POINT_HEIGHT = 932;
const RECONNECT_DELAYS_MS = [1000, 2000, 5000] as const;

const DYNAMIC_ISLAND_PORTRAIT_SIZES: ReadonlyArray<readonly [number, number]> = [
  [393, 852],
  [402, 874],
  [430, 932],
  [440, 956],
];

const hasDynamicIsland = (widthPt: number, heightPt: number, simulated: boolean): boolean => {
  if (simulated) return true;
  const pw = Math.round(Math.min(widthPt, heightPt));
  const ph = Math.round(Math.max(widthPt, heightPt));
  return DYNAMIC_ISLAND_PORTRAIT_SIZES.some(
    ([w, h]) => Math.abs(pw - w) <= 4 && Math.abs(ph - h) <= 6,
  );
};

interface BezelGeometry {
  readonly bodyWidth: number;
  readonly bodyHeight: number;
  readonly screenWidth: number;
  readonly screenHeight: number;
  readonly band: number;
  readonly glass: number;
  readonly bezel: number;
  readonly screenRadius: number;
  readonly glassRadius: number;
  readonly bodyRadius: number;
}

const computeBezelGeometry = (
  screenAspect: number,
  stageWidth: number,
  stageHeight: number,
  rightInset: number,
): BezelGeometry => {
  const usableW = Math.max(140, stageWidth - rightInset - 28);
  const usableH = Math.max(240, stageHeight - 24);
  // Total bezel is ~0.048 * sw on each side; derive body aspect from screen aspect.
  const bodyAspect = (screenAspect * (1 + 0.096)) / (1 + 0.096 * screenAspect);
  const fitted = fitDeviceFrame(bodyAspect, usableW, usableH, 0);
  const bodyWidth = Math.max(150, Math.round(fitted.width));
  const bodyHeight = Math.max(280, Math.round(fitted.height));
  const band = Math.max(2, Math.round(bodyWidth * 0.011));
  const glass = Math.max(4, Math.round(bodyWidth * 0.032));
  const bezel = band + glass;
  const screenWidth = Math.max(120, bodyWidth - bezel * 2);
  const screenHeight = Math.max(220, bodyHeight - bezel * 2);
  const shortSide = Math.min(screenWidth, screenHeight);
  const screenRadius = Math.round(shortSide * 0.14);
  return {
    bodyWidth,
    bodyHeight,
    screenWidth,
    screenHeight,
    band,
    glass,
    bezel,
    screenRadius,
    glassRadius: screenRadius + glass,
    bodyRadius: screenRadius + bezel,
  };
};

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

function swipeDirectionLabel(
  gesture: Extract<IphoneControlGesture, { kind: "swipe" }>,
  resolve: MessageResolver,
): string {
  const dx = gesture.toX - gesture.fromX;
  const dy = gesture.toY - gesture.fromY;
  if (Math.abs(dx) >= Math.abs(dy)) {
    return dx < 0 ? resolve(msg("Swiped left")) : resolve(msg("Swiped right"));
  }
  return dy < 0 ? resolve(msg("Scrolled down")) : resolve(msg("Scrolled up"));
}

function gestureHumanLabel(gesture: IphoneControlGesture, resolve: MessageResolver = m): string {
  if (gesture.kind === "tap") {
    return gesture.label
      ? resolve(msg`Tap “${{ label: gesture.label }}”`)
      : resolve(msg("Tapped screen"));
  }
  if (gesture.kind === "long_press") {
    return resolve(msg("Long pressed"));
  }
  return swipeDirectionLabel(gesture, resolve);
}

function CopyCommandRow(props: { readonly command: string }) {
  const gt = useGT();
  const [copied, setCopied] = useState(false);

  const copy = () => {
    void navigator.clipboard.writeText(props.command).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1400);
    });
  };

  return (
    <div className="flex min-w-0 items-center gap-1 rounded-lg border border-white/10 bg-white/5 py-1 pr-1 pl-2.5">
      <code className="min-w-0 flex-1 truncate font-mono text-2xs text-white/85">
        {props.command}
      </code>
      <button
        type="button"
        onClick={copy}
        className="flex size-6 shrink-0 items-center justify-center rounded-md text-white/60 transition-colors hover:bg-white/10 hover:text-white"
        aria-label={gt`Copy command`}
      >
        {copied ? (
          <CheckIcon className="size-3.5 text-success" />
        ) : (
          <CopyIcon className="size-3.5" />
        )}
      </button>
    </div>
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
  const canConfigure = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings, {
    reportFailure: false,
  });

  const threadShell = useThreadShell(props.threadRef);
  const visibleItems = useThreadVisibleTurnItems(threadShell ? props.threadRef : null);
  const turnItems = visibleItems.map((entry) => entry.item);
  const overlayState = extractIphoneControlActivity(turnItems);

  const isAgentDriving = turnItems.some(
    (item) =>
      item.type === "dynamic_tool" &&
      (item.status === "running" || item.status === "pending") &&
      normalizeIphoneControlToolName(item.toolName) !== null,
  );

  // Resolve the latest `tool-output-image` asset so snapshot fallback works even with wire compaction.
  let latestToolShotAsset: {
    readonly _tag: "tool-output-image";
    readonly threadId: ThreadId;
    readonly itemId: TurnItemId;
    readonly index: number;
  } | null = null;
  let totalToolShots = 0;
  for (const item of turnItems) {
    if (item.type !== "dynamic_tool" || item.status === "failed") continue;
    if (normalizeIphoneControlToolName(item.toolName) === null) continue;
    const count = extractIphoneToolOutputImageCount(item.output);
    if (count > 0) {
      totalToolShots += count;
      latestToolShotAsset = {
        _tag: "tool-output-image",
        threadId: item.threadId,
        itemId: item.id,
        index: count - 1,
      };
    }
  }
  const latestShotUrls = useAssetUrls(
    environmentId,
    latestToolShotAsset ? [latestToolShotAsset] : [],
  );
  const latestToolShotUrl = latestShotUrls[0] ?? overlayState.latestScreenshot?.dataUrl ?? null;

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
  const [enabling, setEnabling] = useState(false);
  const [showRemoteForm, setShowRemoteForm] = useState(false);
  const [remoteUrlInput, setRemoteUrlInput] = useState("http://127.0.0.1:8200");
  const [remoteTokenInput, setRemoteTokenInput] = useState("");
  const [recentDriveGlow, setRecentDriveGlow] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const prevGestureCountRef = useRef(0);
  const prevShotCountRef = useRef(totalToolShots);
  const [shutterCount, setShutterCount] = useState(0);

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
  const recentGestures = allGestures.slice(-8);
  const simActiveLabel =
    overlayState.latestAction?.label ??
    (latestGesture ? gestureHumanLabel(latestGesture, resolveMessage) : null);

  // Keep a 1.5s ambient rim glow after new gestures arrive, and clear replay selection on new live gestures.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reacts to incoming tool gestures/screenshots for transient rim glow and shutter flash
  useEffect(() => {
    if (allGestures.length > prevGestureCountRef.current) {
      setSelectedGestureId(null);
      setReplayGeneration((n) => n + 1);
      setRecentDriveGlow(true);
      const timer = window.setTimeout(() => setRecentDriveGlow(false), 1500);
      prevGestureCountRef.current = allGestures.length;
      return () => window.clearTimeout(timer);
    }
    prevGestureCountRef.current = allGestures.length;
    return undefined;
  }, [allGestures.length]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fires one-shot shutter flash when a new iPhone screenshot tool completes
  useEffect(() => {
    if (totalToolShots > prevShotCountRef.current) {
      setShutterCount((n) => n + 1);
    }
    prevShotCountRef.current = totalToolShots;
  }, [totalToolShots]);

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

  const effectiveFeedKind: ActiveFeedKind =
    !simulated &&
    (feedKind === "idle" || feedKind === "error") &&
    latestToolShotUrl !== null &&
    info?.enabled !== false
      ? "tool-snapshot"
      : feedKind;

  const isLiveVisual =
    simulated ||
    effectiveFeedKind === "hevc" ||
    effectiveFeedKind === "h264" ||
    effectiveFeedKind === "mjpeg" ||
    effectiveFeedKind === "poll" ||
    effectiveFeedKind === "reconnecting" ||
    effectiveFeedKind === "tool-snapshot";

  const showRail = isLiveVisual && stageSize.width >= 340;
  const bezel = computeBezelGeometry(
    pointWidth / pointHeight,
    stageSize.width,
    stageSize.height,
    showRail ? 52 : 0,
  );
  const showIsland =
    !landscape && hasDynamicIsland(basePointWidth, basePointHeight, simulated || !isLiveVisual);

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

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- connects to the server's live iphone-control bridge with automatic retry on drop and polling while waiting for setup
  useEffect(() => {
    if (simulated || !props.visible || !access) return;

    const controller = new AbortController();
    let decoder: VideoDecoder | null = null;
    let ackTimer: ReturnType<typeof setInterval> | null = null;
    let fpsTimer: ReturnType<typeof setInterval> | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;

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

    const run = async (retryAttempt: number) => {
      if (controller.signal.aborted) return;
      setFeedKind(retryAttempt > 0 ? "reconnecting" : "connecting");
      setFeedError(null);
      setMjpegUrl(null);
      if (retryAttempt === 0) setMeasuredFps(null);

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
            : m(msg("Could not reach the Remote iPhone bridge."));
      }

      if (controller.signal.aborted) return;
      if (!nextInfo || infoError !== null) {
        setInfo(null);
        setFeedKind("error");
        setFeedError(infoError ?? m(msg("Could not reach the Remote iPhone bridge.")));
        return;
      }
      setInfo(nextInfo);
      setStreamRotation(nextInfo.rotation);

      if (!nextInfo.enabled || !nextInfo.connected || !nextInfo.udid) {
        setFeedKind("idle");
        setFeedError(nextInfo.warning);
        // Auto-recheck every 2.5s while enabled and waiting for device so the screen wakes up automatically.
        if (nextInfo.enabled && !controller.signal.aborted) {
          retryTimer = setTimeout(() => void run(0), 2500);
        }
        return;
      }

      const nextFeedId = () => `${connectEpoch}-${retryAttempt}-${randomFeedId()}`;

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
          // Connection ended or aborted; caller decides whether to retry or fall back.
        }
        reader.releaseLock();
        stopVideoResources();
        return gotFirstFrame;
      };

      const scheduleReconnect = (label: string) => {
        const delay = RECONNECT_DELAYS_MS[retryAttempt];
        if (delay !== undefined && !controller.signal.aborted) {
          setFeedKind("reconnecting");
          retryTimer = setTimeout(() => void run(retryAttempt + 1), delay);
          return;
        }
        setFeedKind("error");
        setFeedError(label);
      };

      if (nextInfo.deviceVideo) {
        const hadFrames = await tryWebCodecs(true);
        if (controller.signal.aborted) return;
        if (hadFrames) {
          scheduleReconnect(m(msg("Video stream disconnected.")));
          return;
        }
      }

      if (nextInfo.video) {
        const hadFrames = await tryWebCodecs(false);
        if (controller.signal.aborted) return;
        if (hadFrames) {
          scheduleReconnect(m(msg("Video stream disconnected.")));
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

    void run(0);

    return () => {
      controller.abort();
      if (retryTimer !== null) clearTimeout(retryTimer);
      stopVideoResources();
    };
  }, [simulated, props.visible, access, environmentId, lowBandwidth, connectEpoch]);

  const enableRemoteIphone = async () => {
    setEnabling(true);
    const result = await updateSettings({
      environmentId,
      input: { patch: { iphoneControl: { enabled: true } } },
    });
    setEnabling(false);
    if (result._tag === "Failure") {
      toastManager.add({
        type: "error",
        title: gt`Couldn't enable Remote iPhone`,
        description: formatEnvironmentQueryError(result.cause),
      });
    } else {
      setConnectEpoch((n) => n + 1);
    }
  };

  const connectRemoteViewer = async () => {
    const trimmedUrl = remoteUrlInput.trim();
    if (!trimmedUrl) return;
    setEnabling(true);
    const result = await updateSettings({
      environmentId,
      input: {
        patch: {
          iphoneControl: {
            enabled: true,
            connectionMode: "remote",
            viewerUrl: trimmedUrl,
            ...(remoteTokenInput.trim() ? { viewerToken: remoteTokenInput.trim() } : {}),
          },
        },
      },
    });
    setEnabling(false);
    if (result._tag === "Failure") {
      toastManager.add({
        type: "error",
        title: gt`Couldn't connect viewer`,
        description: formatEnvironmentQueryError(result.cause),
      });
    } else {
      setShowRemoteForm(false);
      setConnectEpoch((n) => n + 1);
    }
  };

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
      seconds: 0.35,
      hold: 0,
      status: "completed",
    };
    setDemoGestures((prev) => [...prev.slice(-7), swipe]);
    setSelectedGestureId(null);
    setReplayGeneration((n) => n + 1);
  };

  const showCanvas =
    simulated ||
    effectiveFeedKind === "hevc" ||
    effectiveFeedKind === "h264" ||
    effectiveFeedKind === "reconnecting" ||
    effectiveFeedKind === "connecting";
  const showMjpeg =
    !simulated &&
    (effectiveFeedKind === "mjpeg" || effectiveFeedKind === "poll") &&
    mjpegUrl !== null;
  const showToolSnapshot =
    !simulated && !showMjpeg && effectiveFeedKind === "tool-snapshot" && latestToolShotUrl !== null;

  const isLowFpsFallback =
    effectiveFeedKind === "poll" ||
    effectiveFeedKind === "mjpeg" ||
    effectiveFeedKind === "tool-snapshot";

  const metricsText = (() => {
    switch (effectiveFeedKind) {
      case "hevc":
        return measuredFps !== null && measuredFps > 0 ? `HEVC · ${measuredFps} fps` : "HEVC";
      case "h264":
        return measuredFps !== null && measuredFps > 0 ? `H.264 · ${measuredFps} fps` : "H.264";
      case "mjpeg":
        return gt`Low frame rate · MJPEG`;
      case "poll":
        return gt`Low frame rate`;
      case "tool-snapshot":
        return gt`Snapshot`;
      case "simulated":
        return measuredFps !== null ? gt`Simulated · ${{ fps: measuredFps }} fps` : gt`Simulated`;
      case "connecting":
        return gt`Connecting…`;
      case "reconnecting":
        return gt`Reconnecting…`;
      default:
        return null;
    }
  })();

  const statusDotClass =
    effectiveFeedKind === "hevc" || effectiveFeedKind === "h264" || effectiveFeedKind === "mjpeg"
      ? "bg-success"
      : effectiveFeedKind === "simulated" ||
          effectiveFeedKind === "poll" ||
          effectiveFeedKind === "reconnecting"
        ? "bg-warning"
        : effectiveFeedKind === "error"
          ? "bg-destructive"
          : "bg-muted-foreground/50";

  const isDrivingGlow = isAgentDriving || recentDriveGlow;

  const renderMoreMenu = () => (
    <Menu>
      <MenuTrigger
        render={
          <Button size="icon-xs" variant="ghost-muted" aria-label={gt`More Remote iPhone options`}>
            <MoreHorizontalIcon className="size-4" aria-hidden />
          </Button>
        }
      />
      <MenuPopup side="left" align="end">
        {!simulated ? (
          <MenuItem onClick={() => setLowBandwidth((v) => !v)}>
            <GaugeIcon className="size-3.5" aria-hidden />
            {lowBandwidth ? <T>Standard bandwidth</T> : <T>Lower bandwidth</T>}
          </MenuItem>
        ) : (
          <>
            <MenuItem onClick={triggerDemoTap}>
              <PlayIcon className="size-3.5" aria-hidden />
              <T>Demo tap</T>
            </MenuItem>
            <MenuItem onClick={triggerDemoSwipe}>
              <PlayIcon className="size-3.5" aria-hidden />
              <T>Demo swipe</T>
            </MenuItem>
            <MenuSeparator />
          </>
        )}
        <MenuItem
          onClick={() => {
            setSimulated((value) => !value);
            setSelectedGestureId(null);
          }}
        >
          {simulated ? (
            <SquareIcon className="size-3.5" aria-hidden />
          ) : (
            <SmartphoneIcon className="size-3.5" aria-hidden />
          )}
          {simulated ? <T>Exit simulated iPhone</T> : <T>Simulated iPhone</T>}
        </MenuItem>
        <MenuSeparator />
        <MenuItem render={<Link to="/settings/devices" />}>
          <SettingsIcon className="size-3.5" aria-hidden />
          <T>Remote iPhone settings</T>
        </MenuItem>
      </MenuPopup>
    </Menu>
  );

  return (
    <PreviewPanelShell mode={props.mode}>
      <div
        className="group/stage relative flex h-full min-h-0 flex-col overflow-hidden bg-background select-none"
        style={{
          backgroundImage:
            "radial-gradient(55% 45% at 50% 44%, rgb(255 255 255 / 0.045), transparent 72%)",
        }}
      >
        {/* Borderless top status overlay */}
        <div className="pointer-events-none z-20 flex items-center justify-between gap-2 px-3.5 pt-2.5 pb-1">
          <div className="flex min-w-0 items-center gap-2 text-xs">
            <span className={cn("size-1.5 shrink-0 rounded-full", statusDotClass)} aria-hidden />
            <span className="truncate font-medium text-foreground">
              {simulated ? <T>Simulated iPhone</T> : info?.name ? info.name : <T>Remote iPhone</T>}
            </span>
            {info?.iosVersion && !simulated ? (
              <span className="shrink-0 text-muted-foreground">{`iOS ${info.iosVersion}`}</span>
            ) : !isLiveVisual && feedKind !== "connecting" ? (
              <span className="shrink-0 text-muted-foreground">
                {info?.enabled === false ? <T>Off</T> : <T>Not connected</T>}
              </span>
            ) : null}
          </div>

          <div className="pointer-events-auto flex shrink-0 items-center gap-1.5">
            {metricsText ? (
              <Tooltip>
                <TooltipTrigger
                  render={
                    <span
                      className={cn(
                        "font-mono text-2xs tabular-nums transition-opacity duration-200",
                        isLowFpsFallback
                          ? "text-warning opacity-100"
                          : "text-muted-foreground/75 opacity-70 group-hover/stage:opacity-100",
                      )}
                    >
                      {metricsText}
                    </span>
                  }
                />
                <TooltipPopup side="bottom">
                  {gt`${{ width: Math.round(pointWidth) }}×${{ height: Math.round(pointHeight) }} pt`}
                </TooltipPopup>
              </Tooltip>
            ) : null}
            {isLiveVisual && !showRail ? renderMoreMenu() : null}
          </div>
        </div>

        {/* Main floating iPhone simulator stage */}
        <div
          ref={stageRef}
          className={cn(
            "relative flex min-h-0 flex-1 items-center justify-center overflow-hidden px-3 py-2",
            showRail && "pr-14",
          )}
        >
          {/* Floating iPhone Hardware Bezel */}
          <div
            className="relative shrink-0 transition-shadow duration-300"
            style={{
              width: bezel.bodyWidth,
              height: bezel.bodyHeight,
              borderRadius: bezel.bodyRadius,
              padding: bezel.band,
              background:
                "linear-gradient(145deg, #767982 0%, #35373e 15%, #1d1e22 50%, #34363c 85%, #6e7179 100%)",
              boxShadow: isDrivingGlow
                ? "inset 0 0 0 0.5px rgb(255 255 255 / 0.28), 0 0 0 1px color-mix(in oklab, var(--primary) 58%, transparent), 0 0 38px -6px color-mix(in oklab, var(--primary) 52%, transparent)"
                : "inset 0 0 0 0.5px rgb(255 255 255 / 0.22), 0 0 0 0.5px rgb(0 0 0 / 0.9), 0 28px 56px -22px rgb(0 0 0 / 0.45)",
            }}
          >
            {/* Hardware side buttons (portrait only) */}
            {!landscape ? (
              <>
                <span
                  aria-hidden
                  className="pointer-events-none absolute -left-0.5 w-0.5 rounded-l-full bg-white/35"
                  style={{ top: "19%", height: "3.8%" }}
                />
                <span
                  aria-hidden
                  className="pointer-events-none absolute -left-0.5 w-0.5 rounded-l-full bg-white/35"
                  style={{ top: "27.5%", height: "6.8%" }}
                />
                <span
                  aria-hidden
                  className="pointer-events-none absolute -left-0.5 w-0.5 rounded-l-full bg-white/35"
                  style={{ top: "36.8%", height: "6.8%" }}
                />
                <span
                  aria-hidden
                  className="pointer-events-none absolute -right-0.5 w-0.5 rounded-r-full bg-white/35"
                  style={{ top: "28.5%", height: "10.5%" }}
                />
              </>
            ) : null}

            {/* Inner black OLED glass bezel */}
            <div
              className="relative size-full overflow-hidden bg-black"
              style={{
                borderRadius: bezel.glassRadius,
                padding: bezel.glass,
                backgroundImage:
                  "linear-gradient(155deg, rgb(255 255 255 / 0.07), transparent 28%)",
              }}
            >
              {/* Active display viewport */}
              <div
                className="relative size-full overflow-hidden bg-black"
                style={{ borderRadius: bezel.screenRadius }}
              >
                {/* Live stream media */}
                <canvas
                  ref={canvasRef}
                  className={cn(
                    "block size-full object-cover transition-opacity duration-300",
                    showCanvas &&
                      (simulated ||
                        feedKind === "hevc" ||
                        feedKind === "h264" ||
                        feedKind === "reconnecting")
                      ? feedKind === "reconnecting"
                        ? "opacity-45 grayscale"
                        : "opacity-100"
                      : "hidden",
                  )}
                />
                {showMjpeg ? (
                  <img
                    src={mjpegUrl}
                    alt={gt`Live iPhone screen`}
                    className="block size-full object-cover select-none"
                    draggable={false}
                    onError={() => {
                      setFeedKind("error");
                      setFeedError(gt`MJPEG stream ended.`);
                    }}
                  />
                ) : null}
                {showToolSnapshot && latestToolShotUrl ? (
                  <img
                    src={latestToolShotUrl}
                    alt={gt`Latest iPhone screenshot from thread`}
                    className="block size-full object-cover select-none"
                    draggable={false}
                  />
                ) : null}

                {/* Dynamic Island cutout */}
                {showIsland ? (
                  <div
                    aria-hidden
                    className="pointer-events-none absolute left-1/2 z-10 -translate-x-1/2 rounded-full bg-black"
                    style={{
                      width: Math.round(bezel.screenWidth * 0.305),
                      height: Math.round(bezel.screenWidth * 0.088),
                      top: Math.round(bezel.screenWidth * 0.028),
                    }}
                  />
                ) : null}

                {/* Connecting / Reconnecting overlay */}
                {(feedKind === "connecting" || feedKind === "reconnecting") && !simulated ? (
                  <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-2 bg-black/55 text-xs text-white/80 backdrop-blur-xs">
                    <Spinner size="sm" />
                    <span>
                      {feedKind === "reconnecting" ? <T>Reconnecting…</T> : <T>Connecting…</T>}
                    </span>
                  </div>
                ) : null}

                {/* Inline zero-friction setup right inside the iPhone screen */}
                {!isLiveVisual && feedKind !== "connecting" ? (
                  <div
                    className="absolute inset-0 z-20 flex flex-col justify-between px-5 pt-14 pb-5 text-white"
                    style={{
                      background: "linear-gradient(180deg, #121318 0%, #090a0d 100%)",
                    }}
                  >
                    <div className="space-y-4">
                      <div className="space-y-1.5">
                        <h3 className="text-base font-semibold tracking-tight text-white">
                          <T>Connect your iPhone</T>
                        </h3>
                        <p className="text-xs leading-relaxed text-white/60">
                          <T>Stream it here and let agents tap, swipe, and take screenshots.</T>
                        </p>
                      </div>

                      {info?.enabled === false ? (
                        <div className="space-y-3 pt-1">
                          {canConfigure ? (
                            <Button
                              size="sm"
                              className="w-full"
                              disabled={enabling}
                              onClick={() => void enableRemoteIphone()}
                            >
                              {enabling ? <Spinner size="xs" /> : null}
                              <T>Turn on</T>
                            </Button>
                          ) : (
                            <p className="text-xs text-white/55">
                              <T>Remote iPhone is off on this server.</T>
                            </p>
                          )}
                        </div>
                      ) : !showRemoteForm ? (
                        <div className="space-y-3 pt-1 text-xs">
                          <div className="flex items-start gap-2.5">
                            <span className="mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full bg-primary/20 text-3xs font-semibold text-primary">
                              1
                            </span>
                            <div className="min-w-0 flex-1 space-y-1.5">
                              <p className="font-medium text-white/90">
                                <T>Start iphone-control</T>
                              </p>
                              <CopyCommandRow command="brew install derrors/tap/iphone-control" />
                              <CopyCommandRow command="iphone-control" />
                            </div>
                          </div>

                          <div className="flex items-start gap-2.5 opacity-60">
                            <span className="mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full bg-white/10 text-3xs font-semibold text-white/70">
                              2
                            </span>
                            <p className="pt-0.5 text-white/80">
                              <T>Unlock your iPhone and tap Trust</T>
                            </p>
                          </div>

                          {feedError ? (
                            <p className="line-clamp-2 text-2xs text-white/45">{feedError}</p>
                          ) : null}

                          <div className="flex items-center gap-2 pt-1 text-2xs text-white/50">
                            <Spinner size="xs" />
                            <span>
                              <T>Checking automatically…</T>
                            </span>
                            <button
                              type="button"
                              onClick={() => setConnectEpoch((n) => n + 1)}
                              className="ml-auto font-medium text-white/80 hover:text-white"
                            >
                              <T>Check now</T>
                            </button>
                          </div>
                        </div>
                      ) : null}

                      {showRemoteForm && canConfigure ? (
                        <div className="space-y-2.5 pt-1">
                          <Input
                            size="sm"
                            value={remoteUrlInput}
                            onChange={(event) => setRemoteUrlInput(event.target.value)}
                            placeholder="http://127.0.0.1:8200"
                            aria-label={gt`Viewer URL`}
                          />
                          <Input
                            size="sm"
                            type="password"
                            value={remoteTokenInput}
                            onChange={(event) => setRemoteTokenInput(event.target.value)}
                            placeholder={gt`Viewer token`}
                            aria-label={gt`Viewer token`}
                          />
                          <div className="flex items-center gap-2">
                            <Button
                              size="sm"
                              className="flex-1"
                              disabled={enabling}
                              onClick={() => void connectRemoteViewer()}
                            >
                              {enabling ? <Spinner size="xs" /> : null}
                              <T>Connect</T>
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => setShowRemoteForm(false)}
                            >
                              <T>Back</T>
                            </Button>
                          </div>
                        </div>
                      ) : null}
                    </div>

                    <div className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-center text-2xs text-white/50">
                      {canConfigure && !showRemoteForm ? (
                        <>
                          <button
                            type="button"
                            onClick={() => setShowRemoteForm(true)}
                            className="transition-colors hover:text-white"
                          >
                            <T>Viewer URL?</T>
                          </button>
                          <span aria-hidden>·</span>
                        </>
                      ) : null}
                      <button
                        type="button"
                        onClick={() => setSimulated(true)}
                        className="transition-colors hover:text-white"
                      >
                        <T>Try simulated iPhone</T>
                      </button>
                    </div>
                  </div>
                ) : null}

                {/* Agent touch & swipe overlay */}
                {showOverlay && isLiveVisual ? (
                  <RemoteIphoneOverlay
                    screenWidth={pointWidth}
                    screenHeight={pointHeight}
                    displayWidthPx={bezel.screenWidth}
                    activeGesture={activeGesture}
                    replayGeneration={replayGeneration}
                    shutterCount={shutterCount}
                  />
                ) : null}
              </div>
            </div>
          </div>

          {/* Floating right-edge control rail matching T3's DeviceControlsRail */}
          {showRail ? (
            <aside
              aria-label={gt`Remote iPhone controls`}
              className="pointer-events-none absolute inset-y-0 right-0 z-20 flex w-14 flex-col items-center justify-center py-3 pr-2"
            >
              <div className="pointer-events-auto flex flex-col items-center gap-1 rounded-full border border-border/50 bg-background/85 p-1.5 shadow-sm backdrop-blur-md">
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <Button
                        size="icon-xs"
                        variant={showOverlay ? "secondary" : "ghost-muted"}
                        onClick={() => setShowOverlay((v) => !v)}
                        aria-label={gt`Toggle agent touch overlay`}
                      >
                        {showOverlay ? (
                          <EyeIcon className="size-4" aria-hidden />
                        ) : (
                          <EyeOffIcon className="size-4" aria-hidden />
                        )}
                      </Button>
                    }
                  />
                  <TooltipPopup side="left">
                    {showOverlay ? <T>Hide agent touches</T> : <T>Show agent touches</T>}
                  </TooltipPopup>
                </Tooltip>

                {!simulated ? (
                  <Tooltip>
                    <TooltipTrigger
                      render={
                        <Button
                          size="icon-xs"
                          variant="ghost-muted"
                          onClick={() => setConnectEpoch((n) => n + 1)}
                          aria-label={gt`Reconnect live stream`}
                        >
                          <RefreshCwIcon className="size-4" aria-hidden />
                        </Button>
                      }
                    />
                    <TooltipPopup side="left">
                      <T>Reconnect</T>
                    </TooltipPopup>
                  </Tooltip>
                ) : null}

                <div className="my-0.5 h-px w-4 bg-border/60" aria-hidden />
                {renderMoreMenu()}
              </div>
            </aside>
          ) : null}
        </div>

        {/* Minimal floating step caption + clickable replay dots below the phone */}
        {isLiveVisual && (activeGesture || simulated) ? (
          <div className="z-20 flex flex-col items-center gap-1.5 px-3 pt-0.5 pb-2.5">
            {activeGesture ? (
              <div className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-border/60 bg-card/90 px-2.5 py-1 text-xs text-foreground shadow-xs backdrop-blur-xs">
                <span className="size-1.5 shrink-0 rounded-full bg-primary" aria-hidden />
                <span className="truncate font-medium">
                  {gestureHumanLabel(activeGesture, resolveMessage)}
                </span>
              </div>
            ) : simulated ? (
              <div className="flex items-center gap-1.5">
                <Button size="xs" variant="outline" onClick={triggerDemoTap}>
                  <T>Demo tap</T>
                </Button>
                <Button size="xs" variant="outline" onClick={triggerDemoSwipe}>
                  <T>Demo swipe</T>
                </Button>
              </div>
            ) : null}

            {recentGestures.length > 1 ? (
              <div
                className="flex items-center gap-1.5"
                role="group"
                aria-label={gt`Recent gestures`}
              >
                {recentGestures.map((gesture) => {
                  const isCurrent = activeGesture?.id === gesture.id;
                  return (
                    <Tooltip key={gesture.id}>
                      <TooltipTrigger
                        render={
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedGestureId(gesture.id);
                              setReplayGeneration((n) => n + 1);
                            }}
                            aria-label={gestureHumanLabel(gesture, resolveMessage)}
                            className={cn(
                              "h-1.5 rounded-full transition-all duration-200",
                              isCurrent
                                ? "w-4 bg-primary"
                                : "w-1.5 bg-foreground/20 hover:bg-foreground/45",
                            )}
                          />
                        }
                      />
                      <TooltipPopup side="top">
                        {gestureHumanLabel(gesture, resolveMessage)}
                      </TooltipPopup>
                    </Tooltip>
                  );
                })}
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </PreviewPanelShell>
  );
}
