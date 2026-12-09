// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { afterEach, describe, expect, it } from "vite-plus/test";

import {
  encodeFiveByteFrame,
  parseDaemonSnapshotPayload,
  parseViewerInfoPayload,
} from "./IphoneControlProtocol.ts";
import {
  openDaemonMjpegStream,
  openDaemonScreenStream,
  queryDaemonSocketOnce,
} from "./IphoneControlSocket.ts";

const cleanupDirs: string[] = [];

function createTempSocketPath(): string {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-ictl-"));
  cleanupDirs.push(dir);
  return NodePath.join(dir, "ctl.sock");
}

function startMockDaemon(
  socketPath: string,
  handler: (req: Record<string, unknown>, socket: NodeNet.Socket) => void,
): Promise<NodeNet.Server> {
  return new Promise((resolve, reject) => {
    const server = NodeNet.createServer((socket) => {
      let buf = "";
      socket.on("data", (chunk) => {
        buf += chunk.toString("utf8");
        const nl = buf.indexOf("\n");
        if (nl < 0) return;
        const line = buf.slice(0, nl);
        buf = "";
        const req = JSON.parse(line) as Record<string, unknown>;
        handler(req, socket);
      });
    });
    server.once("error", reject);
    server.listen(socketPath, () => resolve(server));
  });
}

afterEach(() => {
  while (cleanupDirs.length > 0) {
    const dir = cleanupDirs.pop();
    if (dir) NodeFS.rmSync(dir, { recursive: true, force: true });
  }
});

describe("IphoneControlProtocol", () => {
  it("parses daemon snapshot payloads into normalized device info", () => {
    const info = parseDaemonSnapshotPayload(
      {
        device: {
          udid: "TEST-UDID-001",
          name: "Test iPhone",
          product_version: "27.2.1",
        },
        display: { width: 430, height: 932, rotation: 90 },
        route: "native",
      },
      { enabled: true, pollIntervalMs: 250 },
    );
    expect(info).toMatchObject({
      enabled: true,
      transport: "socket",
      connected: true,
      udid: "TEST-UDID-001",
      name: "Test iPhone",
      iosVersion: "27.2.1",
      width: 430,
      height: 932,
      rotation: 90,
      route: "native",
      deviceVideo: true,
      video: false,
      mjpeg: false,
    });
  });

  it("parses viewer /api/info payloads", () => {
    const info = parseViewerInfoPayload(
      {
        udid: "TEST-UDID-002",
        name: "Viewer iPhone",
        width: 393,
        height: 852,
        device_video: true,
        video: true,
        display: { rotation: 0 },
        dstatus: { route: "native", ios_version: "27.1" },
      },
      { enabled: true, pollIntervalMs: 200 },
    );
    expect(info).toMatchObject({
      transport: "viewer",
      connected: true,
      udid: "TEST-UDID-002",
      deviceVideo: true,
      video: true,
      width: 393,
      height: 852,
    });

    // Real iphone-control v0.4.1 /api/info returns video as an encoder string (e.g. "x264") and model_name.
    const liveShape = parseViewerInfoPayload(
      {
        udid: "TEST-UDID-003",
        device: "iPhone",
        model_name: "iPhone Pro",
        state: "Ready",
        link: "wifi",
        width: 440,
        height: 956,
        device_video: true,
        video: "x264",
        display: { width: 440, height: 956, rotation: 0 },
      },
      { enabled: true, pollIntervalMs: 250 },
    );
    expect(liveShape).toMatchObject({
      transport: "viewer",
      connected: true,
      udid: "TEST-UDID-003",
      name: "iPhone Pro",
      route: "native",
      deviceVideo: true,
      video: true,
      width: 440,
      height: 956,
    });
  });
});

