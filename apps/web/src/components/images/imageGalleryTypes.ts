import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ImageLibraryEntry } from "@t3tools/contracts/imageLibrary";

export type GalleryImage = ImageLibraryEntry & { environmentId: EnvironmentId };
export type ImageSelection = { image: GalleryImage; siblings: ReadonlyArray<GalleryImage> };
