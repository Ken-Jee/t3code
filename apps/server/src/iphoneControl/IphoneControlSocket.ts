// Direct Unix-socket transport for `iphone-control daemon` (`ctl.sock`), implementing its
// newline-JSON + 5-byte framed `ScreenStream`, `MjpegStream`, and `Screenshot` protocols.
// @effect-diagnostics nodeBuiltinImport:off
import * as NodeNet from "node:net";

import {
  encodeFiveByteFrame,
  IPHONE_CONTROL_MJPEG_BOUNDARY,
  parseDaemonResponseLine,
  rewriteScreenStreamConfigFrame,
} from "./IphoneControlProtocol.ts";

const MAX_SCREEN_FRAME_BYTES = 16 * 1024 * 1024;
const NEWLINE_BYTE = 0x0a;

export type DaemonSocketFailure = {
  readonly ok: false;
  readonly status: number;
  readonly message: string;
};

export interface DaemonByteStreamHandle {
  readonly contentType: string;
  readonly subscribe: (onChunk: (chunk: Uint8Array) => void, onEnd: () => void) => () => void;
  readonly close: () => void;
}

type InitialSocketRead =
  | {
      readonly ok: true;
      readonly socket: NodeNet.Socket;
      readonly firstLine: string;
      readonly remainder: Uint8Array;
    }
  | DaemonSocketFailure;

function connectAndReadFirstLine(
  socketPath: string,
  requestPayload: Record<string, unknown>,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<InitialSocketRead> {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve({ ok: false, status: 499, message: "Request aborted" });
      return;
    }

    const socket = NodeNet.createConnection(socketPath);
    socket.setTimeout(timeoutMs);
    const chunks: Buffer[] = [];
    let settled = false;

    const cleanupListeners = () => {
      socket.setTimeout(0);
      socket.off("data", onData);
      socket.off("error", onError);
      socket.off("close", onClose);
      socket.off("timeout", onTimeout);
      signal?.removeEventListener("abort", onAbort);
    };

    const fail = (status: number, message: string) => {
      if (settled) return;
      settled = true;
      cleanupListeners();
      socket.destroy();
      resolve({ ok: false, status, message });
    };

    const onAbort = () => fail(499, "Request aborted");
    const onTimeout = () => fail(504, "Timed out waiting for iphone-control daemon");
    const onError = (error: NodeJS.ErrnoException) => {
      const status = error.code === "ENOENT" || error.code === "ECONNREFUSED" ? 503 : 502;
      fail(status, error.message || "Could not connect to iphone-control daemon");
    };
    const onClose = () => fail(502, "iphone-control daemon closed the connection");

    const onData = (chunk: Buffer) => {
      chunks.push(chunk);
      const combined = Buffer.concat(chunks);
      const newlineIndex = combined.indexOf(NEWLINE_BYTE);
      if (newlineIndex < 0) return;
      settled = true;
      cleanupListeners();
      socket.pause();
      const firstLine = combined.subarray(0, newlineIndex).toString("utf8");
      const remainder = new Uint8Array(combined.subarray(newlineIndex + 1));
      resolve({ ok: true, socket, firstLine, remainder });
    };

    signal?.addEventListener("abort", onAbort, { once: true });
    socket.on("timeout", onTimeout);
    socket.on("error", onError);
    socket.on("close", onClose);
    socket.on("data", onData);
    socket.once("connect", () => {
      socket.write(`${JSON.stringify({ lang: "en", ...requestPayload })}\n`);
    });
  });
}

export async function queryDaemonSocketOnce(
  socketPath: string,
  requestPayload: Record<string, unknown>,
  timeoutMs = 5_000,
  signal?: AbortSignal,
): Promise<ReturnType<typeof parseDaemonResponseLine> | DaemonSocketFailure> {
  const initial = await connectAndReadFirstLine(socketPath, requestPayload, timeoutMs, signal);
  if (!initial.ok) return initial;
  initial.socket.destroy();
  return parseDaemonResponseLine(initial.firstLine);
}

