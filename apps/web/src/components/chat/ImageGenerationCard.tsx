import dotMask from "@t3tools/client-runtime/assets/image-generation/dots.png";
import wave from "@t3tools/client-runtime/assets/image-generation/wave.png";
import { useGT } from "gt-react";

export function ImageGenerationCard() {
  const gt = useGT();
  return (
    <div
      role="status"
      className="relative isolate aspect-square w-80 max-w-full overflow-hidden rounded-2xl bg-black"
    >
      <img
        alt=""
        draggable={false}
        src={wave}
        className="motion-safe:animate-image-generation-sweep absolute inset-y-0 left-0 h-full w-[200%] max-w-none"
      />
      <img alt="" draggable={false} src={dotMask} className="absolute inset-0 size-full" />
      <span className="absolute inset-x-5 bottom-4 text-sm font-medium text-white/85">
        {gt("Creating image…")}
      </span>
    </div>
  );
}
