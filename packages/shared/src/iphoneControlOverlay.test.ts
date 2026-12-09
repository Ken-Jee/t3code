import { describe, expect, it } from "vite-plus/test";

import {
  compactIphoneControlWireOutput,
  extractIphoneControlActivity,
  extractIphoneToolOutputImageCount,
  extractMcpScreenshot,
  normalizeIphoneControlToolName,
  parseElementTapCoordinates,
} from "./iphoneControlOverlay.ts";

describe("normalizeIphoneControlToolName", () => {
  it("recognizes plain and provider-prefixed iphone-control MCP tool names", () => {
    expect(normalizeIphoneControlToolName("iphone_tap")).toBe("iphone_tap");
    expect(normalizeIphoneControlToolName("mcp__iphone-control__iphone_swipe")).toBe(
      "iphone_swipe",
    );
    expect(normalizeIphoneControlToolName("iphone-control.iphone_tap_element")).toBe(
      "iphone_tap_element",
    );
    expect(normalizeIphoneControlToolName("mcp_iphone_control_iphone_screenshot")).toBe(
      "iphone_screenshot",
    );
    expect(normalizeIphoneControlToolName("iphone-control/iphone_batch")).toBe("iphone_batch");
    expect(normalizeIphoneControlToolName("mcp__github__list_issues")).toBeNull();
    expect(normalizeIphoneControlToolName(null)).toBeNull();
  });
});

describe("parseElementTapCoordinates", () => {
  it("extracts coordinates, bounding box, and label from ictl-ui Element::describe() output", () => {
    const parsed = parseElementTapCoordinates({
      content: [
        {
          type: "text",
          text: 'Tapped Button "Battery" id="com.apple.settings.battery" @(215,334) 390x53',
        },
      ],
    });
    expect(parsed).toEqual({
      x: 215,
      y: 334,
      label: "Battery",
      bounds: { x: 20, y: 307.5, width: 390, height: 53 },
    });
  });

  it("handles localized Chinese element tap responses", () => {
    const parsed = parseElementTapCoordinates('已点击 Button "显示与亮度" @(215,676) 390x53');
    expect(parsed).toEqual({
      x: 215,
      y: 676,
      label: "显示与亮度",
      bounds: { x: 20, y: 649.5, width: 390, height: 53 },
    });
  });
});

describe("extractMcpScreenshot", () => {
  it("parses standard MCP image blocks with structured screenshot geometry", () => {
    const shot = extractMcpScreenshot(
      {
        content: [
          { type: "image", data: "AAAA", mimeType: "image/jpeg" },
          { type: "text", text: "Screenshot 430x932 pt" },
        ],
        structuredContent: {
          type: "screenshot",
          width: 430,
          height: 932,
          point_width: 430,
          point_height: 932,
          coordinate_scale: 1,
        },
      },
      "item-1",
      "2026-12-09T00:00:00.000Z",
    );
    expect(shot).toEqual({
      itemId: "item-1",
      dataUrl: "data:image/jpeg;base64,AAAA",
      mimeType: "image/jpeg",
      width: 430,
      height: 932,
      pointWidth: 430,
      pointHeight: 932,
      coordinateScale: 1,
      caption: "Screenshot 430x932 pt",
      timestamp: "2026-12-09T00:00:00.000Z",
    });
  });

  it("parses Anthropic-shaped base64 image blocks", () => {
    const shot = extractMcpScreenshot(
      [
        {
          type: "image",
          source: { type: "base64", media_type: "image/png", data: "BBBB" },
        },
      ],
      "item-2",
    );
    expect(shot?.dataUrl).toBe("data:image/png;base64,BBBB");
    expect(shot?.mimeType).toBe("image/png");
  });
});

