import {
  clearStreamingCache,
  getStreamingStatus,
  resolveStreamingSources,
} from './streamingService';

/**
 * Inspects server-verified stream capability status.
 * Delegates to streamingService so metadata and streaming remain decoupled.
 */
export async function getNexstreamCapability(signal) {
  return getStreamingStatus(signal);
}

/**
 * Queries the server-side authorized stream endpoint for a given TMDB title.
 * Returns { authorized: false, sources: [], subtitles: [] } when unavailable.
 */
export async function getAuthorizedStream(
  mediaType,
  id,
  { season, episode, signal, forceRefresh = false } = {}
) {
  return resolveStreamingSources({
    mediaType,
    id,
    season,
    episode,
    signal,
    forceRefresh,
  });
}

export function clearNexstreamCache() {
  clearStreamingCache();
}
