import type { IphoneControlGesture } from "@t3tools/shared/iphoneControlOverlay";
import { useGT } from "gt-react";

const clampPercent = (value: number, max: number): number => {
  if (!Number.isFinite(value) || !Number.isFinite(max) || max <= 0) return 50;
  return Math.min(100, Math.max(0, (value / max) * 100));
};

// Finite keyframe animations avoid continuous GPU repaints on high-refresh displays.
const OVERLAY_KEYFRAMES = `
@keyframes t3IphoneTapPulse {
  0% { transform: translate(-50%, -50%) scale(0.45); opacity: 0.95; }
  65% { transform: translate(-50%, -50%) scale(2.15); opacity: 0.35; }
  100% { transform: translate(-50%, -50%) scale(2.6); opacity: 0; }
}
@keyframes t3IphoneSwipeDraw {
  0% { stroke-dashoffset: 100; opacity: 0.25; }
  100% { stroke-dashoffset: 0; opacity: 0.95; }
}
`;

export function RemoteIphoneOverlay(props: {
  readonly screenWidth: number;
  readonly screenHeight: number;
  readonly activeGesture: IphoneControlGesture | null;
  readonly recentGestures: ReadonlyArray<IphoneControlGesture>;
  readonly replayGeneration: number;
}) {
  const gt = useGT();
  const { screenWidth, screenHeight, activeGesture, recentGestures, replayGeneration } = props;
  if (!activeGesture && recentGestures.length === 0) return null;

  const ghosts = recentGestures.filter((gesture) => gesture.id !== activeGesture?.id).slice(-3);

  return (
    <div
      className="pointer-events-none absolute inset-0 overflow-hidden"
      aria-label={gt`Agent touch overlay`}
    >
      <style>{OVERLAY_KEYFRAMES}</style>

      {ghosts.map((gesture) => {
        if (gesture.kind === "swipe") {
          return (
            <svg
              key={`ghost:${gesture.id}`}
              viewBox={`0 0 ${screenWidth} ${screenHeight}`}
              preserveAspectRatio="none"
              className="absolute inset-0 size-full text-info opacity-35"
            >
              <line
                x1={gesture.fromX}
                y1={gesture.fromY}
                x2={gesture.toX}
                y2={gesture.toY}
                stroke="currentColor"
                strokeWidth={Math.max(2, screenWidth * 0.008)}
                strokeLinecap="round"
                strokeDasharray="6 6"
              />
            </svg>
          );
        }
        return (
          <div
            key={`ghost:${gesture.id}`}
            className="absolute size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border border-info/60 bg-info/25"
            style={{
              left: `${clampPercent(gesture.x, screenWidth)}%`,
              top: `${clampPercent(gesture.y, screenHeight)}%`,
            }}
          />
        );
      })}

      {activeGesture?.kind === "tap" ? (
        <div key={`active:${activeGesture.id}:${replayGeneration}`}>
          {activeGesture.bounds ? (
            <div
              className="absolute rounded-md border border-success/80 bg-success/12 shadow-sm"
              style={{
                left: `${clampPercent(activeGesture.bounds.x, screenWidth)}%`,
                top: `${clampPercent(activeGesture.bounds.y, screenHeight)}%`,
                width: `${clampPercent(activeGesture.bounds.width, screenWidth)}%`,
                height: `${clampPercent(activeGesture.bounds.height, screenHeight)}%`,
              }}
            />
          ) : null}
          <div
            className="absolute size-9 rounded-full border-2 border-success/90"
            style={{
              left: `${clampPercent(activeGesture.x, screenWidth)}%`,
              top: `${clampPercent(activeGesture.y, screenHeight)}%`,
              animation: "t3IphoneTapPulse 1.15s ease-out 2 forwards",
            }}
          />
          <div
            className="absolute size-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-success shadow-lg"
            style={{
              left: `${clampPercent(activeGesture.x, screenWidth)}%`,
              top: `${clampPercent(activeGesture.y, screenHeight)}%`,
            }}
          />
          <div
            className="absolute -translate-x-1/2 rounded-full bg-black/80 px-2 py-0.5 font-mono text-3xs whitespace-nowrap text-white ring-1 ring-success/60"
            style={{
              left: `${Math.min(82, Math.max(18, clampPercent(activeGesture.x, screenWidth)))}%`,
              top: `${Math.max(4, clampPercent(activeGesture.y, screenHeight) - 5.5)}%`,
            }}
          >
            {activeGesture.label
              ? `${activeGesture.label} (${Math.round(activeGesture.x)}, ${Math.round(activeGesture.y)})`
              : activeGesture.count > 1
                ? `${Math.round(activeGesture.x)}, ${Math.round(activeGesture.y)} ×${activeGesture.count}`
                : `${Math.round(activeGesture.x)}, ${Math.round(activeGesture.y)}`}
          </div>
        </div>
      ) : null}

      {activeGesture?.kind === "long_press" ? (
        <div key={`active:${activeGesture.id}:${replayGeneration}`}>
          <div
            className="absolute size-12 rounded-full border-2 border-warning/90"
            style={{
              left: `${clampPercent(activeGesture.x, screenWidth)}%`,
              top: `${clampPercent(activeGesture.y, screenHeight)}%`,
              animation: "t3IphoneTapPulse 1.4s ease-out 2 forwards",
            }}
          />
          <div
            className="absolute size-5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-warning shadow-lg"
            style={{
              left: `${clampPercent(activeGesture.x, screenWidth)}%`,
              top: `${clampPercent(activeGesture.y, screenHeight)}%`,
            }}
          />
          <div
            className="absolute -translate-x-1/2 rounded-full bg-black/80 px-2 py-0.5 font-mono text-3xs whitespace-nowrap text-white ring-1 ring-warning/60"
            style={{
              left: `${Math.min(82, Math.max(18, clampPercent(activeGesture.x, screenWidth)))}%`,
              top: `${Math.max(4, clampPercent(activeGesture.y, screenHeight) - 6)}%`,
            }}
          >
            {`${activeGesture.seconds.toFixed(1)}s (${Math.round(activeGesture.x)}, ${Math.round(activeGesture.y)})`}
          </div>
        </div>
      ) : null}

      {activeGesture?.kind === "swipe" ? (
        <svg
          key={`active:${activeGesture.id}:${replayGeneration}`}
          viewBox={`0 0 ${screenWidth} ${screenHeight}`}
          preserveAspectRatio="none"
          className="absolute inset-0 size-full text-info"
        >
          <defs>
            <marker
              id="t3-iphone-swipe-arrow"
              markerWidth="8"
              markerHeight="8"
              refX="6"
              refY="4"
              orient="auto"
            >
              <path d="M 0 0 L 8 4 L 0 8 z" fill="currentColor" />
            </marker>
          </defs>
          <line
            x1={activeGesture.fromX}
            y1={activeGesture.fromY}
            x2={activeGesture.toX}
            y2={activeGesture.toY}
            stroke="currentColor"
            strokeOpacity={0.35}
            strokeWidth={Math.max(8, screenWidth * 0.025)}
            strokeLinecap="round"
          />
          <line
            x1={activeGesture.fromX}
            y1={activeGesture.fromY}
            x2={activeGesture.toX}
            y2={activeGesture.toY}
            stroke="currentColor"
            strokeWidth={Math.max(3.5, screenWidth * 0.011)}
            strokeLinecap="round"
            pathLength={100}
            strokeDasharray={100}
            markerEnd="url(#t3-iphone-swipe-arrow)"
            style={{ animation: "t3IphoneSwipeDraw 0.65s ease-out forwards" }}
          />
          <circle
            cx={activeGesture.fromX}
            cy={activeGesture.fromY}
            r={Math.max(5, screenWidth * 0.018)}
            fill="currentColor"
            stroke="var(--color-background)"
            strokeWidth={Math.max(2, screenWidth * 0.005)}
          />
        </svg>
      ) : null}
    </div>
  );
}
