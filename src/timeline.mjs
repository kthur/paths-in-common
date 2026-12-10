function coordinate(value) {
  if (typeof value === "string") {
    const parts = value.replace(/^geo:/, "").replace(/°/g, "").split(",");
    if (parts.length !== 2 || parts.some((p) => !p.trim())) return;
    return { latitude: Number(parts[0]), longitude: Number(parts[1]) };
  }
  if (
    value &&
    Number.isFinite(value.latitudeE7) &&
    Number.isFinite(value.longitudeE7)
  )
    return {
      latitude: value.latitudeE7 / 1e7,
      longitude: value.longitudeE7 / 1e7,
    };
}
export function parseVisits(data) {
  const segments = Array.isArray(data)
    ? data
    : (data?.semanticSegments ?? data?.timelineObjects);
  if (!Array.isArray(segments))
    throw Error("지원하는 방문 기록 형식이 아닙니다.");
  const visits = [];
  for (const s of segments) {
    if (!s) continue;
    const old = s.placeVisit,
      candidate = s.visit?.topCandidate;
    const point = coordinate(
      candidate?.placeLocation?.latLng ??
        candidate?.placeLocation ??
        old?.location,
    );
    const start = Date.parse(s.startTime ?? old?.duration?.startTimestamp);
    const end = Date.parse(s.endTime ?? old?.duration?.endTimestamp);
    if (
      point &&
      Math.abs(point.latitude) <= 90 &&
      Math.abs(point.longitude) <= 180 &&
      Number.isFinite(start) &&
      end >= start
    )
      visits.push({ start, end, point });
  }
  return visits.sort((a, b) => a.start - b.start);
}
