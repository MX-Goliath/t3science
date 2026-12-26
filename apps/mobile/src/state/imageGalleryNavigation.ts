import * as Atom from "effect/reactivity/Atom";
import { appAtomRegistry } from "./atom-registry";

export const imageGalleryResetRevision = Atom.make(0).pipe(Atom.keepAlive);
export function resetMobileImages() {
  appAtomRegistry.set(
    imageGalleryResetRevision,
    appAtomRegistry.get(imageGalleryResetRevision) + 1,
  );
}
