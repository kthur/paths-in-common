const esc = (s) =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );

const isValidPoint = (pt) =>
  !!pt && Number.isFinite(pt.latitude) && Number.isFinite(pt.longitude);

const wrapLon = (lon, center) =>
  ((((lon - center + 180) % 360) + 360) % 360) - 180;

function normalizePlace(place) {
  return typeof place === "string" ? place.trim().normalize("NFC") : "";
}

function computeTimeGapLabel(entry) {
  if (typeof entry.gapLabel === "string" && entry.gapLabel.trim()) {
    return entry.gapLabel.trim();
  }
  const photo = entry.photo || {};
  const myTime = photo.time;
  const otherTime = entry.otherTime;
  const myDay = typeof photo.day === "string" ? photo.day : "";
  const otherDay = typeof entry.otherDay === "string" ? entry.otherDay : "";

  if (
    typeof myTime === "number" &&
    Number.isFinite(myTime) &&
    typeof otherTime === "number" &&
    Number.isFinite(otherTime)
  ) {
    const diffMs = Math.abs(myTime - otherTime);
    const minutes = Math.round(diffMs / 60000);
    const days = Math.floor(diffMs / 86400000);
    const years = Math.floor(days / 365);
    const sameDay = !!(myDay && otherDay && myDay === otherDay);
    if (diffMs <= 60000) return "거의 같은 시각";
    if (diffMs <= 3600000)
      return "같은 시간대 · " + Math.max(1, minutes) + "분 차이";
    if (sameDay)
      return "같은 날 · " + Math.max(1, Math.round(diffMs / 3600000)) + "시간 차이";
    if (days < 30) return Math.max(1, days) + "일 차이";
    if (days < 365) return Math.max(1, Math.floor(days / 30)) + "개월 차이";
    return years + "년 차이";
  }

  if (otherDay) {
    if (myDay && myDay === otherDay) return "같은 날";
    if (myDay) {
      const t1 = Date.parse(myDay + "T12:00:00Z");
      const t2 = Date.parse(otherDay + "T12:00:00Z");
      if (Number.isFinite(t1) && Number.isFinite(t2)) {
        const days = Math.round(Math.abs(t1 - t2) / 86400000);
        const years = Math.floor(days / 365);
        if (days === 0) return "같은 날";
        if (days < 30) return days + "일 차이";
        if (days < 365) return Math.max(1, Math.floor(days / 30)) + "개월 차이";
        return years + "년 차이";
      }
    }
    return otherDay;
  }

  return "";
}

function buildMiniRouteSvg(entries) {
  const located = entries
    .map((e) => e.photo)
    .filter((p) => p && isValidPoint(p.point));
  if (!located.length) return "";

  const W = 240;
  const H = 112;
  const pad = 16;
  const drawW = W - pad * 2;
  const drawH = H - pad * 2;
  const centerLon = located[0].point.longitude;
  const xs = located.map((p) => wrapLon(p.point.longitude, centerLon));
  const ys = located.map((p) => p.point.latitude);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const midX = (maxX + minX) / 2;
  const midY = (maxY + minY) / 2;
  const lonScale = Math.max(0.01, Math.cos((midY * Math.PI) / 180));
  const spanX = Math.max(0.005, (maxX - minX) * lonScale);
  const spanY = Math.max(0.005, maxY - minY);
  const scale = Math.min(drawW / spanX, drawH / spanY);

  const pts = located.map((p, i) => ({
    day: p.day || "",
    x: Number((W / 2 + (xs[i] - midX) * lonScale * scale).toFixed(2)),
    y: Number((H / 2 - (ys[i] - midY) * scale).toFixed(2)),
  }));

  const segments = [];
  let seg = [];
  for (let i = 0; i < pts.length; i++) {
    const prev = pts[i - 1];
    if (prev && pts[i].day && prev.day && pts[i].day === prev.day) {
      seg.push(pts[i]);
    } else {
      if (seg.length >= 2) segments.push(seg);
      seg = [pts[i]];
    }
  }
  if (seg.length >= 2) segments.push(seg);

  const lines = segments
    .map(
      (s) =>
        '<polyline fill="none" stroke="#a75232" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" points="' +
        s.map((p) => p.x + "," + p.y).join(" ") +
        '"/>',
    )
    .join("");
  const dots = pts
    .map(
      (p) =>
        '<circle cx="' +
        p.x +
        '" cy="' +
        p.y +
        '" r="4" fill="#225b48" stroke="#fffdf7" stroke-width="1.5"/>',
    )
    .join("");

  return (
    '<svg class="mini-map" viewBox="0 0 ' +
    W +
    " " +
    H +
    '" width="' +
    W +
    '" height="' +
    H +
    '" role="img" aria-label="미니 이동 경로">' +
    '<rect width="' +
    W +
    '" height="' +
    H +
    '" rx="10" fill="#eef2e7" stroke="#d2d9ca"/>' +
    lines +
    dots +
    "</svg>"
  );
}

