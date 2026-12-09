import type { IphoneControlGesture } from "@t3tools/shared/iphoneControlOverlay";
import { useGT } from "gt-react";

const clampPercent = (value: number, max: number): number => {
  if (!Number.isFinite(value) || !Number.isFinite(max) || max <= 0) return 50;
  return Math.min(100, Math.max(0, (value / max) * 100));
};

// One-shot animations avoid continuous GPU repaints on high-refresh displays.
const OVERLAY_KEYFRAMES = `
@keyframes t3IphoneTapRipple {
  0% { transform: translate(-50%, -50%) scale(0.85); opacity: 0.65; }
  100% { transform: translate(-50%, -50%) scale(2.05); opacity: 0; }
}
@keyframes t3IphoneTapAppear {
  0% { transform: translate(-50%, -50%) scale(0.65); opacity: 0; }
  18% { transform: translate(-50%, -50%) scale(1); opacity: 1; }
  82% { transform: translate(-50%, -50%) scale(1); opacity: 0.92; }
  100% { transform: translate(-50%, -50%) scale(0.95); opacity: 0.65; }
}
@keyframes t3IphoneSwipeRibbon {
  0% { stroke-dashoffset: 100; opacity: 0.2; }
  75% { stroke-dashoffset: 0; opacity: 0.95; }
  100% { stroke-dashoffset: 0; opacity: 0.55; }
}
@keyframes t3IphoneShutterFlash {
  0% { opacity: 0; }
  25% { opacity: 0.32; }
  100% { opacity: 0; }
}
@media (prefers-reduced-motion: reduce) {
  [data-iphone-anim] { animation: none !important; transition: none !important; }
}
`;

