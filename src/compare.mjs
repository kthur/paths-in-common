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

const GENERIC_PLACE_TITLE_RE = /^(두 사람이 다녀간 근처|근처 장소( \d+)?)$/;

function extractPoint(photo) {
  if (!photo) return undefined;
  if (
    photo.point &&
    Number.isFinite(photo.point.latitude) &&
    Number.isFinite(photo.point.longitude)
  ) {
    return {
      latitude: photo.point.latitude,
      longitude: photo.point.longitude,
    };
  }
  if (
    Number.isFinite(photo.latitude) &&
    Number.isFinite(photo.longitude)
  ) {
    return {
      latitude: photo.latitude,
      longitude: photo.longitude,
    };
  }
  return undefined;
}

export function describeTimeGap(mineTime, otherTime, mineDay, otherDay) {
  const valid = Number.isFinite(mineTime) && Number.isFinite(otherTime);
  const diffMs = valid ? Math.abs(mineTime - otherTime) : 0;
  const minutes = Math.round(diffMs / 60000);
  const days = Math.floor(diffMs / 86400000);
  const years = Math.floor(days / 365);
  const sameMoment = valid && diffMs <= 3600000;
  const sameDay = !!(mineDay && otherDay && mineDay === otherDay);

  let label;
  if (!valid) {
    label = sameDay ? "같은 날" : "시간 정보 없음";
  } else if (diffMs <= 60000) {
    label = "거의 같은 시각";
  } else if (diffMs <= 3600000) {
    label = "같은 시간대 · " + Math.max(1, minutes) + "분 차이";
  } else if (sameDay) {
    label = "같은 날 · " + Math.max(1, Math.round(diffMs / 3600000)) + "시간 차이";
  } else if (days < 30) {
    label = Math.max(1, days) + "일 차이";
  } else if (days < 365) {
    label = Math.max(1, Math.floor(days / 30)) + "개월 차이";
  } else {
    label = years + "년 차이";
  }

  return { label, years, days, minutes, sameDay, sameMoment };
}

export function describePlaceComparison(group, minePhoto, match) {
  const rep = match ?? group?.representative;
  const mineTime = Number.isFinite(minePhoto?.time)
    ? minePhoto.time
    : group?.firstMineTime;
  const otherTime = rep?.otherTime;
  const gap = describeTimeGap(
    mineTime,
    otherTime,
    minePhoto?.day,
    rep?.otherDay,
  );
  const rawPhotoPlace =
    typeof minePhoto?.place === "string"
      ? minePhoto.place.trim().normalize("NFC")
      : "";
  const rawGroupTitle =
    typeof group?.title === "string"
      ? group.title.trim().normalize("NFC")
      : "";
  const title =
    rawPhotoPlace ||
    (rawGroupTitle && !GENERIC_PLACE_TITLE_RE.test(rawGroupTitle)
      ? rawGroupTitle
      : "");

  if (gap.sameMoment) {
    return title
      ? "그날 비슷한 시간대, 두 사람 모두 " + title + " 근처에 있었어요."
      : "그날 비슷한 시간대, 두 사람이 가까운 곳에 있었어요.";
  }
  if (gap.years >= 1) {
    return title
      ? gap.years + "년 차이로 같은 " + title + " 근처를 걸었어요."
      : gap.years + "년 차이로 같은 동네를 걸었어요.";
  }
  return title
    ? gap.label + "로 " + title + " 근처에 다녀갔어요."
    : gap.label + "로 같은 동네를 걸었어요.";
}

export function groupMatchesByPlace(matches, minePhotos, radiusMeters = 200) {
  if (!Array.isArray(matches) || !matches.length) return [];
  const photos = Array.isArray(minePhotos) ? minePhotos : [];
  const byId = new Map();
  for (const photo of photos) {
    if (photo && photo.id !== undefined && photo.id !== null) {
      byId.set(String(photo.id), photo);
    }
  }
  const resolveMinePhoto = (mineId) => {
    const key = String(mineId);
    const hit = byId.get(key);
    if (hit) return hit;
    if (/^\d+$/.test(key)) {
      const idx = Number(key);
      if (idx >= 0 && idx < photos.length) return photos[idx];
    }
    return undefined;
  };

  const namedClusters = new Map();
  const unnamedClusters = [];

  for (let idx = 0; idx < matches.length; idx += 1) {
    const match = matches[idx];
    const minePhoto = resolveMinePhoto(match.mine);
    const mineTime = Number.isFinite(minePhoto?.time)
      ? minePhoto.time
      : Number.isFinite(match.otherTime)
        ? match.otherTime
        : 0;
    const point = extractPoint(minePhoto);
    const normalizedPlace =
      typeof minePhoto?.place === "string"
        ? minePhoto.place.trim().normalize("NFC")
        : "";
    const entry = { match, minePhoto, mineTime, point, order: idx };

    if (normalizedPlace) {
      let cluster = namedClusters.get(normalizedPlace);
      if (!cluster) {
        cluster = {
          named: true,
          placeName: normalizedPlace,
          center: point,
          entries: [],
        };
        namedClusters.set(normalizedPlace, cluster);
      } else if (!cluster.center && point) {
        cluster.center = point;
      }
      cluster.entries.push(entry);
    } else {
      let target = null;
      for (const cluster of unnamedClusters) {
        if (point && cluster.center) {
          if (distanceMeters(point, cluster.center) <= radiusMeters) {
            target = cluster;
            break;
          }
        } else if (!point && !cluster.center) {
          target = cluster;
          break;
        }
      }
      if (!target) {
        target = {
          named: false,
          placeName: "",
          center: point,
          entries: [],
        };
        unnamedClusters.push(target);
      }
      target.entries.push(entry);
    }
  }

  const allClusters = [...namedClusters.values(), ...unnamedClusters];
  const prepared = allClusters.map((cluster) => {
    cluster.entries.sort((a, b) =>
      a.mineTime !== b.mineTime ? a.mineTime - b.mineTime : a.order - b.order,
    );
    const clusterMatches = cluster.entries.map((e) => e.match);
    const first = cluster.entries[0];
    const last = cluster.entries[cluster.entries.length - 1];
    const center =
      cluster.center ?? cluster.entries.find((e) => e.point)?.point;
    return {
      named: cluster.named,
      placeName: cluster.placeName,
      center,
      samePlace: clusterMatches.some((m) => Boolean(m.samePlace)),
      count: clusterMatches.length,
      matches: clusterMatches,
      firstMineTime: first.mineTime,
      lastMineTime: last.mineTime,
      representative: first.match,
      repPhoto: first.minePhoto,
    };
  });

  prepared.sort((a, b) => a.firstMineTime - b.firstMineTime);

  const unnamedTotal = prepared.filter((c) => !c.named).length;
  let unnamedSeq = 0;

  return prepared.map((c) => {
    let id;
    let title;
    if (c.named) {
      id = "place:" + c.placeName;
      title = c.placeName;
    } else {
      unnamedSeq += 1;
      id = "area:" + unnamedSeq;
      title =
        unnamedTotal > 1 ? "근처 장소 " + unnamedSeq : "두 사람이 다녀간 근처";
    }
    const group = {
      id,
      title,
      samePlace: c.samePlace,
      ...(c.center ? { center: c.center } : {}),
      count: c.count,
      matches: c.matches,
      firstMineTime: c.firstMineTime,
      lastMineTime: c.lastMineTime,
      representative: c.representative,
      narrative: "",
    };
    group.narrative = describePlaceComparison(
      group,
      c.repPhoto,
      c.representative,
    );
    return group;
  });
}
