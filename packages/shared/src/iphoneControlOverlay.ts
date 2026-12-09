import * as DateTime from "effect/DateTime";
import { toolOutputImages } from "./toolOutput.ts";

const IPHONE_CONTROL_TOOLS = [
  "iphone_status",
  "iphone_screenshot",
  "iphone_list_elements",
  "iphone_wait_for",
  "iphone_list_apps",
  "iphone_tap",
  "iphone_scroll_collect",
  "iphone_tap_element",
  "iphone_long_press",
  "iphone_swipe",
  "iphone_type_text",
  "iphone_press_button",
  "iphone_launch_app",
  "iphone_terminate_app",
  "iphone_open_url",
  "iphone_batch",
  "iphone_list_devices",
  "iphone_select_device",
  "iphone_app_logs",
  "iphone_crash_reports",
  "iphone_install_app",
  "iphone_uninstall_app",
  "iphone_web_targets",
  "iphone_web_eval",
  "iphone_confirm",
] as const;

export type IphoneControlToolName = (typeof IPHONE_CONTROL_TOOLS)[number];

const TOOL_NAME_SET: ReadonlySet<string> = new Set(IPHONE_CONTROL_TOOLS);

const BOUNDARY_CHARS = new Set(["_", ".", "/", ":", "-"]);

export interface IphoneControlTurnItemLike {
  readonly id?: string | undefined;
  readonly type: string;
  readonly toolName?: string | null | undefined;
  readonly status?: string | undefined;
  readonly input?: unknown;
  readonly output?: unknown;
  readonly startedAt?: unknown;
  readonly completedAt?: unknown;
}

export interface IphoneControlPointRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface IphoneControlTapGesture {
  readonly kind: "tap";
  readonly id: string;
  readonly itemId: string;
  readonly tool: "iphone_tap" | "iphone_tap_element" | "iphone_batch";
  readonly x: number;
  readonly y: number;
  readonly count: number;
  readonly label?: string | undefined;
  readonly bounds?: IphoneControlPointRect | undefined;
  readonly status: string;
  readonly timestamp?: string | undefined;
}

export interface IphoneControlLongPressGesture {
  readonly kind: "long_press";
  readonly id: string;
  readonly itemId: string;
  readonly tool: "iphone_long_press" | "iphone_batch";
  readonly x: number;
  readonly y: number;
  readonly seconds: number;
  readonly status: string;
  readonly timestamp?: string | undefined;
}

export interface IphoneControlSwipeGesture {
  readonly kind: "swipe";
  readonly id: string;
  readonly itemId: string;
  readonly tool: "iphone_swipe" | "iphone_batch";
  readonly fromX: number;
  readonly fromY: number;
  readonly toX: number;
  readonly toY: number;
  readonly seconds: number;
  readonly hold: number;
  readonly status: string;
  readonly timestamp?: string | undefined;
}

export type IphoneControlGesture =
  | IphoneControlTapGesture
  | IphoneControlLongPressGesture
  | IphoneControlSwipeGesture;

export interface IphoneControlActionSummary {
  readonly id: string;
  readonly tool: IphoneControlToolName;
  readonly label: string;
  readonly status: string;
  readonly timestamp?: string | undefined;
}

export interface IphoneControlScreenshot {
  readonly itemId: string;
  readonly dataUrl: string;
  readonly mimeType: string;
  readonly width?: number | undefined;
  readonly height?: number | undefined;
  readonly pointWidth?: number | undefined;
  readonly pointHeight?: number | undefined;
  readonly coordinateScale?: number | undefined;
  readonly region?: IphoneControlPointRect | undefined;
  readonly caption?: string | undefined;
  readonly timestamp?: string | undefined;
}

