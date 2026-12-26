import { distanceMeters } from "./compare.mjs";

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

function truncateLabel(text, maxLen = 16) {
  const clean = String(text ?? "").trim();
  if (!clean) return "";
  return clean.length > maxLen ? clean.slice(0, maxLen - 1) + "…" : clean;
}

function formatDistanceKm(meters) {
  if (!Number.isFinite(meters) || meters <= 0) return "0.0 km";
  const km = meters / 1000;
  return (km >= 10 ? km.toFixed(1) : km.toFixed(2)) + " km";
}

function computeScaleBar(midLat, scale) {
  const clampedLat = Math.max(-88, Math.min(88, midLat));
  const probeDeg = Math.min(1, 40 / Math.max(1e-6, scale));
  const stepLat =
    clampedLat + probeDeg <= 89 ? clampedLat + probeDeg : clampedLat - probeDeg;
  const probeMeters = distanceMeters(
    { latitude: clampedLat, longitude: 0 },
    { latitude: stepLat, longitude: 0 },
  );
  const pxSpan = Math.abs(stepLat - clampedLat) * scale;
  const metersPerPx =
    pxSpan > 0 && Number.isFinite(probeMeters) ? probeMeters / pxSpan : 1000;

  const steps = [
    10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000, 50000, 100000,
    200000, 500000, 1000000, 2000000, 5000000,
  ];
  const targetPx = 96;
  let bestStep = steps[0];
  let bestDiff = Infinity;
  for (const s of steps) {
    const px = s / Math.max(1e-6, metersPerPx);
    const penalty = px < 32 || px > 170 ? Math.abs(px - targetPx) + 500 : Math.abs(px - targetPx);
    if (penalty < bestDiff) {
      bestDiff = penalty;
      bestStep = s;
    }
  }
  const widthPx = Math.max(24, Math.min(180, bestStep / Math.max(1e-6, metersPerPx)));
  const label = bestStep >= 1000 ? bestStep / 1000 + " km" : bestStep + " m";
  return { widthPx, label };
}