function renderPhotoVisual(imageData, uri, altText, fallbackTitle) {
  if (typeof imageData === "string" && imageData.length > 0) {
    const src = /^(data:|https?:|file:)/i.test(imageData)
      ? imageData
      : "data:image/jpeg;base64," + imageData;
    return (
      '<img src="' +
      esc(src) +
      '" alt="' +
      esc(altText) +
      '"/>'
    );
  }
  if (typeof uri === "string" && uri.trim().length > 0) {
    return (
      '<img src="' +
      esc(uri) +
      '" alt="' +
      esc(altText) +
      '"/>'
    );
  }
  return (
    '<div class="photo-placeholder">' +
    esc(fallbackTitle || "사진 미리보기") +
    "</div>"
  );
}

function groupEntries(entries) {
  const groups = [];
  const byPlace = new Map();
  let lastDayGroup = null;

  for (const entry of entries) {
    const photo = entry.photo || {};
    const normPlace = normalizePlace(photo.place);
    if (normPlace) {
      let group = byPlace.get(normPlace);
      if (!group) {
        group = {
          key: "place:" + normPlace,
          title: normPlace,
          isNamedPlace: true,
          entries: [],
        };
        byPlace.set(normPlace, group);
        groups.push(group);
      }
      group.entries.push(entry);
      lastDayGroup = null;
    } else {
      const day = typeof photo.day === "string" && photo.day ? photo.day : "날짜 미상";
      if (lastDayGroup && lastDayGroup.key === "day:" + day) {
        lastDayGroup.entries.push(entry);
      } else {
        lastDayGroup = {
          key: "day:" + day,
          title: day,
          isNamedPlace: false,
          entries: [entry],
        };
        groups.push(lastDayGroup);
      }
    }
  }
  return groups;
}