export interface IphoneControlOverlayState {
  readonly gestures: ReadonlyArray<IphoneControlGesture>;
  readonly latestGesture: IphoneControlGesture | null;
  readonly latestAction: IphoneControlActionSummary | null;
  readonly latestScreenshot: IphoneControlScreenshot | null;
  readonly screenSize: { readonly width: number; readonly height: number } | null;
  readonly toolCallCount: number;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function finiteNumber(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim().length > 0) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

function nonEmptyString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function timestampOf(value: unknown): string | undefined {
  if (typeof value === "string" && value.trim().length > 0) return value;
  if (value !== null && typeof value === "object" && "epochMillis" in value) {
    const millis = finiteNumber((value as { readonly epochMillis?: unknown }).epochMillis);
    if (millis !== undefined) return DateTime.formatIso(DateTime.makeUnsafe(millis));
  }
  return undefined;
}

export function normalizeIphoneControlToolName(
  toolName: string | null | undefined,
): IphoneControlToolName | null {
  const trimmed = nonEmptyString(toolName);
  if (!trimmed) return null;
  const lower = trimmed.toLowerCase();
  if (TOOL_NAME_SET.has(lower)) return lower as IphoneControlToolName;
  for (const candidate of IPHONE_CONTROL_TOOLS) {
    if (!lower.endsWith(candidate)) continue;
    const prefixEnd = lower.length - candidate.length;
    if (prefixEnd === 0 || BOUNDARY_CHARS.has(lower[prefixEnd - 1]!)) {
      return candidate;
    }
  }
  return null;
}

function collectTextSnippets(value: unknown, out: string[], depth = 0): void {
  if (depth > 5 || out.length >= 12) return;
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed.length > 0) out.push(trimmed);
    return;
  }
  if (Array.isArray(value)) {
    for (const entry of value) {
      collectTextSnippets(entry, out, depth + 1);
    }
    return;
  }
  const record = asRecord(value);
  if (!record) return;
  if (record.type === "text" && typeof record.text === "string") {
    const trimmed = record.text.trim();
    if (trimmed.length > 0) out.push(trimmed);
    return;
  }
  for (const key of ["text", "caption", "message", "content", "result", "structuredContent"]) {
    if (key in record) collectTextSnippets(record[key], out, depth + 1);
  }
}

export function parseElementTapCoordinates(output: unknown): {
  readonly x: number;
  readonly y: number;
  readonly bounds?: IphoneControlPointRect | undefined;
  readonly label?: string | undefined;
} | null {
  const texts: string[] = [];
  collectTextSnippets(output, texts);
  for (const text of texts) {
    // Matches `ictl-ui` Element::describe(): `Button "Battery" @(215,676) 390x53`.
    const match =
      /@\(\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*\)(?:\s+(\d+(?:\.\d+)?)x(\d+(?:\.\d+)?))?/u.exec(
        text,
      );
    if (!match) continue;
    const x = Number(match[1]);
    const y = Number(match[2]);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    const width = match[3] ? Number(match[3]) : undefined;
    const height = match[4] ? Number(match[4]) : undefined;
    const labelMatch = /"([^"\n]{1,80})"/u.exec(text);
    const bounds =
      width !== undefined &&
      height !== undefined &&
      Number.isFinite(width) &&
      Number.isFinite(height) &&
      width > 0 &&
      height > 0
        ? { x: x - width / 2, y: y - height / 2, width, height }
        : undefined;
    return {
      x,
      y,
      ...(bounds ? { bounds } : {}),
      ...(labelMatch?.[1] ? { label: labelMatch[1] } : {}),
    };
  }
  return null;
}

function parseDimensionsFromText(
  output: unknown,
): { readonly width: number; readonly height: number } | null {
  const texts: string[] = [];
  collectTextSnippets(output, texts);
  for (const text of texts) {
    const match = /\b(\d{3,4})\s*[×x]\s*(\d{3,4})\s*(?:pt|points?)?\b/iu.exec(text);
    if (!match) continue;
    const width = Number(match[1]);
    const height = Number(match[2]);
    if (width >= 200 && width <= 2000 && height >= 200 && height <= 3000) {
      return { width, height };
    }
  }
  return null;
}

function findStructuredScreenshot(value: unknown, depth = 0): Record<string, unknown> | undefined {
  if (depth > 5) return undefined;
  const record = asRecord(value);
  if (!record) return undefined;
  if (
    record.type === "screenshot" ||
    (finiteNumber(record.point_width) !== undefined &&
      finiteNumber(record.point_height) !== undefined)
  ) {
    return record;
  }
  for (const key of ["structuredContent", "structured_content", "screenshot", "result", "data"]) {
    if (key in record) {
      const found = findStructuredScreenshot(record[key], depth + 1);
      if (found) return found;
    }
  }
  return undefined;
}