describe("extractIphoneControlActivity", () => {
  it("extracts taps, element taps, long-presses, swipes, batch steps, and screenshots", () => {
    const state = extractIphoneControlActivity([
      {
        id: "unrelated",
        type: "dynamic_tool",
        toolName: "read_file",
        status: "completed",
        input: { path: "README.md" },
      },
      {
        id: "shot-1",
        type: "dynamic_tool",
        toolName: "mcp__iphone-control__iphone_screenshot",
        status: "completed",
        input: {},
        output: {
          content: [{ type: "image", data: "JPEGDATA", mimeType: "image/jpeg" }],
          structuredContent: {
            type: "screenshot",
            width: 393,
            height: 852,
            point_width: 393,
            point_height: 852,
          },
        },
      },
      {
        id: "tap-1",
        type: "dynamic_tool",
        toolName: "iphone_tap",
        status: "completed",
        input: { x: 120, y: 240, count: 2 },
      },
      {
        id: "tap-el-1",
        type: "dynamic_tool",
        toolName: "iphone-control.iphone_tap_element",
        status: "completed",
        input: { text: "Battery" },
        output: 'Tapped Button "Battery" @(196,420) 350x48',
      },
      {
        id: "batch-1",
        type: "dynamic_tool",
        toolName: "mcp__iphone-control__iphone_batch",
        status: "completed",
        input: {
          steps: [
            { tool: "iphone_long_press", x: 90, y: 310, seconds: 1.2 },
            { tool: "iphone_swipe", from_x: 196, from_y: 700, to_x: 196, to_y: 220, seconds: 0.4 },
          ],
        },
      },
    ]);

    expect(state.toolCallCount).toBe(4);
    expect(state.screenSize).toEqual({ width: 393, height: 852 });
    expect(state.latestScreenshot?.dataUrl).toBe("data:image/jpeg;base64,JPEGDATA");
    expect(state.gestures).toHaveLength(4);
    expect(state.gestures[0]).toMatchObject({ kind: "tap", x: 120, y: 240, count: 2 });
    expect(state.gestures[1]).toMatchObject({
      kind: "tap",
      tool: "iphone_tap_element",
      x: 196,
      y: 420,
      label: "Battery",
    });
    expect(state.gestures[2]).toMatchObject({
      kind: "long_press",
      tool: "iphone_batch",
      x: 90,
      y: 310,
      seconds: 1.2,
    });
    expect(state.gestures[3]).toMatchObject({
      kind: "swipe",
      tool: "iphone_batch",
      fromX: 196,
      fromY: 700,
      toX: 196,
      toY: 220,
    });
    expect(state.latestGesture?.id).toBe("batch-1:step:1");
    expect(state.latestAction?.label).toBe("Batch (2 steps)");
  });

  it("resolves iphone_tap_element and batch tap steps from structuredContent.elements", () => {
    const state = extractIphoneControlActivity([
      {
        id: "list-1",
        type: "dynamic_tool",
        toolName: "mcp__iphone-control__iphone_list_elements",
        status: "completed",
        input: {},
        output: {
          structuredContent: {
            elements: [
              { type: "Button", label: "Stopwatch", x: 215.5, y: 877, width: 105, height: 54 },
            ],
          },
        },
      },
      {
        id: "tap-stopwatch",
        type: "dynamic_tool",
        toolName: "mcp__iphone-control__iphone_tap_element",
        status: "completed",
        // oxlint-disable-next-line unicorn/no-thenable -- iphone-control MCP input field is literally named `then`
        input: { text: "Stopwatch", then: "elements" },
        output: {
          structuredContent: {
            delivery: "sent",
            elements: [
              { type: "Button", label: "Start", x: 340, y: 440, width: 84, height: 84 },
              { type: "Button", label: "Stopwatch", x: 215.5, y: 877, width: 105, height: 54 },
            ],
          },
        },
      },
      {
        id: "tap-missed",
        type: "dynamic_tool",
        toolName: "mcp__iphone-control__iphone_tap_element",
        status: "completed",
        input: { text: "Start" },
        output: { structuredContent: { delivery: "not_sent" } },
      },
      {
        id: "batch-start",
        type: "dynamic_tool",
        toolName: "mcp__iphone-control__iphone_batch",
        status: "completed",
        input: {
          steps: [{ tool: "iphone_tap_element", text: "Start", kind: "Button" }],
        },
      },
    ]);

    expect(state.gestures).toHaveLength(2);
    expect(state.gestures[0]).toMatchObject({
      kind: "tap",
      tool: "iphone_tap_element",
      label: "Stopwatch",
      x: 268,
      y: 904,
      bounds: { x: 215.5, y: 877, width: 105, height: 54 },
    });
    expect(state.gestures[1]).toMatchObject({
      kind: "tap",
      tool: "iphone_batch",
      label: "Start",
      x: 382,
      y: 482,
      bounds: { x: 340, y: 440, width: 84, height: 84 },
    });

    const compacted = compactIphoneControlWireOutput(
      {
        content: [{ type: "image", data: "HUGE_BASE64", mimeType: "image/jpeg" }],
        structuredContent: {
          delivery: "sent",
          elements: [{ type: "Button", label: "Start", x: 340, y: 440, width: 84, height: 84 }],
          screenshot: { width: 440, height: 956, point_width: 440, point_height: 956 },
        },
      },
      "mcp__iphone-control__iphone_tap_element",
    );
    expect(compacted).toEqual({
      delivery: "sent",
      elements: [{ label: "Start", type: "Button", x: 340, y: 440, width: 84, height: 84 }],
      screenshot: { width: 440, height: 956, point_width: 440, point_height: 956 },
      outputImageCount: 1,
    });
    expect(extractIphoneToolOutputImageCount(compacted)).toBe(1);
    expect(compactIphoneControlWireOutput({ ok: true }, "bash")).toBeUndefined();
  });
});
