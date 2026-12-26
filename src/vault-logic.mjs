const isValidPoint = (pt) =>
  !!pt && Number.isFinite(pt.latitude) && Number.isFinite(pt.longitude);

const extractYear = (photo) => {
  if (!photo || typeof photo.day !== "string") return "";
  const y = photo.day.slice(0, 4);
  return /^\d{4}$/.test(y) ? y : "";
};

const normalizePlace = (place) =>
  typeof place === "string" ? place.trim().normalize("NFC") : "";

export function filterVaultByYear(photos, year) {
  if (!Array.isArray(photos) || typeof year !== "string" || !year.trim()) {
    return [];
  }
  const target = year.trim();
  return photos
    .filter((p) => p && typeof p.day === "string" && p.day.slice(0, 4) === target)
    .slice()
    .sort((a, b) => (a.time ?? 0) - (b.time ?? 0));
}

export function sampleYearAlbum(photos, limit = 12) {
  if (!Array.isArray(photos) || !photos.length || limit <= 0) return [];
  const cap = Math.floor(limit);
  if (cap <= 0) return [];
  const sorted = photos
    .filter(Boolean)
    .slice()
    .sort((a, b) => (a.time ?? 0) - (b.time ?? 0));
  if (sorted.length <= cap) return sorted;
  if (cap === 1) return [sorted[0]];
  return Array.from(
    { length: cap },
    (_, i) => sorted[Math.round((i * (sorted.length - 1)) / (cap - 1))],
  );
}

export function computeVaultYearStats(photos) {
  if (!Array.isArray(photos) || !photos.length) return [];
  const byYear = new Map();
  for (const p of photos) {
    const year = extractYear(p);
    if (!year) continue;
    let entry = byYear.get(year);
    if (!entry) {
      entry = { year, count: 0, located: 0, placeSet: new Set() };
      byYear.set(year, entry);
    }
    entry.count += 1;
    if (isValidPoint(p.point)) entry.located += 1;
    const place = normalizePlace(p.place);
    if (place) entry.placeSet.add(place);
  }
  return Array.from(byYear.values())
    .sort((a, b) => b.year.localeCompare(a.year))
    .map((e) => ({
      year: e.year,
      count: e.count,
      located: e.located,
      places: e.placeSet.size,
    }));
}
