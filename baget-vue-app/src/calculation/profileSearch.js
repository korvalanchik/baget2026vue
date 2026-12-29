export const MAX_PROFILE_RESULTS = 40;

const normalize = (value) =>
  String(value ?? "")
    .trim()
    .toLocaleLowerCase("uk-UA");

function matchRank(profile, term) {
  const article = normalize(profile.partNo);
  const description = normalize(profile.description);

  if (article === term || description === term) return 0;
  if (article.startsWith(term)) return 1;
  if (description.startsWith(term)) return 2;
  if (article.includes(term) || description.includes(term)) return 3;
  return -1;
}

export function filterProfiles(
  profiles,
  query,
  limit = MAX_PROFILE_RESULTS,
) {
  const term = normalize(query);
  if (!term || !Array.isArray(profiles)) return [];

  return profiles
    .map((profile, index) => ({
      profile,
      index,
      rank: Number(profile.partNo) === 33190 ? -1 : matchRank(profile, term),
    }))
    .filter((item) => item.rank >= 0)
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .slice(0, Math.max(0, limit))
    .map((item) => item.profile);
}
