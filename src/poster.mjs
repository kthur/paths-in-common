const esc = (s) =>
  String(s).replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
export function posterHtml(photos, message) {
  const items = photos.filter((p) => p.point);
  if (!items.length)
    throw Error("지도 포스터에 담을 위치가 있는 사진을 선택해 주세요.");
  const center = items[0].point.longitude;
  const xs = items.map((p) => ((p.point.longitude - center + 540) % 360) - 180);
  const ys = items.map((p) => p.point.latitude);
  const minX = Math.min(...xs),
    maxX = Math.max(...xs),
    minY = Math.min(...ys),
    maxY = Math.max(...ys);
  const lonScale = Math.max(0.01, Math.cos(((maxY + minY) * Math.PI) / 360));
  const scale = Math.min(
    450 / Math.max(0.005, (maxX - minX) * lonScale),
    340 / Math.max(0.005, maxY - minY),
  );
  const marks = items
    .map((p, i) => {
      const x = 270 + (xs[i] - (maxX + minX) / 2) * lonScale * scale,
        y = 205 - (ys[i] - (maxY + minY) / 2) * scale;
      return (
        '<g transform="translate(' +
        x +
        " " +
        y +
        ')"><circle r="10" fill="#235d49"/><text text-anchor="middle" y="4" fill="white" font-size="11">' +
        (i + 1) +
        "</text></g>"
      );
    })
    .join("");
  return (
    '<html><meta charset="utf-8"><style>body{font-family:sans-serif;background:#f7f5ee;color:#22372e;padding:28px}h1{font-size:34px}p{white-space:pre-wrap}li{margin:6px}</style><h1>발자국 지도</h1><p>' +
    esc(message) +
    '</p><svg width="100%" viewBox="0 0 540 410"><defs><pattern id="grid" width="30" height="30" patternUnits="userSpaceOnUse"><path d="M30 0H0V30" fill="none" stroke="#d2d9ca"/></pattern></defs><rect width="540" height="410" fill="url(#grid)"/>' +
    marks +
    "</svg><ol>" +
    items
      .map(
        (p) => "<li>" + esc(p.day) + " · " + esc(p.place || p.title) + "</li>",
      )
      .join("") +
    "</ol></html>"
  );
}
