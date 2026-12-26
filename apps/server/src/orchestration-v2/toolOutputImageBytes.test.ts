import { NodeId, ThreadId, TurnItemId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2TurnItem } from "@t3tools/contracts/orchestrationV2";
import { toolOutputImages } from "@t3tools/shared/toolOutput";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import * as ServerConfig from "../config.ts";
import { stripUnservedToolOutputImageBytes } from "./toolOutputImageBytes.ts";
import { makeViewedImageSnapshot } from "./viewedImageSnapshot.ts";

const PNG_BYTES = 3_000;
const PNG_BASE64 = Buffer.alloc(PNG_BYTES, 7).toString("base64");
const PADDED_BASE64 = Buffer.alloc(PNG_BYTES + 1, 9).toString("base64");

const now = DateTime.makeUnsafe("2026-10-06T00:00:00.000Z");

const itemBase = {
  id: TurnItemId.make("turn-item:tool"),
  threadId: ThreadId.make("thread:tool"),
  runId: null,
  nodeId: NodeId.make("node:tool"),
  providerThreadId: null,
  providerTurnId: null,
  nativeItemRef: null,
  parentItemId: null,
  ordinal: 1,
  status: "completed",
  title: null,
  startedAt: now,
  completedAt: now,
  updatedAt: now,
} as const;

function toolItem(
  output: unknown,
  toolName = "Read",
  viewedImagePath?: string,
): OrchestrationV2TurnItem {
  return {
    ...itemBase,
    type: "dynamic_tool",
    toolName,
    input: { file_path: "/tmp/shot.png" },
    output,
    ...(viewedImagePath === undefined ? {} : { viewedImagePath }),
  };
}

function outputOf(item: OrchestrationV2TurnItem): unknown {
  return item.type === "dynamic_tool" ? item.output : undefined;
}

