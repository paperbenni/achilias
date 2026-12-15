"use client";

/** Native media element fed by the authenticated file proxy (range-capable). */
export function MediaPlayer({
  kind,
  src,
  title,
}: {
  kind: "video" | "audio";
  src: string;
  title: string;
}) {
  const className =
    kind === "video"
      ? "w-full max-h-[70vh] rounded-xl bg-black"
      : "w-full";
  return kind === "video" ? (
    <video
      controls
      preload="metadata"
      playsInline
      src={src}
      title={title}
      className={className}
    />
  ) : (
    <audio controls preload="metadata" src={src} title={title} className={className} />
  );
}