import { PROVIDER_SEND_TURN_MAX_IMAGE_BYTES } from "@t3tools/contracts/chatAttachment";
import { type OrchestrationV2TurnItem } from "@t3tools/contracts/orchestrationV2";
import { expandHomePath } from "@t3tools/provider-core/server/pathExpansion";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { imageMimeTypeFromBytes } from "@t3tools/shared/image";
import { viewedImagePreviewPath } from "@t3tools/shared/mediaPreview";
import { isNetworkPath } from "@t3tools/shared/path";
import { MAX_TOOL_OUTPUT_IMAGE_BASE64_LENGTH, toolOutputImages } from "@t3tools/shared/toolOutput";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Predicate from "effect/Predicate";

import {
  mediaFileRevision,
  openMediaFile,
  readMediaFileHeader,
  statMediaFile,
} from "../assets/MediaFile.ts";
import { makeIsServerInternalPath } from "../auth/serverInternalPaths.ts";
import * as ServerConfig from "../config.ts";

type ImageRead = Extract<OrchestrationV2TurnItem, { type: "dynamic_tool" }> & {
  viewedImagePath: string;
};

export function isCompletedImageRead(item: OrchestrationV2TurnItem): item is ImageRead {
  return (
    item.type === "dynamic_tool" &&
    item.status === "completed" &&
    viewedImagePreviewPath(item.viewedImagePath) !== undefined
  );
}

function providerImageBytes(output: unknown) {
  const data =
    Predicate.isObject(output) && output.type === "image" && Predicate.isObject(output.file)
      ? output.file.base64
      : toolOutputImages(output)[0]?.data;
  if (typeof data !== "string" || !data || data.length > MAX_TOOL_OUTPUT_IMAGE_BASE64_LENGTH)
    return null;
  const bytes = Buffer.from(data, "base64");
  return bytes.length <= PROVIDER_SEND_TURN_MAX_IMAGE_BYTES && imageMimeTypeFromBytes(bytes)
    ? bytes
    : null;
}

export const makeViewedImageSnapshot = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const config = yield* ServerConfig.ServerConfig;
  const home = yield* HostProcess.HomeDirectory;
  const digest = yield* Digest.Digest;
  const isInternal = yield* makeIsServerInternalPath;

  const readImage = Effect.fn("ViewedImageSnapshot.readImage")(function* (
    source: string,
    cwd: string | null,
  ) {
    if (isNetworkPath(source) || (!path.isAbsolute(source) && (!cwd || isNetworkPath(cwd))))
      return null;
    const canonical = yield* fs.realPath(path.resolve(cwd ?? "", source));
    if (
      isNetworkPath(canonical) ||
      !viewedImagePreviewPath(canonical) ||
      (yield* isInternal(canonical))
    )
      return null;
    const file = yield* openMediaFile(canonical);
    if (!file || file.info.size <= 0n || file.info.size > PROVIDER_SEND_TURN_MAX_IMAGE_BYTES)
      return null;
    const bytes = yield* readMediaFileHeader(canonical, file, Number(file.info.size));
    if (
      bytes.length !== Number(file.info.size) ||
      mediaFileRevision(file.info) !== mediaFileRevision(yield* statMediaFile(canonical, file))
    )
      return null;
    return bytes;
  });

  return Effect.fn("ViewedImageSnapshot.capture")(
    function* (item: ImageRead, cwd: string | null) {
      const raw = item.viewedImagePath.trim();
      const source =
        /^file:/i.test(raw) && URL.canParse(raw)
          ? yield* path.fromFileUrl(new URL(raw))
          : expandHomePath(raw, home);
      const name = path.basename(source);
      if (!viewedImagePreviewPath(name) || name.includes(":")) return item;
      // A provider can replay a completed tool call after the source has changed.
      const key = Hex.encode(
        yield* digest.digest(Digest.sha256, new TextEncoder().encode(item.id)),
      );
      const threadDir = path.join(config.stateDir, "viewed-images", Hex.encode(item.threadId));
      const directory = path.join(threadDir, key);
      const target = path.join(directory, name);
      if (!(yield* fs.exists(target))) {
        const bytes = providerImageBytes(item.output) ?? (yield* readImage(source, cwd));
        if (!bytes) return item;
        yield* fs.makeDirectory(threadDir, { recursive: true, mode: 0o700 });
        const tmp = yield* fs.makeTempDirectoryScoped({ directory: threadDir });
        yield* fs.writeFile(path.join(tmp, name), bytes, { mode: 0o600 });
        // Publish the whole directory: a concurrent replay cannot replace a non-empty one.
        yield* fs.rename(tmp, directory).pipe(Effect.ignore);
        if (!(yield* fs.exists(target))) return item;
      }
      return { ...item, viewedImagePath: target };
    },
    Effect.scoped,
    (effect, item) => effect.pipe(Effect.orElseSucceed(() => item)),
  );
});