describe("stripUnservedToolOutputImageBytes", () => {
  it("replaces the base64 of Claude's structured Read result with its measured size", () => {
    const item = toolItem({
      type: "image",
      file: {
        base64: PNG_BASE64,
        type: "image/png",
        originalSize: PNG_BYTES,
        dimensions: { originalWidth: 180, originalHeight: 180 },
      },
    });

    expect(outputOf(stripUnservedToolOutputImageBytes(item))).toEqual({
      type: "image",
      file: {
        type: "image/png",
        originalSize: PNG_BYTES,
        dimensions: { originalWidth: 180, originalHeight: 180 },
        sizeBytes: PNG_BYTES,
      },
    });
  });

  it("keeps the screenshots a tool-output-image asset serves", () => {
    const claudeImage = {
      type: "image",
      source: { type: "base64", media_type: "image/png", data: PNG_BASE64 },
    };
    const mcpImage = { type: "image", data: PADDED_BASE64, mimeType: "image/jpeg" };
    const item = toolItem(
      { content: [{ type: "text", text: "captured" }, claudeImage, mcpImage] },
      "mcp__t3-code__device_screenshot",
    );

    const stripped = stripUnservedToolOutputImageBytes(item);

    expect(stripped).toBe(item);
    expect(toolOutputImages(outputOf(stripped))).toEqual([
      { mimeType: "image/png", data: PNG_BASE64 },
      { mimeType: "image/jpeg", data: PADDED_BASE64 },
    ]);
  });

  it("keeps the image an MCP app receives in its tool result", () => {
    const panelImage = { type: "image", mimeType: "image/png", data: PNG_BASE64 };
    const item = toolItem(
      {
        t3McpApp: {
          attachmentId: "mcp-app-html",
          server: "grafana",
          tool: "get_panel_image",
          resourceUri: "ui://mcp-grafana/panel-viewer.html",
        },
        result: {
          content: [panelImage, { type: "text", text: "http://localhost:3000/d/abc?viewPanel=1" }],
          structuredContent: {
            deeplink: "http://localhost:3000/d/abc?viewPanel=1",
            thumbnail: `data:image/png;base64,${PNG_BASE64}`,
          },
        },
      },
      "mcp__grafana__get_panel_image",
    );

    const stripped = stripUnservedToolOutputImageBytes(item);

    expect(stripped).toBe(item);
  });

  it("strips every image body when viewedImagePath previews Claude's Read result", () => {
    const item = toolItem(
      {
        content: [
          { type: "image", source: { type: "base64", media_type: "image/png", data: PNG_BASE64 } },
        ],
        structuredContent: {
          type: "image",
          file: { base64: PADDED_BASE64, type: "image/png", originalSize: PNG_BYTES + 1 },
        },
      },
      "Read",
      "/repo/shot.png",
    );

    expect(outputOf(stripUnservedToolOutputImageBytes(item))).toEqual({
      content: [
        {
          type: "image",
          source: { type: "base64", media_type: "image/png", sizeBytes: PNG_BYTES },
        },
      ],
      structuredContent: {
        type: "image",
        file: { type: "image/png", originalSize: PNG_BYTES + 1, sizeBytes: PNG_BYTES + 1 },
      },
    });
  });

  it.each([
    ["image", { type: "image", mime: "image/png" }],
    ["file", { type: "file", mime: "image/png", id: "prt_1" }],
  ])(
    "strips data-URL image bodies of an ACP Read %s attachment when viewedImagePath previews it",
    (_, attachment) => {
      const item = toolItem(
        {
          output: "Image read successfully",
          attachments: [{ ...attachment, url: `data:image/png;base64,${PNG_BASE64}` }],
        },
        "Read",
        "/repo/shot.png",
      );

      expect(JSON.stringify(outputOf(stripUnservedToolOutputImageBytes(item)))).not.toContain(
        PNG_BASE64,
      );
    },
  );

  it.each([["a non-image path", "/repo/notes.txt"]])(
    "keeps served images when viewedImagePath is %s",
    (_, viewedImagePath) => {
      const item = toolItem(
        { content: [{ type: "image", data: PNG_BASE64, mimeType: "image/png" }] },
        "Read",
        viewedImagePath,
      );

      expect(stripUnservedToolOutputImageBytes(item)).toBe(item);
    },
  );

  it("keeps image fields whose value is not a base64 body", () => {
    const item = toolItem({
      nested: {
        byId: { type: "image", data: "asset-id-42" },
        dataUrl: { type: "image", data: `data:image/png;base64,${PNG_BASE64}` },
        svg: {
          mimeType: "image/svg+xml",
          data: `<svg xmlns='http://www.w3.org/2000/svg'>${"<circle r='4'/>".repeat(8)}</svg>`,
        },
        remote: { type: "image", source: { type: "url", url: "https://example.test/shot.png" } },
        tiny: { type: "image", data: "AA==", mimeType: "image/png" },
        notImage: { mimeType: "application/pdf", data: PNG_BASE64 },
      },
    });

    expect(stripUnservedToolOutputImageBytes(item)).toBe(item);
  });
});

it.effect(
  "a repeated image path keeps each tool call's original preview, including on replay",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const capture = yield* makeViewedImageSnapshot;
      const cwd = yield* fs.makeTempDirectoryScoped();
      const source = path.join(cwd, "shot.gif");
      const first = Buffer.from("R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==", "base64");
      const second = Buffer.from("R0lGODlhAQABAIAAAP8AAP///ywAAAAAAQABAAACAUwAOw==", "base64");
      const read = {
        ...itemBase,
        type: "dynamic_tool",
        toolName: "view_image",
        input: { path: "shot.gif" },
        viewedImagePath: "shot.gif",
      } as const;
      yield* fs.writeFile(source, first);
      const before = yield* capture(read, cwd);
      yield* fs.writeFile(source, second);
      const after = yield* capture({ ...read, id: TurnItemId.make("next") }, cwd);
      expect((yield* capture(read, cwd)).viewedImagePath).toBe(before.viewedImagePath);
      const embedded = yield* capture(
        {
          ...read,
          id: TurnItemId.make("embedded"),
          toolName: "Read",
          output: { type: "image", file: { base64: first.toString("base64"), type: "image/gif" } },
        },
        cwd,
      );
      yield* fs.remove(source);
      expect(Buffer.from(yield* fs.readFile(embedded.viewedImagePath))).toEqual(first);
      expect(before.input).toEqual(read.input);
      expect(Buffer.from(yield* fs.readFile(before.viewedImagePath))).toEqual(first);
      expect(Buffer.from(yield* fs.readFile(after.viewedImagePath))).toEqual(second);
    }).pipe(
      Effect.provide(
        ServerConfig.layerTest(process.cwd(), { prefix: "viewed-images-" }).pipe(
          Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
        ),
      ),
    ),
);