export function RemoteIphoneOverlay(props: {
  readonly screenWidth: number;
  readonly screenHeight: number;
  readonly displayWidthPx: number;
  readonly activeGesture: IphoneControlGesture | null;
  readonly replayGeneration: number;
  readonly shutterCount?: number;
}) {
  const gt = useGT();
  const { screenWidth, screenHeight, displayWidthPx, activeGesture, replayGeneration } = props;
  const shutterCount = props.shutterCount ?? 0;

  if (!activeGesture && shutterCount === 0) return null;

  const dotPx = Math.max(20, Math.round(displayWidthPx * 0.102));

  const labelPosition = (xPt: number, yPt: number, boundsTopPt?: number) => {
    const leftPct = Math.min(82, Math.max(18, clampPercent(xPt, screenWidth)));
    const anchorY = boundsTopPt !== undefined ? boundsTopPt : yPt;
    const anchorPct = clampPercent(anchorY, screenHeight);
    const flipBelow = anchorPct < 11;
    const topPct = flipBelow ? Math.min(92, anchorPct + 6.5) : Math.max(4, anchorPct - 5.2);
    return { leftPct, topPct };
  };

  return (
    <div
      className="pointer-events-none absolute inset-0 overflow-hidden"
      aria-label={gt`Agent touch overlay`}
    >
      <style>{OVERLAY_KEYFRAMES}</style>

      {shutterCount > 0 ? (
        <div
          key={`shutter:${shutterCount}`}
          data-iphone-anim
          className="absolute inset-0 bg-white"
          style={{ animation: "t3IphoneShutterFlash 220ms ease-out forwards" }}
        />
      ) : null}

      {activeGesture?.kind === "tap" ? (
        <div key={`active:${activeGesture.id}:${replayGeneration}`}>
          {activeGesture.bounds ? (
            <div
              className="absolute rounded-lg bg-primary/12"
              style={{
                left: `${clampPercent(activeGesture.bounds.x, screenWidth)}%`,
                top: `${clampPercent(activeGesture.bounds.y, screenHeight)}%`,
                width: `${clampPercent(activeGesture.bounds.width, screenWidth)}%`,
                height: `${clampPercent(activeGesture.bounds.height, screenHeight)}%`,
                boxShadow: "inset 0 0 0 1.5px var(--primary)",
              }}
            />
          ) : null}
          <div
            data-iphone-anim
            className="absolute rounded-full border-2 border-primary/80"
            style={{
              width: dotPx,
              height: dotPx,
              left: `${clampPercent(activeGesture.x, screenWidth)}%`,
              top: `${clampPercent(activeGesture.y, screenHeight)}%`,
              animation: "t3IphoneTapRipple 520ms ease-out 1 forwards",
            }}
          />
          <div
            data-iphone-anim
            className="absolute -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary/40 transition-[left,top] duration-200"
            style={{
              width: dotPx,
              height: dotPx,
              left: `${clampPercent(activeGesture.x, screenWidth)}%`,
              top: `${clampPercent(activeGesture.y, screenHeight)}%`,
              boxShadow:
                "0 0 0 2px rgb(255 255 255 / 0.92), 0 0 0 3px rgb(0 0 0 / 0.2), 0 4px 14px rgb(0 0 0 / 0.35)",
              animation: "t3IphoneTapAppear 900ms ease-out 1 forwards",
            }}
          />
          {activeGesture.label ? (
            <div
              className="absolute -translate-x-1/2 rounded-full bg-black/85 px-2.5 py-0.5 text-2xs font-medium whitespace-nowrap text-white shadow-md ring-1 ring-white/12 backdrop-blur-xs"
              style={{
                left: `${labelPosition(activeGesture.x, activeGesture.y, activeGesture.bounds?.y).leftPct}%`,
                top: `${labelPosition(activeGesture.x, activeGesture.y, activeGesture.bounds?.y).topPct}%`,
              }}
            >
              {activeGesture.label}
            </div>
          ) : null}
        </div>
      ) : null}

      {activeGesture?.kind === "long_press" ? (
        <div key={`active:${activeGesture.id}:${replayGeneration}`}>
          <div
            data-iphone-anim
            className="absolute rounded-full border-2 border-warning/85"
            style={{
              width: Math.round(dotPx * 1.25),
              height: Math.round(dotPx * 1.25),
              left: `${clampPercent(activeGesture.x, screenWidth)}%`,
              top: `${clampPercent(activeGesture.y, screenHeight)}%`,
              animation: `t3IphoneTapRipple ${Math.round(Math.min(3, Math.max(0.4, activeGesture.seconds)) * 1000)}ms ease-out 1 forwards`,
            }}
          />
          <div
            data-iphone-anim
            className="absolute -translate-x-1/2 -translate-y-1/2 rounded-full bg-warning/45"
            style={{
              width: dotPx,
              height: dotPx,
              left: `${clampPercent(activeGesture.x, screenWidth)}%`,
              top: `${clampPercent(activeGesture.y, screenHeight)}%`,
              boxShadow: "0 0 0 2px rgb(255 255 255 / 0.92), 0 4px 14px rgb(0 0 0 / 0.35)",
            }}
          />
        </div>
      ) : null}

      {activeGesture?.kind === "swipe" ? (
        <div key={`active:${activeGesture.id}:${replayGeneration}`} className="absolute inset-0">
          <svg
            viewBox={`0 0 ${screenWidth} ${screenHeight}`}
            preserveAspectRatio="none"
            className="absolute inset-0 size-full text-primary"
          >
            <defs>
              <linearGradient
                id={`t3-iphone-swipe-grad-${replayGeneration}`}
                gradientUnits="userSpaceOnUse"
                x1={activeGesture.fromX}
                y1={activeGesture.fromY}
                x2={activeGesture.toX}
                y2={activeGesture.toY}
              >
                <stop offset="0%" stopColor="currentColor" stopOpacity="0.06" />
                <stop offset="100%" stopColor="currentColor" stopOpacity="0.8" />
              </linearGradient>
            </defs>
            <line
              data-iphone-anim
              x1={activeGesture.fromX}
              y1={activeGesture.fromY}
              x2={activeGesture.toX}
              y2={activeGesture.toY}
              stroke={`url(#t3-iphone-swipe-grad-${replayGeneration})`}
              strokeWidth={Math.max(10, screenWidth * 0.036)}
              strokeLinecap="round"
              pathLength={100}
              strokeDasharray={100}
              style={{
                animation: `t3IphoneSwipeRibbon ${Math.round(Math.min(0.8, Math.max(0.28, activeGesture.seconds)) * 1000)}ms ease-out forwards`,
              }}
            />
          </svg>
          <div
            data-iphone-anim
            className="absolute -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary/45"
            style={{
              width: Math.round(dotPx * 0.85),
              height: Math.round(dotPx * 0.85),
              left: `${clampPercent(activeGesture.toX, screenWidth)}%`,
              top: `${clampPercent(activeGesture.toY, screenHeight)}%`,
              boxShadow:
                "0 0 0 2px rgb(255 255 255 / 0.92), 0 0 0 3px rgb(0 0 0 / 0.18), 0 4px 14px rgb(0 0 0 / 0.35)",
            }}
          />
        </div>
      ) : null}
    </div>
  );
}