function findImageBlock(
  value: unknown,
  depth = 0,
): { readonly data: string; readonly mimeType: string } | null {
  if (depth > 6) return null;
  if (Array.isArray(value)) {
    for (const entry of value) {
      const found = findImageBlock(entry, depth + 1);
      if (found) return found;
    }
    return null;
  }
  const record = asRecord(value);
  if (!record) return null;
  if (record.type === "image") {
    const directData = nonEmptyString(record.data);
    if (directData) {
      const mimeType =
        nonEmptyString(record.mimeType) ?? nonEmptyString(record.media_type) ?? "image/jpeg";
      return { data: directData, mimeType };
    }
    const source = asRecord(record.source);
    const sourceData = nonEmptyString(source?.data);
    if (sourceData) {
      const mimeType =
        nonEmptyString(source?.media_type) ?? nonEmptyString(source?.mimeType) ?? "image/jpeg";
      return { data: sourceData, mimeType };
    }
  }
  const directJpeg = nonEmptyString(record.jpeg_base64);
  if (directJpeg) {
    return { data: directJpeg, mimeType: "image/jpeg" };
  }
  for (const key of ["content", "result", "output", "data", "structuredContent"]) {
    if (key in record) {
      const found = findImageBlock(record[key], depth + 1);
      if (found) return found;
    }
  }
  return null;
}

function parsePointRect(value: unknown): IphoneControlPointRect | undefined {
  const record = asRecord(value);
  if (!record) return undefined;
  const x = finiteNumber(record.x);
  const y = finiteNumber(record.y);
  const width = finiteNumber(record.width);
  const height = finiteNumber(record.height);
  if (
    x === undefined ||
    y === undefined ||
    width === undefined ||
    height === undefined ||
    width <= 0 ||
    height <= 0
  ) {
    return undefined;
  }
  return { x, y, width, height };
}

export function extractMcpScreenshot(
  output: unknown,
  itemId: string,
  timestamp?: string,
): IphoneControlScreenshot | null {
  const image = findImageBlock(output);
  if (!image) return null;
  const dataUrl = image.data.startsWith("data:")
    ? image.data
    : `data:${image.mimeType};base64,${image.data}`;
  const structured = findStructuredScreenshot(output);
  const texts: string[] = [];
  collectTextSnippets(output, texts);
  const width = finiteNumber(structured?.width);
  const height = finiteNumber(structured?.height);
  const pointWidth = finiteNumber(structured?.point_width);
  const pointHeight = finiteNumber(structured?.point_height);
  const coordinateScale = finiteNumber(structured?.coordinate_scale);
  const region = parsePointRect(structured?.region);
  const caption = texts[0];
  return {
    itemId,
    dataUrl,
    mimeType: image.mimeType,
    ...(width !== undefined ? { width } : {}),
    ...(height !== undefined ? { height } : {}),
    ...(pointWidth !== undefined ? { pointWidth } : {}),
    ...(pointHeight !== undefined ? { pointHeight } : {}),
    ...(coordinateScale !== undefined ? { coordinateScale } : {}),
    ...(region ? { region } : {}),
    ...(caption ? { caption } : {}),
    ...(timestamp ? { timestamp } : {}),
  };
}

