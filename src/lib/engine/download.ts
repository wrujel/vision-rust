import type { ModelFile } from "./models";

const SHELF = "vision-rust-models-1";
/** Milliseconds without a single byte after which a download counts as stuck. */
const STALL = 15_000;
/** So many times in a row a download may get stuck without anything new. */
const TRIES = 3;

/** `caches` is missing on pages that are not secure. The app then simply downloads again. */
async function openShelf(): Promise<Cache | null> {
  try {
    return await caches.open(SHELF);
  } catch {
    return null;
  }
}

/** Reads a file into `bytes`, beginning after what `got` counts already, and counts on. */
async function read(file: ModelFile, bytes: Uint8Array, got: { bytes: number }, onBytes: () => void): Promise<void> {
  const stop = new AbortController();
  let timer = setTimeout(() => stop.abort(), STALL);
  try {
    const headers: HeadersInit = got.bytes > 0 ? { Range: `bytes=${got.bytes}-` } : {};
    const response = await fetch(file.url, { headers, signal: stop.signal });
    if (!response.ok || !response.body) throw new Error(`Its file could not be fetched (${response.status}).`);
    // Not every server can go on in the middle.
    if (response.status !== 206) got.bytes = 0;
    for await (const chunk of response.body) {
      clearTimeout(timer);
      timer = setTimeout(() => stop.abort(), STALL);
      if (got.bytes + chunk.length > bytes.length) throw new Error("Its file is larger than expected.");
      bytes.set(chunk, got.bytes);
      got.bytes += chunk.length;
      onBytes();
    }
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Fetches a model file, or takes it from the browser's storage when it is already there.
 * `onProgress` gets the share that has arrived, from 0 to 1.
 */
export async function download(file: ModelFile, onProgress: (share: number) => void): Promise<Uint8Array<ArrayBuffer>> {
  const shelf = await openShelf();
  const kept = await shelf?.match(file.url);
  if (kept) {
    const bytes = new Uint8Array(await kept.arrayBuffer());
    if (bytes.length === file.bytes) {
      onProgress(1);
      return bytes;
    }
    await shelf?.delete(file.url);
  }

  const bytes = new Uint8Array(file.bytes);
  const got = { bytes: 0 };
  let failures = 0;
  while (got.bytes < file.bytes) {
    const before = got.bytes;
    try {
      await read(file, bytes, got, () => onProgress(got.bytes / file.bytes));
    } catch (error) {
      // An answer that makes no sense stays that way. A line that went dead may come back.
      if (error instanceof Error && error.message.startsWith("Its file")) throw error;
    }
    failures = got.bytes > before ? 0 : failures + 1;
    if (failures === TRIES) throw new Error("Its file could not be fetched. Check your connection.");
  }

  // A full disk or a private window must not stop the app: the file is in memory already.
  await shelf?.put(file.url, new Response(bytes)).catch(() => {});
  return bytes;
}

/** Whether a file is already in the browser's storage, so using it costs no download. */
export async function isKept(file: ModelFile): Promise<boolean> {
  const shelf = await openShelf();
  return (await shelf?.match(file.url)) !== undefined;
}
