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
  bg.addColorStop(0, "#0b1120");
  bg.addColorStop(1, "#111827");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  const hh = String(now.getHours()).padStart(2, "0");
  const mm = String(now.getMinutes()).padStart(2, "0");
  const ss = String(now.getSeconds()).padStart(2, "0");
  ctx.fillStyle = "#f8fafc";
  ctx.font = "600 17px ui-sans-serif, system-ui, sans-serif";
  ctx.fillText(`${hh}:${mm}`, 30, 38);

  ctx.fillStyle = "#020617";
  ctx.beginPath();
  ctx.roundRect(w / 2 - 62, 16, 124, 34, 17);
  ctx.fill();

  ctx.fillStyle = "#34d399";
  ctx.beginPath();
  ctx.arc(w / 2 + 40, 33, 4, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = "#cbd5e1";
  ctx.font = "500 14px ui-monospace, SFMono-Regular, monospace";
  ctx.fillText("5G  88%", w - 102, 38);

  ctx.fillStyle = "rgba(245, 158, 11, 0.16)";
  ctx.beginPath();
  ctx.roundRect(22, 68, w - 44, 34, 10);
  ctx.fill();
  ctx.strokeStyle = "rgba(245, 158, 11, 0.45)";
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = "#fde68a";
  ctx.font = "600 12px ui-monospace, SFMono-Regular, monospace";
  ctx.fillText(`SIMULATED LIVE FEED · ${hh}:${mm}:${ss} · #${frameCount}`, 36, 90);

  ctx.fillStyle = "#f8fafc";
  ctx.font = "700 32px ui-sans-serif, system-ui, sans-serif";
  ctx.fillText("Settings", 24, 150);

  ctx.fillStyle = "#1e293b";
  ctx.beginPath();
  ctx.roundRect(22, 170, w - 44, 376, 18);
  ctx.fill();

  for (const row of DEMO_ROWS) {
    ctx.fillStyle = row.accent;
    ctx.beginPath();
    ctx.roundRect(38, row.y - 16, 28, 28, 8);
    ctx.fill();

    ctx.fillStyle = "#f1f5f9";
    ctx.font = "500 16px ui-sans-serif, system-ui, sans-serif";
    ctx.fillText(row.title, 80, row.y + 4);

    ctx.fillStyle = "#94a3b8";
    ctx.font = "400 15px ui-sans-serif, system-ui, sans-serif";
    const metrics = ctx.measureText(row.detail);
    ctx.fillText(row.detail, w - 50 - metrics.width, row.y + 4);

    ctx.strokeStyle = "rgba(148, 163, 184, 0.14)";
    ctx.beginPath();
    ctx.moveTo(80, row.y + 24);
    ctx.lineTo(w - 36, row.y + 24);
    ctx.stroke();
  }

  const pulseX = 36 + ((frameCount * 5) % (w - 72));
  ctx.fillStyle = "#1e293b";
  ctx.beginPath();
  ctx.roundRect(22, 578, w - 44, 118, 18);
  ctx.fill();
  ctx.fillStyle = "#94a3b8";
  ctx.font = "600 12px ui-monospace, SFMono-Regular, monospace";
  ctx.fillText("LAST AGENT ACTION", 40, 608);
  ctx.fillStyle = "#e2e8f0";
  ctx.font = "500 16px ui-sans-serif, system-ui, sans-serif";
  ctx.fillText(activeLabel ?? "Waiting for iphone-control tool call…", 40, 640);

  ctx.fillStyle = "rgba(56, 189, 248, 0.18)";
  ctx.beginPath();
  ctx.roundRect(40, 662, w - 80, 12, 6);
  ctx.fill();
  ctx.fillStyle = "#38bdf8";
  ctx.beginPath();
  ctx.roundRect(pulseX - 24, 662, 48, 12, 6);
  ctx.fill();

  ctx.fillStyle = "rgba(248, 250, 252, 0.65)";
  ctx.beginPath();
  ctx.roundRect(w / 2 - 68, h - 22, 136, 5, 3);
  ctx.fill();
}
