import { distanceMeters } from "./compare.mjs";

export const categories = [
  "책방",
  "카페",
  "공원",
  "야구장",
  "미술관",
  "바다",
  "시장",
  "공연장",
];
export function discoveries(mine, theirs, matches) {
  const otherTags = new Set(theirs.map((p) => p.category));
  const interests = categories.filter(
    (c) => otherTags.has(c) && mine.some((p) => p.category === c),
  );
  const own = new Map(mine.map((p) => [p.id, p]));
  // Search for an increasing subsequence in both albums. Each stop must be distinct.
  const ordered = matches
    .slice()
    .sort((a, b) => own.get(a.mine).time - own.get(b.mine).time);
  const paths = [];
  const earliest = new Map();
  for (const match of ordered) {
    const point = own.get(match.mine);
    const key = [point.latitude, point.longitude].join(",");
    if (earliest.get(key) <= match.otherTime) continue;
    earliest.set(key, match.otherTime);
    let best = [];
    for (const prior of paths) {
      const tail = prior.at(-1);
      if (
        tail.otherTime >= match.otherTime ||
        own.get(tail.mine).time >= point.time ||
        prior.length <= best.length
      )
        continue;
      if (prior.every((p) => distanceMeters(own.get(p.mine), point) > 400))
        best = prior;
    }
    const next = [...best, match];
    if (next.length === 3) return { interests, route: next.map((p) => p.mine) };
    paths.push(next);
    if (paths.length > 256) paths.shift();
  }
  return { interests, route: [] };
}
