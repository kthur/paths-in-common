import test from "node:test";
import assert from "node:assert/strict";
import { buildRouteSegments, dayStarts } from "../src/history.mjs";

const HOUR = 3600000;

test("buildRouteSegments connects same-day located photos, breaks on day/gap/missing-GPS rules, and drops 1-point segments", () => {
  const t0 = Date.UTC(2025, 4, 1, 9, 0, 0);
  const photos = [
    // Day 1: 0, 1 (no GPS), 2 -> connected within gap; 3 -> after 13h gap (breaks); 4 -> 1 point only before Day 2 (dropped)
    { id: "p0", time: t0, day: "2025-05-01", point: { latitude: 37.5, longitude: 127.0 } },
    { id: "p1", time: t0 + 1 * HOUR, day: "2025-05-01" }, // missing GPS
    { id: "p2", time: t0 + 2 * HOUR, day: "2025-05-01", point: { latitude: 37.51, longitude: 127.01 } },
    { id: "p3", time: t0 + 15 * HOUR, day: "2025-05-01", point: { latitude: 37.52, longitude: 127.02 } }, // > 12h gap from p2, single point before day change -> dropped
    // Day 2: 4, 5 -> new segment across day boundary
    { id: "p4", time: t0 + 24 * HOUR, day: "2025-05-02", point: { latitude: 35.15, longitude: 129.11 } },
    { id: "p5", time: t0 + 25 * HOUR, day: "2025-05-02", point: { latitude: 35.16, longitude: 129.12 } },
    // Day 3: single located photo -> dropped
    { id: "p6", time: t0 + 48 * HOUR, day: "2025-05-03", point: { latitude: 33.49, longitude: 126.53 } },
  ];

  const segments = buildRouteSegments(photos);
  assert.equal(segments.length, 2);

  assert.equal(segments[0].day, "2025-05-01");
  assert.deepEqual(
    segments[0].points.map((pt) => pt.i),
    [0, 2],
  );
  assert.deepEqual(segments[0].points[0], {
    i: 0,
    lat: 37.5,
    lon: 127.0,
    time: t0,
  });

  assert.equal(segments[1].day, "2025-05-02");
  assert.deepEqual(
    segments[1].points.map((pt) => pt.i),
    [4, 5],
  );

  // Missing-GPS photo spanning a gap larger than custom maxGapMs splits segments
  const gapPhotos = [
    { id: "g0", time: t0, day: "2025-05-01", point: { latitude: 37.5, longitude: 127.0 } },
    { id: "g1", time: t0 + 1 * HOUR, day: "2025-05-01", point: { latitude: 37.505, longitude: 127.005 } },
    { id: "g2", time: t0 + 2 * HOUR, day: "2025-05-01" }, // missing GPS
    { id: "g3", time: t0 + 4 * HOUR, day: "2025-05-01", point: { latitude: 37.52, longitude: 127.02 } },
    { id: "g4", time: t0 + 5 * HOUR, day: "2025-05-01", point: { latitude: 37.53, longitude: 127.03 } },
  ];
  const splitByGap = buildRouteSegments(gapPhotos, { maxGapMs: 2 * HOUR });
  assert.equal(splitByGap.length, 2);
  assert.deepEqual(splitByGap[0].points.map((pt) => pt.i), [0, 1]);
  assert.deepEqual(splitByGap[1].points.map((pt) => pt.i), [3, 4]);

  assert.deepEqual(buildRouteSegments([]), []);
});

test("dayStarts summarizes unique days in encounter order with first index, count, and located", () => {
  assert.deepEqual(dayStarts([]), []);

  const photos = [
    { time: 1, day: "2025-05-01" }, // 0: no GPS
    { time: 2, day: "2025-05-01", point: { latitude: 37.5, longitude: 127.0 } }, // 1
    { time: 3, day: "2025-05-02" }, // 2: no GPS
    { time: 4, day: "2025-05-02" }, // 3: no GPS
    { time: 5, day: "2025-05-01", point: { latitude: 37.51, longitude: 127.01 } }, // 4: already seen day
    { time: 6, day: "2025-05-03", point: { latitude: 35.15, longitude: 129.11 } }, // 5
  ];

  assert.deepEqual(dayStarts(photos), [
    { day: "2025-05-01", first: 0, count: 3, located: 2 },
    { day: "2025-05-02", first: 2, count: 2, located: 0 },
    { day: "2025-05-03", first: 5, count: 1, located: 1 },
  ]);
});
