import { distanceMeters } from "./compare.mjs";

export function nearestTime(photos, fraction) {
  const last = photos.length - 1;
  if (last <= 0 || fraction <= 0) return 0;
  if (fraction >= 1) return last;
  const span = photos[last].time - photos[0].time;
  if (!span) return Math.round(last * fraction);
  const target = photos[0].time + fraction * span;
  let lo = 0,
    hi = last;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (photos[mid].time < target) lo = mid + 1;
    else hi = mid;
  }
  return lo > 0 && target - photos[lo - 1].time < photos[lo].time - target
    ? lo - 1
    : lo;
}

export function summary(photos) {
  let located = 0,
    meters = 0,
    peak = 0,
    previous;
  const days = new Set(),
    years = new Map();
  photos.forEach((p, i) => {
    days.add(p.day);
    const year = p.day.slice(0, 4);
    if (!years.has(year)) years.set(year, { year, count: 0, first: i });
    peak = Math.max(peak, ++years.get(year).count);
    if (!p.point) return;
    located++;
    if (previous?.day === p.day)
      meters += distanceMeters(previous.point, p.point);
    previous = p;
  });
  return { days: days.size, located, meters, peak, years: [...years.values()] };
}