export function albumHtml(entries, message = "", options = {}) {
  if (!Array.isArray(entries) || !entries.length) {
    throw Error("앨범에 넣을 사진을 선택해 주세요.");
  }
  const maxEntries =
    typeof options?.maxEntries === "number" && options.maxEntries > 0
      ? Math.floor(options.maxEntries)
      : 12;
  const list = entries.slice(0, maxEntries);
  const title =
    typeof options?.title === "string" && options.title.trim()
      ? options.title.trim()
      : "우리의 발자국";

  const days = list
    .map((e) => e.photo?.day)
    .filter((d) => typeof d === "string" && d.length > 0)
    .sort();
  const dateRange =
    days.length === 0
      ? "날짜 정보 없음"
      : days[0] === days[days.length - 1]
        ? days[0]
        : days[0] + " ~ " + days[days.length - 1];

  const distinctPlaces = new Set(
    list.map((e) => normalizePlace(e.photo?.place)).filter(Boolean),
  ).size;

  const miniMap = buildMiniRouteSvg(list);
  const cleanMsg = String(message ?? "").trim();
  const groups = groupEntries(list);

  const groupsHtml = groups
    .map((group) => {
      const groupDays = group.entries
        .map((e) => e.photo?.day)
        .filter((d) => typeof d === "string" && d.length > 0)
        .sort();
      const groupSpan =
        groupDays.length === 0
          ? ""
          : groupDays[0] === groupDays[groupDays.length - 1]
            ? groupDays[0]
            : groupDays[0] + " ~ " + groupDays[groupDays.length - 1];

      const cardsHtml = group.entries
        .map((entry) => {
          const photo = entry.photo || {};
          const gapBadge = computeTimeGapLabel(entry);
          const hasOther =
            typeof entry.otherImage === "string" && entry.otherImage.length > 0;
          const myVisual = renderPhotoVisual(
            entry.myImage,
            photo.uri,
            photo.place || photo.title || photo.day || "내 사진",
            photo.place || photo.title || photo.day || "내 사진",
          );
          const cardTitle = photo.title || photo.place || photo.day || "";

          if (hasOther) {
            const otherVisual = renderPhotoVisual(
              entry.otherImage,
              "",
              (entry.otherDay || "") + " 친구 사진",
              entry.otherDay || "친구 사진",
            );
            return (
              '<article class="entry-card pair">' +
              '<div class="card-meta">' +
              (cardTitle ? '<span class="card-title">' + esc(cardTitle) + "</span>" : "") +
              (gapBadge ? '<span class="gap-badge">' + esc(gapBadge) + "</span>" : "") +
              "</div>" +
              '<div class="pair-grid">' +
              "<figure>" +
              myVisual +
              "<figcaption><span class=\"who\">나</span> " +
              esc(photo.day || "") +
              "</figcaption></figure>" +
              "<figure>" +
              otherVisual +
              "<figcaption><span class=\"who friend\">친구</span> " +
              esc(entry.otherDay || "") +
              "</figcaption></figure>" +
              "</div></article>"
            );
          }

          return (
            '<article class="entry-card single">' +
            '<div class="card-meta">' +
            (cardTitle ? '<span class="card-title">' + esc(cardTitle) + "</span>" : "") +
            (gapBadge ? '<span class="gap-badge">' + esc(gapBadge) + "</span>" : "") +
            "</div>" +
            "<figure>" +
            myVisual +
            "<figcaption>" +
            esc(photo.day || "") +
            (photo.place && !group.isNamedPlace ? " · " + esc(photo.place) : "") +
            (entry.otherDay ? " · 친구 " + esc(entry.otherDay) : "") +
            "</figcaption></figure></article>"
          );
        })
        .join("");

      return (
        '<section class="place-group">' +
        '<header class="group-header">' +
        "<div><h2>" +
        esc(group.title) +
        "</h2>" +
        (groupSpan && group.isNamedPlace
          ? '<span class="group-span">' + esc(groupSpan) + "</span>"
          : "") +
        "</div>" +
        '<span class="group-count">' +
        group.entries.length +
        "장</span>" +
        "</header>" +
        cardsHtml +
        "</section>"
      );
    })
    .join("");

  return (
    '<!DOCTYPE html><html lang="ko"><head><meta charset="utf-8"><title>' +
    esc(title) +
    "</title><style>" +
    "@page{margin:16mm}" +
    "*{box-sizing:border-box}" +
    "body{font-family:-apple-system,BlinkMacSystemFont,'Apple SD Gothic Neo','Malgun Gothic',sans-serif;background:#f7f5ee;color:#22372e;margin:0;padding:24px;line-height:1.5}" +
    ".album{max-width:780px;margin:0 auto}" +
    ".cover{background:#fffdf7;border:1px solid #d7ddd1;border-radius:18px;padding:22px;display:flex;justify-content:space-between;align-items:center;gap:18px;flex-wrap:wrap;margin-bottom:16px}" +
    ".eyebrow{font-size:11px;font-weight:800;letter-spacing:2px;color:#225b48;margin-bottom:4px}" +
    "h1{font-size:28px;margin:0 0 8px;letter-spacing:-0.8px}" +
    ".cover-stats{display:flex;gap:8px;flex-wrap:wrap;font-size:13px;color:#58695d;font-weight:600}" +
    ".stat-pill{background:#eef2e7;color:#22372e;padding:4px 10px;border-radius:999px}" +
    ".mini-map{flex-shrink:0;display:block}" +
    ".message-card{background:#fffdf7;border:1px solid #d7ddd1;border-left:5px solid #225b48;border-radius:14px;padding:16px 18px;margin-bottom:18px}" +
    ".message-card p{margin:0;white-space:pre-wrap;font-size:15px;color:#22372e}" +
    ".place-group{background:#fffdf7;border:1px solid #d7ddd1;border-radius:16px;padding:18px;margin-bottom:16px;break-inside:avoid}" +
    ".group-header{display:flex;justify-content:space-between;align-items:baseline;border-bottom:1px solid #e4e8dd;padding-bottom:8px;margin-bottom:12px;gap:8px}" +
    ".group-header h2{margin:0;font-size:18px;color:#22372e}" +
    ".group-span{font-size:12px;color:#58695d;margin-left:8px}" +
    ".group-count{font-size:12px;font-weight:700;color:#225b48;background:#e2ebdb;padding:3px 9px;border-radius:999px}" +
    ".entry-card{margin-bottom:14px;break-inside:avoid}" +
    ".entry-card:last-child{margin-bottom:0}" +
    ".card-meta{display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px;flex-wrap:wrap}" +
    ".card-title{font-size:13px;font-weight:600;color:#58695d}" +
    ".gap-badge{font-size:12px;font-weight:700;color:#a75232;background:#f8ebe4;border:1px solid #ecd0c2;padding:3px 9px;border-radius:999px}" +
    ".pair-grid{display:flex;gap:12px;flex-wrap:wrap}" +
    ".pair-grid figure{flex:1 1 240px;margin:0}" +
    ".entry-card.single figure{margin:0}" +
    "img{width:100%;max-height:320px;object-fit:contain;border-radius:10px;background:#eef1e8;display:block}" +
    ".photo-placeholder{height:180px;border-radius:10px;background:#e6ebe2;color:#58695d;display:flex;align-items:center;justify-content:center;padding:12px;text-align:center;font-size:13px;font-weight:600}" +
    "figcaption{margin-top:6px;font-size:13px;color:#58695d}" +
    ".who{display:inline-block;font-size:11px;font-weight:700;background:#225b48;color:#fff;padding:1px 6px;border-radius:6px;margin-right:4px}" +
    ".who.friend{background:#a75232}" +
    "</style></head><body><main class=\"album\">" +
    '<header class="cover">' +
    "<div>" +
    '<div class="eyebrow">PATHS IN COMMON · MEMORY ALBUM</div>' +
    "<h1>" +
    esc(title) +
    "</h1>" +
    '<div class="cover-stats">' +
    '<span class="stat-pill">' +
    esc(dateRange) +
    "</span>" +
    '<span class="stat-pill">사진 ' +
    list.length +
    "장</span>" +
    '<span class="stat-pill">장소 ' +
    distinctPlaces +
    "곳</span>" +
    "</div></div>" +
    miniMap +
    "</header>" +
    (cleanMsg
      ? '<section class="message-card"><p>' + esc(cleanMsg) + "</p></section>"
      : "") +
    groupsHtml +
    "</main></body></html>"
  );
}
