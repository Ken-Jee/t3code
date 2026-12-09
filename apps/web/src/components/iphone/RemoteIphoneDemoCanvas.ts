/* oxlint-disable t3code/no-untranslated-copy -- simulated iOS Settings mock canvas draws synthetic English device UI labels */
export const DEMO_PHONE_WIDTH = 430;
export const DEMO_PHONE_HEIGHT = 932;

const DEMO_ROWS = [
  { title: "Wi-Fi", detail: "Lab-5G", y: 214, accent: "#38bdf8" },
  { title: "Bluetooth", detail: "On", y: 274, accent: "#60a5fa" },
  { title: "Battery", detail: "88%", y: 334, accent: "#34d399" },
  { title: "Display & Brightness", detail: "Dark", y: 394, accent: "#818cf8" },
  { title: "General", detail: "iOS 27.2", y: 454, accent: "#94a3b8" },
  { title: "Developer", detail: "Native HID", y: 514, accent: "#fbbf24" },
] as const;

export function drawSimulatedIphoneFrame(
  ctx: CanvasRenderingContext2D,
  frameCount: number,
  now: Date,
  activeLabel: string | null,
): void {
  const w = DEMO_PHONE_WIDTH;
  const h = DEMO_PHONE_HEIGHT;

  const bg = ctx.createLinearGradient(0, 0, 0, h);
  bg.addColorStop(0, "#090a0d");
  bg.addColorStop(1, "#111318");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  const hh = String(now.getHours()).padStart(2, "0");
  const mm = String(now.getMinutes()).padStart(2, "0");
  ctx.fillStyle = "#f8fafc";
  ctx.font = "600 17px ui-sans-serif, system-ui, sans-serif";
  ctx.fillText(`${hh}:${mm}`, 32, 36);

  ctx.fillStyle = "#e2e8f0";
  ctx.font = "600 14px ui-sans-serif, system-ui, sans-serif";
  ctx.fillText("5G  88%", w - 98, 36);

  ctx.fillStyle = "#f8fafc";
  ctx.font = "700 34px ui-sans-serif, system-ui, sans-serif";
  ctx.fillText("Settings", 24, 134);

  ctx.fillStyle = "#181a20";
  ctx.beginPath();
  ctx.roundRect(20, 158, w - 40, 392, 22);
  ctx.fill();

  for (const row of DEMO_ROWS) {
    ctx.fillStyle = row.accent;
    ctx.beginPath();
    ctx.roundRect(36, row.y - 16, 28, 28, 8);
    ctx.fill();

    ctx.fillStyle = "#f1f5f9";
    ctx.font = "500 16px ui-sans-serif, system-ui, sans-serif";
    ctx.fillText(row.title, 78, row.y + 4);

    ctx.fillStyle = "#94a3b8";
    ctx.font = "400 15px ui-sans-serif, system-ui, sans-serif";
    const metrics = ctx.measureText(row.detail);
    ctx.fillText(row.detail, w - 44 - metrics.width, row.y + 4);

    ctx.strokeStyle = "rgba(148, 163, 184, 0.12)";
    ctx.beginPath();
    ctx.moveTo(78, row.y + 24);
    ctx.lineTo(w - 34, row.y + 24);
    ctx.stroke();
  }

  const pulseX = 38 + ((frameCount * 5) % (w - 76));
  ctx.fillStyle = "#181a20";
  ctx.beginPath();
  ctx.roundRect(20, 574, w - 40, 114, 22);
  ctx.fill();
  ctx.fillStyle = "#64748b";
  ctx.font = "600 11px ui-monospace, SFMono-Regular, monospace";
  ctx.fillText("LIVE SIMULATOR PREVIEW", 38, 604);
  ctx.fillStyle = "#f1f5f9";
  ctx.font = "500 15px ui-sans-serif, system-ui, sans-serif";
  ctx.fillText(activeLabel ?? "Ready for agent gestures", 38, 634);

  ctx.fillStyle = "rgba(59, 130, 246, 0.18)";
  ctx.beginPath();
  ctx.roundRect(38, 656, w - 76, 8, 4);
  ctx.fill();
  ctx.fillStyle = "#60a5fa";
  ctx.beginPath();
  ctx.roundRect(pulseX - 24, 656, 48, 8, 4);
  ctx.fill();

  ctx.fillStyle = "rgba(248, 250, 252, 0.55)";
  ctx.beginPath();
  ctx.roundRect(w / 2 - 68, h - 18, 136, 5, 3);
  ctx.fill();
}
