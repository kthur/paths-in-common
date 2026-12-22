import test from "node:test";
import assert from "node:assert/strict";
import { summary, nearestTime } from "../src/history.mjs";
const photos = [0, 1, 10, 100].map((time, i) => ({
  time,
  day: i === 3 ? "2026-01-01" : "2025-12-31",
  point: i === 1 ? undefined : { latitude: 0, longitude: i / 100 },
}));
test("timeline uses capture times, handles identical timestamps and endpoints", () => {
  assert.equal(nearestTime(photos, 0.09), 2);
  assert.equal(nearestTime(photos, 1), 3);
  assert.equal(nearestTime([photos[0], photos[0], photos[0]], 0.5), 1);
});
test("summary counts missing GPS, skips overnight distance and links years", () => {
  const s = summary(photos);
  assert.equal(s.days, 2);
  assert.equal(s.located, 3);
  assert.equal(s.years[1].first, 3);
  assert.equal(Math.round(s.meters), 2224);
  assert.equal(summary([]).meters, 0);
});