export function posterHtml(photos, message = "") {
  const items = Array.isArray(photos)
    ? photos.filter((p) => p && isValidPoint(p.point))
    : [];
  if (!items.length)
    throw Error("지도 포스터에 담을 위치가 있는 사진을 선택해 주세요.");

  const W = 600;
  const H = 460;
  const padX = 56;
  const padTop = 44;
  const padBottom = 64;
  const drawW = W - padX * 2;
  const drawH = H - padTop - padBottom;
  const centerX = W / 2;
  const centerY = padTop + drawH / 2;

  const centerLon = items[0].point.longitude;
  const xs = items.map((p) => wrapLon(p.point.longitude, centerLon));
  const ys = items.map((p) => p.point.latitude);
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

  const coords = items.map((p, i) => ({
    photo: p,
    index: i,
    x: Number((centerX + (xs[i] - midX) * lonScale * scale).toFixed(2)),
    y: Number((centerY - (ys[i] - midY) * scale).toFixed(2)),
  }));

  // Same-day movement polyline segments + total distance
  const segments = [];
  let currentSeg = [];
  let totalRouteMeters = 0;
  for (let i = 0; i < coords.length; i++) {
    const c = coords[i];
    const prev = coords[i - 1];
    if (
      prev &&
      c.photo.day &&
      prev.photo.day &&
      c.photo.day === prev.photo.day
    ) {
      currentSeg.push(c);
      const d = distanceMeters(prev.photo.point, c.photo.point);
      if (Number.isFinite(d)) totalRouteMeters += d;
    } else {
      if (currentSeg.length >= 2) segments.push(currentSeg);
      currentSeg = [c];
    }
  }
  if (currentSeg.length >= 2) segments.push(currentSeg);

  const polylines = segments
    .map((seg) => {
      const pts = seg.map((c) => c.x + "," + c.y).join(" ");
      return (
        '<polyline fill="none" stroke="#a75232" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray="6 4" opacity="0.88" points="' +
        pts +
        '"/>'
      );
    })
    .join("");

  // Staggered vertical offsets + edge-aware anchoring for place labels
  const placedLabels = [];
  const marks = coords
    .map((c, idx) => {
      const rawName = c.photo.place || c.photo.title || "";
      const shortName = truncateLabel(rawName, 16);
      let anchor = "middle";
      let dx = 0;
      if (c.x > W - 125) {
        anchor = "end";
        dx = -13;
      } else if (c.x < 125) {
        anchor = "start";
        dx = 13;
      }

      const baseOffsets = idx % 2 === 0 ? [-15, 21, -29, 35] : [21, -15, 35, -29];
      let chosenDy = baseOffsets[0];
      if (shortName) {
        const estW = Math.min(120, shortName.length * 8 + 10);
        for (const dy of baseOffsets) {
          const ly = c.y + dy;
          if (ly < 16 || ly > H - 40) continue;
          const lx =
            anchor === "middle"
              ? c.x - estW / 2
              : anchor === "start"
                ? c.x + dx
                : c.x + dx - estW;
          const overlaps = placedLabels.some(
            (b) =>
              lx < b.x + b.w &&
              lx + estW > b.x &&
              ly - 12 < b.y + 4 &&
              ly + 4 > b.y - 12,
          );
          if (!overlaps) {
            chosenDy = dy;
            placedLabels.push({ x: lx, y: ly, w: estW });
            break;
          }
        }
      }

      const labelSvg = shortName
        ? '<text x="' +
          dx +
          '" y="' +
          chosenDy +
          '" text-anchor="' +
          anchor +
          '" font-size="11" font-weight="600" fill="#22372e" stroke="#f7f5ee" stroke-width="3" paint-order="stroke">' +
          esc(shortName) +
          "</text>"
        : "";

      return (
        '<g transform="translate(' +
        c.x +
        " " +
        c.y +
        ')">' +
        '<circle r="10.5" fill="#235d49" stroke="#f7f5ee" stroke-width="2"/>' +
        '<text text-anchor="middle" y="4" fill="#ffffff" font-size="11" font-weight="700">' +
        (idx + 1) +
        "</text>" +
        labelSvg +
        "</g>"
      );
    })
    .join("");

  // Dynamic metric scale bar
  const scaleInfo = computeScaleBar(midY, scale);
  const barX = 24;
  const barY = H - 22;
  const barW = Number(scaleInfo.widthPx.toFixed(1));
  const scaleBarSvg =
    '<g transform="translate(' +
    barX +
    " " +
    barY +
    ')">' +
    '<rect x="-8" y="-20" width="' +
    (barW + 16) +
    '" height="28" rx="6" fill="rgba(247,245,238,0.9)" stroke="#d2d9ca"/>' +
    '<path d="M0 -4 V2 H' +
    barW +
    ' V-4" fill="none" stroke="#22372e" stroke-width="2"/>' +
    '<text x="' +
    barW / 2 +
    '" y="-7" text-anchor="middle" font-size="10.5" font-weight="700" fill="#22372e">' +
    esc(scaleInfo.label) +
    "</text></g>";

  const days = items
    .map((p) => p.day)
    .filter((d) => typeof d === "string" && d.length > 0)
    .sort();
  const dateRange =
    days.length === 0
      ? "날짜 정보 없음"
      : days[0] === days[days.length - 1]
        ? days[0]
        : days[0] + " ~ " + days[days.length - 1];

  const statsSummary =
    dateRange +
    " · 위치 사진 " +
    items.length +
    "장 · 같은 날 이동 " +
    formatDistanceKm(totalRouteMeters);

  const legend = items
    .map((p, idx) => {
      const placeLabel = p.place || p.title || "기록된 위치";
      const cat = p.category ? " · " + esc(p.category) : "";
      return (
        "<li><span class=\"idx\">" +
        (idx + 1) +
        "</span> " +
        esc(p.day || "") +
        " · <strong>" +
        esc(placeLabel) +
        "</strong>" +
        cat +
        "</li>"
      );
    })
    .join("");

  const cleanMessage = String(message ?? "").trim();

  return (
    '<!DOCTYPE html><html lang="ko"><head><meta charset="utf-8"><title>발자국 지도 포스터</title>' +
    "<style>" +
    "@page{margin:18mm}" +
    "body{font-family:-apple-system,BlinkMacSystemFont,'Apple SD Gothic Neo','Malgun Gothic',sans-serif;background:#f7f5ee;color:#22372e;padding:28px;margin:0;line-height:1.5}" +
    ".poster{max-width:760px;margin:0 auto;background:#fffdf7;border:1px solid #d7ddd1;border-radius:18px;padding:26px}" +
    ".eyebrow{font-size:11px;font-weight:800;letter-spacing:2px;color:#225b48;margin-bottom:4px}" +
    "h1{font-size:30px;margin:0 0 6px;letter-spacing:-0.8px}" +
    ".stats{font-size:13px;color:#58695d;font-weight:600;margin:0 0 14px}" +
    ".msg{background:#f1f4eb;border-left:4px solid #225b48;padding:12px 14px;border-radius:8px;white-space:pre-wrap;margin:0 0 16px;font-size:14px}" +
    "svg{width:100%;height:auto;display:block;border-radius:12px;border:1px solid #d2d9ca;background:#f7f5ee}" +
    "h2{font-size:15px;margin:18px 0 8px;color:#225b48}" +
    "ol{list-style:none;padding:0;margin:0;display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:6px 14px}" +
    "li{font-size:13px;padding:5px 0;border-bottom:1px dashed #e2e7dc}" +
    ".idx{display:inline-block;min-width:19px;height:19px;line-height:19px;text-align:center;border-radius:10px;background:#235d49;color:#fff;font-size:11px;font-weight:700;margin-right:4px}" +
    ".footer{margin-top:16px;padding-top:10px;border-top:1px solid #e2e7dc;font-size:12px;color:#58695d;display:flex;justify-content:space-between;flex-wrap:wrap;gap:8px}" +
    "</style></head><body><main class=\"poster\">" +
    '<div class="eyebrow">PATHS IN COMMON · ROUTE POSTER</div>' +
    "<h1>발자국 지도</h1>" +
    '<p class="stats">' +
    esc(statsSummary) +
    "</p>" +
    (cleanMessage ? '<p class="msg">' + esc(cleanMessage) + "</p>" : "") +
    '<svg width="100%" viewBox="0 0 ' +
    W +
    " " +
    H +
    '" role="img" aria-label="발자국 이동 경로 지도">' +
    '<defs><pattern id="grid" width="30" height="30" patternUnits="userSpaceOnUse"><path d="M30 0H0V30" fill="none" stroke="#d9e0d1"/></pattern></defs>' +
    '<rect width="' +
    W +
    '" height="' +
    H +
    '" fill="url(#grid)"/>' +
    polylines +
    marks +
    scaleBarSvg +
    "</svg>" +
    "<h2>발자국 목록</h2><ol>" +
    legend +
    "</ol>" +
    '<footer class="footer"><span>기간: ' +
    esc(dateRange) +
    "</span><span>총 같은 날 이동 거리: " +
    esc(formatDistanceKm(totalRouteMeters)) +
    "</span></footer>" +
    "</main></body></html>"
  );
}
