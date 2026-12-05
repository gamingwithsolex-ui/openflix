/**
 * Checks whether an episode object represents an available/released episode
 * so CINOVA never auto-advances into unaired or missing episodes.
 */
export function isEpisodeAvailable(episode, nowMs = Date.now()) {
  if (!episode || !Number.isInteger(Number(episode.episode_number)) || Number(episode.episode_number) <= 0) {
    return false;
  }
  if (!episode.air_date) return true;
  const airMs = Date.parse(episode.air_date);
  if (Number.isNaN(airMs)) return true;
  // Allow up to 24h timezone grace around release date
  return airMs <= nowMs + 24 * 60 * 60 * 1000;
}

/**
 * Resolves the next playable TV episode across both current and subsequent seasons.
 * Skips Season 0 Specials when auto-advancing from regular seasons and never
 * advances into unavailable or unaired episodes.
 */
export async function resolveNextEpisodeTarget({
  tvId,
  currentSeason,
  currentEpisode,
  episodes = [],
  seasons = [],
  fetchSeason,
  nowMs = Date.now(),
}) {
  const sortedCurrent = [...(Array.isArray(episodes) ? episodes : [])].sort(
    (a, b) => Number(a.episode_number) - Number(b.episode_number)
  );

  const inCurrentSeason = sortedCurrent.find(
    (ep) => Number(ep.episode_number) > Number(currentEpisode) && isEpisodeAvailable(ep, nowMs)
  );

  if (inCurrentSeason) {
    return {
      nextEpisode: inCurrentSeason,
      nextSeason: Number(currentSeason),
      seasonEpisodes: sortedCurrent,
      isSeasonTransition: false,
      isSeriesFinale: false,
    };
  }

  // Final episode of current season: check subsequent regular seasons
  const candidateSeasons = [...(Array.isArray(seasons) ? seasons : [])]
    .filter(
      (s) =>
        s &&
        Number(s.season_number) > Number(currentSeason) &&
        Number(s.season_number) > 0 &&
        Number(s.episode_count ?? 1) > 0
    )
    .sort((a, b) => Number(a.season_number) - Number(b.season_number));

  if (typeof fetchSeason !== 'function' || candidateSeasons.length === 0) {
    return {
      nextEpisode: null,
      nextSeason: null,
      seasonEpisodes: [],
      isSeasonTransition: false,
      isSeriesFinale: true,
    };
  }

  for (const seasonMeta of candidateSeasons) {
    try {
      const seasonData = await fetchSeason(tvId, Number(seasonMeta.season_number));
      const nextEps = [...(Array.isArray(seasonData?.episodes) ? seasonData.episodes : [])].sort(
        (a, b) => Number(a.episode_number) - Number(b.episode_number)
      );
      const firstAvailable = nextEps.find((ep) => isEpisodeAvailable(ep, nowMs));
      if (firstAvailable) {
        return {
          nextEpisode: firstAvailable,
          nextSeason: Number(seasonMeta.season_number),
          seasonEpisodes: nextEps,
          isSeasonTransition: true,
          isSeriesFinale: false,
        };
      }
    } catch {
      // Unavailable season metadata; do not crash progression
    }
  }

  return {
    nextEpisode: null,
    nextSeason: null,
    seasonEpisodes: [],
    isSeasonTransition: false,
    isSeriesFinale: true,
  };
}
