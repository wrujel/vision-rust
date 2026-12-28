/** Chrome and Edge features that TypeScript does not know yet. */

/** Names the one element that a shared tab should be narrowed to. */
type RestrictionTarget = object;
declare const RestrictionTarget: { fromElement(element: Element): Promise<RestrictionTarget> };

/** The kind of track that sharing a tab returns. */
interface MediaStreamVideoTrack extends MediaStreamTrack {
  restrictTo(target: RestrictionTarget | null): Promise<void>;
}

/** What a page and its workers hold in memory. Only isolated pages may ask. */
interface MemoryMeasurement {
  bytes: number;
  breakdown: { bytes: number; attribution: { url: string; scope: string }[] }[];
}
interface Performance {
  measureUserAgentSpecificMemory?(): Promise<MemoryMeasurement>;
}

declare class MediaStreamTrackProcessor {
  constructor(options: { track: MediaStreamTrack; maxBufferSize?: number });
  readonly readable: ReadableStream<VideoFrame>;
}