export async function openDaemonScreenStream(
  socketPath: string,
  options: {
    readonly udid?: string | undefined;
    readonly lowBandwidth?: boolean | undefined;
    readonly signal?: AbortSignal | undefined;
  } = {},
): Promise<({ readonly ok: true } & DaemonByteStreamHandle) | DaemonSocketFailure> {
  const payload: Record<string, unknown> = { op: "screen_stream" };
  if (options.udid) payload.expect_udid = options.udid;
  if (options.lowBandwidth) payload.low_bandwidth = true;

  const initial = await connectAndReadFirstLine(socketPath, payload, 5_000, options.signal);
  if (!initial.ok) return initial;

  const reply = parseDaemonResponseLine(initial.firstLine);
  if (!reply.ok) {
    initial.socket.destroy();
    const unsupported = /iOS\s*(1\d|2[0-6])|unsupported|older/i.test(reply.message);
    return { ok: false, status: unsupported ? 404 : 503, message: reply.message };
  }

  const { socket } = initial;
  let buffer = initial.remainder;
  let closed = false;

  const close = () => {
    if (closed) return;
    closed = true;
    socket.destroy();
  };

  return {
    ok: true,
    contentType: "application/octet-stream",
    close,
    subscribe(onChunk, onEnd) {
      const finish = () => {
        if (closed) return;
        closed = true;
        socket.destroy();
        onEnd();
      };

      const pumpBuffer = () => {
        if (closed) return;
        while (buffer.byteLength >= 5) {
          const kind = buffer[0]!;
          const len =
            ((buffer[1]! << 24) | (buffer[2]! << 16) | (buffer[3]! << 8) | buffer[4]!) >>> 0;
          if (len > MAX_SCREEN_FRAME_BYTES) {
            finish();
            return;
          }
          if (buffer.byteLength < 5 + len) break;
          const body = buffer.subarray(5, 5 + len);
          buffer = buffer.subarray(5 + len);
          if (kind === 0) {
            const configFrame = rewriteScreenStreamConfigFrame(body);
            if (configFrame) onChunk(configFrame);
          } else if (kind === 1 || kind === 2 || kind === 3) {
            onChunk(encodeFiveByteFrame(kind, body));
          }
        }
      };

      const onData = (chunk: Buffer) => {
        if (closed) return;
        if (buffer.byteLength === 0) {
          buffer = new Uint8Array(chunk);
        } else {
          const merged = new Uint8Array(buffer.byteLength + chunk.byteLength);
          merged.set(buffer, 0);
          merged.set(chunk, buffer.byteLength);
          buffer = merged;
        }
        pumpBuffer();
      };

      const onAbort = () => finish();
      options.signal?.addEventListener("abort", onAbort, { once: true });
      socket.on("data", onData);
      socket.once("end", finish);
      socket.once("close", finish);
      socket.once("error", finish);

      pumpBuffer();
      socket.resume();

      return () => {
        options.signal?.removeEventListener("abort", onAbort);
        close();
      };
    },
  };
}

export async function openDaemonMjpegStream(
  socketPath: string,
  options: { readonly udid?: string | undefined; readonly signal?: AbortSignal | undefined } = {},
): Promise<({ readonly ok: true } & DaemonByteStreamHandle) | DaemonSocketFailure> {
  const payload: Record<string, unknown> = { op: "mjpeg_stream" };
  if (options.udid) payload.expect_udid = options.udid;

  const initial = await connectAndReadFirstLine(socketPath, payload, 5_000, options.signal);
  if (!initial.ok) return initial;

  const reply = parseDaemonResponseLine(initial.firstLine);
  if (!reply.ok) {
    initial.socket.destroy();
    return { ok: false, status: 503, message: reply.message };
  }

  const { socket } = initial;
  let headerBuffer: Buffer = Buffer.from(initial.remainder);
  let contentType = `multipart/x-mixed-replace; boundary=${IPHONE_CONTROL_MJPEG_BOUNDARY}`;

  const extractBodyFromHttpHead = (
    buf: Buffer,
  ): { readonly ready: boolean; readonly body?: Uint8Array } => {
    if (buf.byteLength < 5) return { ready: false };
    if (!buf.subarray(0, 5).equals(Buffer.from("HTTP/"))) {
      return { ready: true, body: new Uint8Array(buf) };
    }
    const sep = buf.indexOf("\r\n\r\n");
    if (sep < 0) return { ready: false };
    const headText = buf.subarray(0, sep).toString("utf8");
    const ctMatch = /^content-type:\s*(.+)$/im.exec(headText);
    if (ctMatch?.[1]) contentType = ctMatch[1].trim();
    return { ready: true, body: new Uint8Array(buf.subarray(sep + 4)) };
  };

  if (!extractBodyFromHttpHead(headerBuffer).ready) {
    headerBuffer = await new Promise<Buffer>((resolve) => {
      let acc = headerBuffer;
      socket.setTimeout(1_500);
      const done = () => {
        socket.setTimeout(0);
        socket.off("data", onChunk);
        socket.off("timeout", done);
        socket.off("end", done);
        socket.off("close", done);
        socket.pause();
        resolve(acc);
      };
      const onChunk = (chunk: Buffer) => {
        acc = Buffer.concat([acc, chunk]);
        if (extractBodyFromHttpHead(acc).ready) done();
      };
      socket.on("data", onChunk);
      socket.once("timeout", done);
      socket.once("end", done);
      socket.once("close", done);
      socket.resume();
    });
  }

  const parsedHead = extractBodyFromHttpHead(headerBuffer);
  const initialBody = parsedHead.body ?? new Uint8Array(headerBuffer);
  let closed = false;

  const close = () => {
    if (closed) return;
    closed = true;
    socket.destroy();
  };

  return {
    ok: true,
    contentType,
    close,
    subscribe(onChunk, onEnd) {
      const finish = () => {
        if (closed) return;
        closed = true;
        socket.destroy();
        onEnd();
      };
      if (initialBody.byteLength > 0) onChunk(initialBody);
      const onAbort = () => finish();
      options.signal?.addEventListener("abort", onAbort, { once: true });
      socket.on("data", (chunk: Buffer) => {
        if (!closed) onChunk(new Uint8Array(chunk));
      });
      socket.once("end", finish);
      socket.once("close", finish);
      socket.once("error", finish);
      socket.resume();

      return () => {
        options.signal?.removeEventListener("abort", onAbort);
        close();
      };
    },
  };
}
