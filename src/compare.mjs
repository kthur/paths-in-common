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
  return mine.flatMap((a) => {
    let closest,
      bestTime = Infinity;
    for (const b of theirs) {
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