interface StructuredUiElement {
  readonly label?: string | undefined;
  readonly id?: string | undefined;
  readonly type?: string | undefined;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

function parseElementsArray(raw: unknown): ReadonlyArray<StructuredUiElement> {
  if (!Array.isArray(raw)) return [];
  const out: StructuredUiElement[] = [];
  for (const entry of raw) {
    const rec = asRecord(entry);
    if (!rec) continue;
    const x = finiteNumber(rec.x);
    const y = finiteNumber(rec.y);
    const width = finiteNumber(rec.width);
    const height = finiteNumber(rec.height);
    if (x === undefined || y === undefined || width === undefined || height === undefined) {
      continue;
    }
    out.push({
      label: nonEmptyString(rec.label) ?? nonEmptyString(rec.title) ?? nonEmptyString(rec.value),
      id: nonEmptyString(rec.id) ?? nonEmptyString(rec.identifier),
      type: nonEmptyString(rec.type) ?? nonEmptyString(rec.kind),
      x,
      y,
      width,
      height,
    });
  }
  return out;
}

function extractStructuredElements(output: unknown): ReadonlyArray<StructuredUiElement> {
  const rec = asRecord(output);
  if (!rec) return [];
  const structured = asRecord(rec.structuredContent);
  if (structured && Array.isArray(structured.elements)) {
    return parseElementsArray(structured.elements);
  }
  if (Array.isArray(rec.elements)) {
    return parseElementsArray(rec.elements);
  }
  if (typeof rec.content === "string" && rec.content.trim().startsWith("{")) {
    try {
      const parsed = asRecord(JSON.parse(rec.content));
      if (parsed && Array.isArray(parsed.elements)) {
        return parseElementsArray(parsed.elements);
      }
    } catch {
      // Ignore malformed JSON snippets.
    }
  }
  return [];
}

function isDeliveryNotSent(output: unknown): boolean {
  const rec = asRecord(output);
  if (!rec) return false;
  const structured = asRecord(rec.structuredContent);
  if (structured?.delivery === "not_sent") return true;
  if (rec.delivery === "not_sent") return true;
  return false;
}

function resolveTapFromElementTree(
  elements: ReadonlyArray<StructuredUiElement>,
  args: Record<string, unknown> | undefined,
): {
  readonly x: number;
  readonly y: number;
  readonly bounds: IphoneControlPointRect;
  readonly label?: string | undefined;
} | null {
  if (elements.length === 0) return null;
  const targetId = nonEmptyString(args?.id)?.toLowerCase();
  const targetText = nonEmptyString(args?.text)?.toLowerCase();
  const targetKind = nonEmptyString(args?.kind)?.toLowerCase();
  if (!targetId && !targetText) return null;

  const kindMatches = (el: StructuredUiElement) =>
    !targetKind || el.type?.toLowerCase() === targetKind;

  const findBest = (
    predicate: (el: StructuredUiElement) => boolean,
  ): StructuredUiElement | undefined =>
    elements.find((el) => kindMatches(el) && predicate(el)) ?? elements.find(predicate);

  let matched: StructuredUiElement | undefined;
  if (targetId) {
    matched = findBest((el) => el.id?.toLowerCase() === targetId);
  }
  if (!matched && targetText) {
    const escaped = targetText.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const wordPattern = new RegExp(`(?:^|\\b)${escaped}(?:\\b|$)`, "i");
    matched =
      findBest((el) => el.label?.toLowerCase() === targetText) ??
      findBest((el) => el.label !== undefined && wordPattern.test(el.label)) ??
      (targetText.length >= 6
        ? findBest((el) => el.label?.toLowerCase().includes(targetText) === true)
        : undefined);
  }
  if (!matched) return null;

  return {
    x: matched.x + matched.width / 2,
    y: matched.y + matched.height / 2,
    bounds: {
      x: matched.x,
      y: matched.y,
      width: matched.width,
      height: matched.height,
    },
    ...(matched.label ? { label: matched.label } : {}),
  };
}

const MAX_COMPACT_ELEMENTS = 80;

/**
 * Compact wire-safe overlay metadata extracted from an iphone-control dynamic_tool output.
 * Preserves element bounds, delivery status, tapped coordinates, and screenshot geometry
 * without carrying base64 image payloads over the thread websocket.
 */
export function compactIphoneControlWireOutput(
  output: unknown,
  toolName: string | null | undefined,
): Record<string, unknown> | undefined {
  if (normalizeIphoneControlToolName(toolName) === null) return undefined;
  const result: Record<string, unknown> = {};

  const rec = asRecord(output);
  const structured = asRecord(rec?.structuredContent);
  const delivery = structured?.delivery ?? rec?.delivery;
  if (delivery === "sent" || delivery === "not_sent") {
    result.delivery = delivery;
  }

  const elements = extractStructuredElements(output);
  if (elements.length > 0) {
    result.elements = elements.slice(0, MAX_COMPACT_ELEMENTS).map((el) => ({
      ...(el.label ? { label: el.label.slice(0, 120) } : {}),
      ...(el.id ? { id: el.id.slice(0, 120) } : {}),
      ...(el.type ? { type: el.type.slice(0, 48) } : {}),
      x: el.x,
      y: el.y,
      width: el.width,
      height: el.height,
    }));
  }

  const tapped = parseElementTapCoordinates(output);
  if (tapped) {
    result.tapped = tapped;
  }

  const shot = findStructuredScreenshot(output);
  if (shot) {
    const compactShot: Record<string, unknown> = {};
    for (const key of ["width", "height", "point_width", "point_height", "coordinate_scale"]) {
      const value = finiteNumber(shot[key]);
      if (value !== undefined) compactShot[key] = value;
    }
    const region = parsePointRect(shot.region);
    if (region) compactShot.region = region;
    if (Object.keys(compactShot).length > 0) {
      result.screenshot = compactShot;
    }
  }

  const imageCount = toolOutputImages(output).length;
  if (imageCount > 0) {
    result.outputImageCount = imageCount;
  }

  return Object.keys(result).length > 0 ? result : undefined;
}

/**
 * Returns the number of `tool-output-image` assets attached to an iphone-control dynamic tool output,
 * working both on wire-projected compact outputs and unprojected detail outputs.
 */
export function extractIphoneToolOutputImageCount(output: unknown): number {
  const rec = asRecord(output);
  const compactCount = finiteNumber(rec?.outputImageCount);
  if (compactCount !== undefined && compactCount > 0) {
    return Math.min(8, Math.floor(compactCount));
  }
  return Math.min(8, toolOutputImages(output).length);
}

function parseCompactTapped(output: unknown): {
  readonly x: number;
  readonly y: number;
  readonly bounds?: IphoneControlPointRect | undefined;
  readonly label?: string | undefined;
} | null {
  const tapped = asRecord(asRecord(output)?.tapped);
  if (!tapped) return null;
  const x = finiteNumber(tapped.x);
  const y = finiteNumber(tapped.y);
  if (x === undefined || y === undefined) return null;
  const bounds = parsePointRect(tapped.bounds);
  const label = nonEmptyString(tapped.label);
  return {
    x,
    y,
    ...(bounds ? { bounds } : {}),
    ...(label ? { label } : {}),
  };
}

function extractGestureFromArgs(
  tool: IphoneControlToolName,
  args: Record<string, unknown> | undefined,
  output: unknown,
  meta: {
    readonly id: string;
    readonly itemId: string;
    readonly sourceTool:
      | "iphone_tap"
      | "iphone_tap_element"
      | "iphone_long_press"
      | "iphone_swipe"
      | "iphone_batch";
    readonly status: string;
    readonly timestamp?: string | undefined;
  },
  elementContext?: {
    readonly previousElements: ReadonlyArray<StructuredUiElement>;
    readonly currentElements: ReadonlyArray<StructuredUiElement>;
  },
): IphoneControlGesture | null {
  if (tool === "iphone_tap") {
    const x = finiteNumber(args?.x);
    const y = finiteNumber(args?.y);
    if (x === undefined || y === undefined) return null;
    const count = Math.max(1, Math.round(finiteNumber(args?.count) ?? 1));
    return {
      kind: "tap",
      id: meta.id,
      itemId: meta.itemId,
      tool: meta.sourceTool === "iphone_batch" ? "iphone_batch" : "iphone_tap",
      x,
      y,
      count,
      status: meta.status,
      ...(meta.timestamp ? { timestamp: meta.timestamp } : {}),
    };
  }
  if (tool === "iphone_tap_element") {
    if (isDeliveryNotSent(output)) return null;
    const parsed =
      parseCompactTapped(output) ??
      parseElementTapCoordinates(output) ??
      (elementContext
        ? (resolveTapFromElementTree(elementContext.previousElements, args) ??
          resolveTapFromElementTree(elementContext.currentElements, args))
        : null);
    if (!parsed) return null;
    const label = parsed.label ?? nonEmptyString(args?.text) ?? nonEmptyString(args?.id);
    return {
      kind: "tap",
      id: meta.id,
      itemId: meta.itemId,
      tool: meta.sourceTool === "iphone_batch" ? "iphone_batch" : "iphone_tap_element",
      x: parsed.x,
      y: parsed.y,
      count: 1,
      ...(label ? { label } : {}),
      ...(parsed.bounds ? { bounds: parsed.bounds } : {}),
      status: meta.status,
      ...(meta.timestamp ? { timestamp: meta.timestamp } : {}),
    };
  }
  if (tool === "iphone_long_press") {
    const x = finiteNumber(args?.x);
    const y = finiteNumber(args?.y);
    if (x === undefined || y === undefined) return null;
    const seconds = Math.max(0.1, finiteNumber(args?.seconds) ?? 1);
    return {
      kind: "long_press",
      id: meta.id,
      itemId: meta.itemId,
      tool: meta.sourceTool === "iphone_batch" ? "iphone_batch" : "iphone_long_press",
      x,
      y,
      seconds,
      status: meta.status,
      ...(meta.timestamp ? { timestamp: meta.timestamp } : {}),
    };
  }
  if (tool === "iphone_swipe") {
    const fromX = finiteNumber(args?.from_x);
    const fromY = finiteNumber(args?.from_y);
    const toX = finiteNumber(args?.to_x);
    const toY = finiteNumber(args?.to_y);
    if (fromX === undefined || fromY === undefined || toX === undefined || toY === undefined) {
      return null;
    }
    return {
      kind: "swipe",
      id: meta.id,
      itemId: meta.itemId,
      tool: meta.sourceTool === "iphone_batch" ? "iphone_batch" : "iphone_swipe",
      fromX,
      fromY,
      toX,
      toY,
      seconds: Math.max(0.05, finiteNumber(args?.seconds) ?? 0.3),
      hold: Math.max(0, finiteNumber(args?.hold) ?? 0),
      status: meta.status,
      ...(meta.timestamp ? { timestamp: meta.timestamp } : {}),
    };
  }
  return null;
}

function summarizeAction(
  tool: IphoneControlToolName,
  args: Record<string, unknown> | undefined,
): string {
  switch (tool) {
    case "iphone_tap": {
      const x = finiteNumber(args?.x);
      const y = finiteNumber(args?.y);
      return x !== undefined && y !== undefined
        ? `Tap (${Math.round(x)}, ${Math.round(y)})`
        : "Tap";
    }
    case "iphone_tap_element": {
      const target = nonEmptyString(args?.text) ?? nonEmptyString(args?.id);
      return target ? `Tap "${target}"` : "Tap element";
    }
    case "iphone_long_press": {
      const x = finiteNumber(args?.x);
      const y = finiteNumber(args?.y);
      return x !== undefined && y !== undefined
        ? `Long press (${Math.round(x)}, ${Math.round(y)})`
        : "Long press";
    }
    case "iphone_swipe": {
      const fromX = finiteNumber(args?.from_x);
      const fromY = finiteNumber(args?.from_y);
      const toX = finiteNumber(args?.to_x);
      const toY = finiteNumber(args?.to_y);
      return fromX !== undefined && fromY !== undefined && toX !== undefined && toY !== undefined
        ? `Swipe (${Math.round(fromX)},${Math.round(fromY)}) → (${Math.round(toX)},${Math.round(toY)})`
        : "Swipe";
    }
    case "iphone_type_text": {
      const text = nonEmptyString(args?.text);
      return text ? `Type "${text.slice(0, 32)}"` : "Type text";
    }
    case "iphone_press_button": {
      const button = nonEmptyString(args?.button);
      return button ? `Press ${button}` : "Press button";
    }
    case "iphone_launch_app": {
      const app = nonEmptyString(args?.app);
      return app ? `Launch ${app}` : "Launch app";
    }
    case "iphone_terminate_app": {
      const app = nonEmptyString(args?.app);
      return app ? `Close ${app}` : "Close app";
    }
    case "iphone_open_url": {
      const url = nonEmptyString(args?.url);
      return url ? `Open ${url.slice(0, 40)}` : "Open URL";
    }
    case "iphone_screenshot":
      return "Screenshot";
    case "iphone_list_elements":
      return "Inspect elements";
    case "iphone_wait_for": {
      const text = nonEmptyString(args?.text);
      return text ? `Wait for "${text.slice(0, 28)}"` : "Wait for element";
    }
    case "iphone_scroll_collect":
      return "Scroll & collect";
    case "iphone_batch": {
      const steps = Array.isArray(args?.steps) ? args.steps.length : 0;
      return steps > 0 ? `Batch (${steps} steps)` : "Batch";
    }
    default:
      return tool.replace(/^iphone_/, "").replaceAll("_", " ");
  }
}

export function extractIphoneControlActivity(
  items: ReadonlyArray<IphoneControlTurnItemLike>,
): IphoneControlOverlayState {
  const gestures: IphoneControlGesture[] = [];
  let latestAction: IphoneControlActionSummary | null = null;
  let latestScreenshot: IphoneControlScreenshot | null = null;
  let screenSize: { readonly width: number; readonly height: number } | null = null;
  let toolCallCount = 0;
  let previousElements: ReadonlyArray<StructuredUiElement> = [];

  for (let index = 0; index < items.length; index++) {
    const item = items[index];
    if (!item || item.type !== "dynamic_tool") continue;
    const tool = normalizeIphoneControlToolName(item.toolName);
    if (tool === null) continue;
    toolCallCount += 1;
    const itemId = nonEmptyString(item.id) ?? `iphone-item-${index}`;
    const status = nonEmptyString(item.status) ?? "completed";
    const timestamp = timestampOf(item.completedAt) ?? timestampOf(item.startedAt);
    const args = asRecord(item.input);
    const currentElements = extractStructuredElements(item.output);
    const elementContext = { previousElements, currentElements };

    latestAction = {
      id: itemId,
      tool,
      label: summarizeAction(tool, args),
      status,
      ...(timestamp ? { timestamp } : {}),
    };

    if (tool === "iphone_batch") {
      const steps = Array.isArray(args?.steps) ? args.steps : [];
      steps.forEach((step, stepIndex) => {
        const stepRecord = asRecord(step);
        const stepTool = normalizeIphoneControlToolName(nonEmptyString(stepRecord?.tool));
        if (!stepTool) return;
        const gesture = extractGestureFromArgs(
          stepTool,
          stepRecord,
          undefined,
          {
            id: `${itemId}:step:${stepIndex}`,
            itemId,
            sourceTool: "iphone_batch",
            status,
            timestamp,
          },
          elementContext,
        );
        if (gesture) gestures.push(gesture);
      });
    } else if (
      tool === "iphone_tap" ||
      tool === "iphone_tap_element" ||
      tool === "iphone_long_press" ||
      tool === "iphone_swipe"
    ) {
      const gesture = extractGestureFromArgs(
        tool,
        args,
        item.output,
        {
          id: itemId,
          itemId,
          sourceTool: tool,
          status,
          timestamp,
        },
        elementContext,
      );
      if (gesture) gestures.push(gesture);
    }

    if (currentElements.length > 0) {
      previousElements = currentElements;
    }

    const screenshot = extractMcpScreenshot(item.output, itemId, timestamp);
    if (screenshot) {
      latestScreenshot = screenshot;
      if (screenshot.pointWidth && screenshot.pointHeight) {
        screenSize = { width: screenshot.pointWidth, height: screenshot.pointHeight };
      } else if (!screenshot.region && screenshot.width && screenshot.height) {
        screenSize = { width: screenshot.width, height: screenshot.height };
      }
    } else if (tool === "iphone_status") {
      const dims = parseDimensionsFromText(item.output);
      if (dims) screenSize = dims;
    }
  }

  return {
    gestures,
    latestGesture: gestures.at(-1) ?? null,
    latestAction,
    latestScreenshot,
    screenSize,
    toolCallCount,
  };
}
