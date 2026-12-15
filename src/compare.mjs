const radians = Math.PI / 180;
export function distanceMeters(a, b) {
  const dLat = (a.latitude - b.latitude) * radians;
  const dLon = (a.longitude - b.longitude) * radians;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a.latitude * radians) *
      Math.cos(b.latitude * radians) *
      Math.sin(dLon / 2) ** 2;
  return 12742000 * Math.asin(Math.sqrt(Math.min(1, h)));
}

// Keep one representative per personal photo and filter, even in dense albums.
export function compare(mine, theirs, filter = "all") {
  const buckets = new Map();
  // Earth-centred cells also cover the antimeridian and the poles.
  function cell(p) {
    const r = 6371000 / 201,
      lat = p.latitude * radians,
      lon = p.longitude * radians;
    return [
      Math.floor(r * Math.cos(lat) * Math.cos(lon)),
      Math.floor(r * Math.cos(lat) * Math.sin(lon)),
      Math.floor(r * Math.sin(lat)),
    ];
  }
  for (const p of theirs) {
    const key = cell(p).join(",") + (filter === "day" ? ":" + p.day : "");
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(p);
  }
  for (const list of buckets.values()) list.sort((a, b) => a.time - b.time);
  function* candidates(a, limit) {
    const [x, y, z] = cell(a);
    for (let i = x - 1; i <= x + 1; i++)
      for (let j = y - 1; j <= y + 1; j++)
        for (let k = z - 1; k <= z + 1; k++) {
          const list = buckets.get(
            [i, j, k].join(",") + (filter === "day" ? ":" + a.day : ""),
          );
          if (!list) continue;
          let lo = 0,
            hi = list.length;
          while (lo < hi) {
            const mid = (lo + hi) >>> 1;
            if (list[mid].time < a.time) lo = mid + 1;
            else hi = mid;
          }
          let left = lo - 1,
            right = lo;
          while (left >= 0 || right < list.length) {
            const prev = left >= 0 ? a.time - list[left].time : Infinity;
            const next =
              right < list.length ? list[right].time - a.time : Infinity;
            if (Math.min(prev, next) >= limit()) break;
            yield prev <= next ? list[left--] : list[right++];
          }
        }
  }
  return mine.flatMap((a) => {
    let closest,
      bestTime = Infinity;
    for (const b of candidates(a, () =>
      filter === "hour" ? Math.min(bestTime, 3600001) : bestTime,
    )) {
      const gap = Math.abs(a.time - b.time);
      if (
        (filter === "day" && a.day !== b.day) ||
        (filter === "hour" && gap > 3600000)
      )
        continue;
      if (gap >= bestTime || distanceMeters(a, b) > 200) continue;
      closest = b;
      bestTime = gap;
    }
    return closest
      ? [
          {
            mine: a.id,
            other: closest.id,
            otherDay: closest.day,
            otherTime: closest.time,
            samePlace:
              !!a.place &&
              a.place.trim().normalize("NFC") ===
                closest.place?.trim().normalize("NFC"),
          },
        ]
      : [];
  });
}
