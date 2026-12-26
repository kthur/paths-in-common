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

export function buildRouteSegments(photos, options = {}) {
  const maxGapMs =
    typeof options?.maxGapMs === "number" && Number.isFinite(options.maxGapMs)
      ? options.maxGapMs
      : 12 * 3600 * 1000;
  const segments = [];
  let current = null;
  let prev = null;
  for (let i = 0; i < photos.length; i++) {
    const p = photos[i];
    if (
      !p?.point ||
      !Number.isFinite(p.point.latitude) ||
      !Number.isFinite(p.point.longitude)
    )
      continue;
    if (
      !prev ||
      p.day !== prev.day ||
      Math.abs(p.time - prev.time) > maxGapMs
    ) {
      if (current && current.points.length >= 2) segments.push(current);
      current = { day: p.day, points: [] };
    }
    current.points.push({
      i,
      lat: p.point.latitude,
      lon: p.point.longitude,
      time: p.time,
    });
    prev = p;
  }
  if (current && current.points.length >= 2) segments.push(current);
  return segments;
}

export function dayStarts(photos) {
  const byDay = new Map();
  photos.forEach((p, i) => {
    let entry = byDay.get(p.day);
    if (!entry) {
      entry = { day: p.day, first: i, count: 0, located: 0 };
      byDay.set(p.day, entry);
    }
    entry.count++;
    if (p.point) entry.located++;
  });
  return [...byDay.values()];
}
