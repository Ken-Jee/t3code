// Reproducible mock Unix-socket benchmark for T3's Remote iPhone bridge.
// Measures T3's local framing/socket overhead without touching any physical iOS device.
// @effect-diagnostics nodeBuiltinImport:off globalTimers:off
import * as NodeFS from "node:fs";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import {
  encodeFiveByteFrame,
  formatMjpegPart,
} from "../src/iphoneControl/IphoneControlProtocol.ts";
import {
  openDaemonScreenStream,
  queryDaemonSocketOnce,
} from "../src/iphoneControl/IphoneControlSocket.ts";

const HEVC_FRAME_BYTES = 24 * 1024; // Typical ~24 KB 1080p/device HEVC delta/key frame.
const JPEG_FRAME_BYTES = 48 * 1024; // Typical ~48 KB point-scaled iPhone JPEG screenshot.

function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p));
  return sorted[idx]!;
}

async function runScreenStreamBenchmark(
  socketPath: string,
  frameCount: number,
  pacedFps: number | null,
) {
  const payload = Buffer.alloc(HEVC_FRAME_BYTES, 0x2a);
  const configBody = Buffer.from(JSON.stringify({ codec: "hvc1.1.6.L120.90" }));
  const intervalMs = pacedFps ? 1000 / pacedFps : 0;

  const server = NodeNet.createServer((socket) => {
    socket.once("data", () => {
      socket.write(`${JSON.stringify({ ok: true, text: "streaming" })}\n`);
      socket.write(encodeFiveByteFrame(0, configBody));
      let sent = 0;
      const sendNext = () => {
        if (sent >= frameCount) {
          socket.end();
          return;
        }
        const kind = sent % 60 === 0 ? 1 : 2;
        socket.write(encodeFiveByteFrame(kind, payload));
        sent += 1;
        if (intervalMs > 0) {
          setTimeout(sendNext, intervalMs);
        } else {
          setImmediate(sendNext);
        }
      };
      sendNext();
    });
  });

  await new Promise<void>((resolve) => server.listen(socketPath, resolve));
  const started = performance.now();
  let receivedFrames = 0;
  let totalBytes = 0;

  try {
    const opened = await openDaemonScreenStream(socketPath, { udid: "MOCK-BENCH" });
    if (!opened.ok) throw new Error(opened.message);
    await new Promise<void>((resolve) => {
      opened.subscribe((chunk) => {
        totalBytes += chunk.byteLength;
        if (chunk[0] === 1 || chunk[0] === 2) receivedFrames += 1;
      }, resolve);
    });
  } finally {
    server.close();
  }

  const elapsedMs = performance.now() - started;
  const fps = (receivedFrames / elapsedMs) * 1000;
  const mbps = totalBytes / (1024 * 1024) / (elapsedMs / 1000);
  return { receivedFrames, elapsedMs, fps, mbps };
}

async function runScreenshotPollBenchmark(
  socketPath: string,
  samples: number,
  simulatedCaptureMs: number,
) {
  const jpegBase64 = Buffer.alloc(JPEG_FRAME_BYTES, 0xff).toString("base64");
  const replyLine = `${JSON.stringify({ ok: true, jpeg_base64: jpegBase64, caption: "430x932" })}\n`;

  const server = NodeNet.createServer((socket) => {
    socket.once("data", () => {
      if (simulatedCaptureMs <= 0) {
        socket.end(replyLine);
      } else {
        setTimeout(() => socket.end(replyLine), simulatedCaptureMs);
      }
    });
  });

  await new Promise<void>((resolve) => server.listen(socketPath, resolve));
  const latencies: number[] = [];
  const totalStart = performance.now();

  try {
    for (let i = 0; i < samples; i++) {
      const t0 = performance.now();
      const reply = await queryDaemonSocketOnce(socketPath, { op: "screenshot", region: null });
      if (!reply.ok || reply.kind !== "image") throw new Error("Mock screenshot failed");
      const jpeg = Buffer.from(reply.jpegBase64, "base64");
      const part = formatMjpegPart(jpeg, performance.now() - t0);
      if (part.byteLength <= JPEG_FRAME_BYTES) throw new Error("Unexpected MJPEG part length");
      latencies.push(performance.now() - t0);
    }
  } finally {
    server.close();
  }

  const totalElapsedMs = performance.now() - totalStart;
  latencies.sort((a, b) => a - b);
  const avgMs = latencies.reduce((sum, v) => sum + v, 0) / latencies.length;
  return {
    simulatedCaptureMs,
    samples,
    avgMs,
    p50Ms: percentile(latencies, 0.5),
    p95Ms: percentile(latencies, 0.95),
    effectiveFps: (samples / totalElapsedMs) * 1000,
  };
}

function writeLine(line: string) {
  process.stdout.write(`${line}\n`);
}

async function main() {
  const tempDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-iphone-bench-"));
  try {
    const hevcUncapped = await runScreenStreamBenchmark(
      NodePath.join(tempDir, "hevc-uncapped.sock"),
      300,
      null,
    );
    const hevcPaced = await runScreenStreamBenchmark(
      NodePath.join(tempDir, "hevc-60fps.sock"),
      120,
      60,
    );

    const pollResults = [];
    for (const captureMs of [0, 150, 300, 500]) {
      pollResults.push(
        await runScreenshotPollBenchmark(
          NodePath.join(tempDir, `poll-${captureMs}.sock`),
          captureMs === 0 ? 50 : 8,
          captureMs,
        ),
      );
    }

    writeLine("Remote iPhone Mock Unix-Socket Benchmark (NO real device measured)");
    writeLine("================================================================");
    writeLine(
      `HEVC ScreenStream (uncapped, ${HEVC_FRAME_BYTES / 1024} KB/frame): ${hevcUncapped.receivedFrames} frames in ${hevcUncapped.elapsedMs.toFixed(1)} ms -> ${hevcUncapped.fps.toFixed(1)} fps (${hevcUncapped.mbps.toFixed(1)} MB/s)`,
    );
    writeLine(
      `HEVC ScreenStream (60 fps paced, ${HEVC_FRAME_BYTES / 1024} KB/frame): ${hevcPaced.receivedFrames} frames in ${hevcPaced.elapsedMs.toFixed(1)} ms -> ${hevcPaced.fps.toFixed(1)} fps (${hevcPaced.mbps.toFixed(2)} MB/s)`,
    );
    writeLine("");
    writeLine(
      `Screenshot Poll -> MJPEG (${JPEG_FRAME_BYTES / 1024} KB JPEG base64 round-trip over Unix socket):`,
    );
    for (const row of pollResults) {
      writeLine(
        `  simulated capture ${String(row.simulatedCaptureMs).padStart(3)} ms | avg ${row.avgMs.toFixed(2)} ms | p50 ${row.p50Ms.toFixed(2)} ms | p95 ${row.p95Ms.toFixed(2)} ms | effective ${row.effectiveFps.toFixed(2)} fps`,
      );
    }
  } finally {
    NodeFS.rmSync(tempDir, { recursive: true, force: true });
  }
}

await main();
