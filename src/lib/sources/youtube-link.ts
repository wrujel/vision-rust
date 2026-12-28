export interface YouTubeLink {
  id: string;
  /** Seconds to start at. */
  start: number;
}

const ID = /^[\w-]{11}$/;

/** Reads `90`, `90s`, `1m30s` and `1h2m3s`. Anything else means the beginning. */
export function readStart(text: string | null): number {
  const match = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/.exec(text ?? "");
  if (!match) return 0;
  const [, hours = "0", minutes = "0", seconds = "0"] = match;
  return Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds);
}

/** Understands every common form of a YouTube link, or a bare video id. */
export function readYouTubeLink(text: string): YouTubeLink | null {
  const input = text.trim();
  if (ID.test(input)) return { id: input, start: 0 };
  let link: URL;
  try {
    link = new URL(/^https?:\/\//i.test(input) ? input : `https://${input}`);
  } catch {
    return null;
  }
  const host = link.hostname.replace(/^(?:www|m|music)\./, "");
  const parts = link.pathname.split("/").filter(Boolean);
  let id: string | null | undefined;
  if (host === "youtu.be") {
    id = parts[0];
  } else if (host === "youtube.com" || host === "youtube-nocookie.com") {
    id = ["shorts", "embed", "live", "v"].includes(parts[0] ?? "") ? parts[1] : link.searchParams.get("v");
  }
  if (!id || !ID.test(id)) return null;
  const start = link.searchParams.get("t") ?? link.searchParams.get("start") ?? link.hash.replace(/^#t=/, "");
  return { id, start: readStart(start) };
}