describe("IphoneControlSocket", () => {
  it("queries daemon JSON status and screenshot responses over Unix socket", async () => {
    const socketPath = createTempSocketPath();
    const server = await startMockDaemon(socketPath, (req, socket) => {
      if (req.op === "daemon") {
        socket.end(
          `${JSON.stringify({
            ok: true,
            text: JSON.stringify({
              device: { udid: "DEMO-1", name: "Mock iPhone", product_version: "27.2" },
            }),
          })}\n`,
        );
        return;
      }
      if (req.op === "screenshot") {
        socket.end(
          `${JSON.stringify({
            ok: true,
            jpeg_base64: Buffer.from("fake-jpeg-bytes").toString("base64"),
            caption: "430x932",
          })}\n`,
        );
      }
    });

    try {
      const daemonReply = await queryDaemonSocketOnce(socketPath, { op: "daemon" });
      expect(daemonReply.ok).toBe(true);
      if (daemonReply.ok && daemonReply.kind === "text") {
        expect(JSON.parse(daemonReply.text)).toMatchObject({
          device: { udid: "DEMO-1", name: "Mock iPhone" },
        });
      }

      const shotReply = await queryDaemonSocketOnce(socketPath, {
        op: "screenshot",
        region: null,
      });
      expect(shotReply).toEqual({
        ok: true,
        kind: "image",
        jpegBase64: Buffer.from("fake-jpeg-bytes").toString("base64"),
        caption: "430x932",
      });
    } finally {
      server.close();
    }
  });

  it("rewrites ScreenStream config frames and preserves key/delta/rotation frames", async () => {
    const socketPath = createTempSocketPath();
    const server = await startMockDaemon(socketPath, (req, socket) => {
      expect(req.op).toBe("screen_stream");
      const configBody = Buffer.from(JSON.stringify({ codec: "hvc1.1.6.L120.90" }));
      const keyBody = Buffer.from([0x00, 0x00, 0x00, 0x01, 0x26]);
      const rotBody = Buffer.from(JSON.stringify({ rotation: 90 }));
      socket.write(`${JSON.stringify({ ok: true, text: "streaming" })}\n`);
      socket.write(encodeFiveByteFrame(0, configBody));
      socket.write(encodeFiveByteFrame(1, keyBody));
      socket.write(encodeFiveByteFrame(3, rotBody));
      socket.end();
    });

    try {
      const opened = await openDaemonScreenStream(socketPath, { udid: "DEMO-1" });
      expect(opened.ok).toBe(true);
      if (!opened.ok) return;

      const frames: Array<{ kind: number; payload: Uint8Array }> = [];
      await new Promise<void>((resolve) => {
        opened.subscribe((chunk) => {
          const len = ((chunk[1]! << 24) | (chunk[2]! << 16) | (chunk[3]! << 8) | chunk[4]!) >>> 0;
          frames.push({ kind: chunk[0]!, payload: chunk.subarray(5, 5 + len) });
        }, resolve);
      });

      expect(frames).toHaveLength(3);
      expect(frames[0]?.kind).toBe(0);
      expect(JSON.parse(Buffer.from(frames[0]!.payload).toString("utf8"))).toMatchObject({
        codec: "hvc1.1.6.L120.90",
        annexb: true,
        encoder: "iPhone",
      });
      expect(frames[1]?.kind).toBe(1);
      expect(Array.from(frames[1]!.payload)).toEqual([0x00, 0x00, 0x00, 0x01, 0x26]);
      expect(frames[2]?.kind).toBe(3);
      expect(JSON.parse(Buffer.from(frames[2]!.payload).toString("utf8"))).toEqual({
        rotation: 90,
      });
    } finally {
      server.close();
    }
  });

  it("strips WDA HTTP headers on MjpegStream and forwards multipart body", async () => {
    const socketPath = createTempSocketPath();
    const server = await startMockDaemon(socketPath, (_req, socket) => {
      socket.write(`${JSON.stringify({ ok: true, text: "streaming" })}\n`);
      socket.write(
        "HTTP/1.1 200 OK\r\nContent-Type: multipart/x-mixed-replace; boundary=wda\r\n\r\n--wda\r\nContent-Type: image/jpeg\r\n\r\nJPEG",
      );
      socket.end();
    });

    try {
      const opened = await openDaemonMjpegStream(socketPath);
      expect(opened.ok).toBe(true);
      if (!opened.ok) return;
      expect(opened.contentType).toBe("multipart/x-mixed-replace; boundary=wda");

      const chunks: Buffer[] = [];
      await new Promise<void>((resolve) => {
        opened.subscribe((chunk) => chunks.push(Buffer.from(chunk)), resolve);
      });
      expect(Buffer.concat(chunks).toString("utf8")).toBe(
        "--wda\r\nContent-Type: image/jpeg\r\n\r\nJPEG",
      );
    } finally {
      server.close();
    }
  });
});
