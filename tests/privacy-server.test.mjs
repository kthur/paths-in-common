import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import {
  normalizePrivacyMode,
  minimizePoint,
  minimizeRecords,
  encodeGeohash,
  geohashNeighbors,
  gridBucketId,
  prepareBucketedRecords,
  bucketCompare,
} from "../src/privacy.mjs";
import { makeServer } from "../server/index.mjs";

test("minimizePoint and minimizeRecords round coordinates, normalize -0, clamp, and do not mutate inputs", () => {
  assert.equal(normalizePrivacyMode("exact"), "exact");
  assert.equal(normalizePrivacyMode("approx_100m"), "approx_100m");
  assert.equal(normalizePrivacyMode("approx_1km"), "approx_1km");
  assert.equal(normalizePrivacyMode("unknown"), "exact");

  assert.deepEqual(minimizePoint({ latitude: 37.566543, longitude: 126.978012 }, "exact"), {
    latitude: 37.566543,
    longitude: 126.978012,
  });

  const p100 = minimizePoint({ latitude: -0.0001, longitude: 185.1234 }, "approx_100m");
  assert.equal(Object.is(p100.latitude, 0), true);
  assert.equal(p100.longitude, 180);

  const p100b = minimizePoint({ latitude: 37.5666, longitude: -95.4 }, "approx_100m");
  assert.deepEqual(p100b, { latitude: 37.567, longitude: -95.4 });

  const p1k = minimizePoint({ latitude: -120, longitude: -0.001 }, "approx_1km");
  assert.equal(p1k.latitude, -90);
  assert.equal(Object.is(p1k.longitude, 0), true);

  const original = [
    { id: "r1", time: 1000, day: "2025-05-01", latitude: 37.566543, longitude: 126.978012, place: "시청" },
  ];
  const snapshot = structuredClone(original);
  const minimized = minimizeRecords(original, "approx_1km");

  assert.deepEqual(original, snapshot);
  assert.notEqual(minimized[0], original[0]);
  assert.deepEqual(minimized[0], {
    id: "r1",
    time: 1000,
    day: "2025-05-01",
    latitude: 37.57,
    longitude: 126.98,
    place: "시청",
  });
});

test("encodeGeohash, geohashNeighbors, gridBucketId, prepareBucketedRecords, and bucketCompare", () => {
  const hash = encodeGeohash(37.5665, 126.978, 7);
  assert.equal(hash.length, 7);
  assert.match(hash, /^[0-9bcdefghjkmnpqrstuvwxyz]{7}$/);

  const neighbors = geohashNeighbors(hash);
  assert.ok(neighbors.length >= 1 && neighbors.length <= 8);
  assert.equal(new Set(neighbors).size, neighbors.length);
  assert.ok(!neighbors.includes(hash));

  // Antimeridian wrapping check: neighbor exists across ±180°
  const antiHash = encodeGeohash(0, 179.9999, 7);
  const westHash = encodeGeohash(0, -179.9999, 7);
  const antiNeighbors = geohashNeighbors(antiHash);
  assert.ok(antiNeighbors.includes(westHash) || antiHash === westHash);

  // Grid bucket ID sanity
  const g1 = gridBucketId(37.5665, 126.978, 200);
  assert.match(g1, /^-?\d+,-?\d+,-?\d+$/);

  const recA = {
    id: "a1",
    time: 1_700_000_000_000,
    day: "2025-05-01",
    latitude: 37.5665,
    longitude: 126.978,
    place: "광화문",
    category: "여행",
  };
  const recB = {
    id: "b1",
    time: 1_700_000_600_000, // 10 min later
    day: "2025-05-01",
    latitude: 37.5669, // ~45m north (crosses or neighbors precision-7 cell)
    longitude: 126.9782,
    place: "광화문",
  };
  const recFar = {
    id: "b2",
    time: 1_700_000_600_000,
    day: "2025-05-01",
    latitude: 35.1587,
    longitude: 129.1604,
    place: "해운대",
  };

  // Default mode: geohash
  const bucketedMine = prepareBucketedRecords([recA]);
  const bucketedTheirs = prepareBucketedRecords([recB, recFar]);
  assert.equal("latitude" in bucketedMine[0], false);
  assert.equal("longitude" in bucketedMine[0], false);
  assert.ok(bucketedMine[0].neighbors.length <= 8);

  const geoMatches = bucketCompare(bucketedMine, bucketedTheirs, "all");
  assert.equal(geoMatches.length, 1);
  assert.equal(geoMatches[0].mine, "a1");
  assert.equal(geoMatches[0].other, "b1");
  assert.equal(geoMatches[0].samePlace, true);

  // Grid mode: 26 3D neighbors
  const gridMine = prepareBucketedRecords([recA], { mode: "grid", cellMeters: 200 });
  const gridTheirs = prepareBucketedRecords([recB, recFar], { mode: "grid", cellMeters: 200 });
  assert.equal(gridMine[0].neighbors.length, 26);
  assert.equal("latitude" in gridMine[0], false);
  assert.equal("longitude" in gridMine[0], false);
  assert.equal(bucketCompare(gridMine, gridTheirs, "all").length, 1);

  // Day and hour filters
  const nextDayTheirs = prepareBucketedRecords([
    { ...recB, id: "b3", day: "2025-05-02", time: recA.time + 2 * 3600 * 1000 },
  ]);
  assert.equal(bucketCompare(bucketedMine, nextDayTheirs, "all").length, 1);
  assert.equal(bucketCompare(bucketedMine, nextDayTheirs, "day").length, 0);
  assert.equal(bucketCompare(bucketedMine, nextDayTheirs, "hour").length, 0);
  assert.equal(bucketCompare(bucketedMine, bucketedTheirs, "hour").length, 1);
});

async function startTestServer(t, options = {}) {
  const server = makeServer(options);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  return "http://127.0.0.1:" + server.address().port;
}

function rawHttpRequest(port, { method, path, headers = {}, body = "" }) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, method, path, headers }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => {
        resolve({
          status: res.statusCode,
          headers: res.headers,
          body: Buffer.concat(chunks).toString("utf8"),
        });
      });
    });
    req.on("error", reject);
    if (body) req.write(body);
    req.end();
  });
}

test("server hardening: /health, Content-Length 413, record & room caps, ETag/304, cache, privacy summary", async (t) => {
  const base = await startTestServer(t, {
    maxBodyBytes: 2048,
    maxRooms: 2,
    maxRecordsPerPerson: 3,
    maxTotalRecords: 7,
  });
  const port = Number(new URL(base).port);

  // 1. GET /health
  const healthRes = await fetch(base + "/health");
  assert.equal(healthRes.status, 200);
  const health = await healthRes.json();
  assert.equal(health.ok, true);
  assert.equal(health.rooms, 0);
  assert.equal(health.totalRecords, 0);
  assert.equal(typeof health.uptimeSec, "number");

  // 2. Content-Length pre-check returns 413 immediately
  const preCheck413 = await rawHttpRequest(port, {
    method: "POST",
    path: "/rooms",
    headers: {
      "Content-Type": "application/json",
      "Content-Length": "99999",
    },
    body: "{}",
  });
  assert.equal(preCheck413.status, 413);

  // 3. maxRecordsPerPerson -> 413
  const baseRec = { id: "r0", time: 1_700_000_000_000, day: "2025-05-01", latitude: 37.5, longitude: 127.0 };
  const tooMany = [0, 1, 2, 3].map((i) => ({ ...baseRec, id: "r" + i }));
  const perPerson413 = await fetch(base + "/rooms", {
    method: "POST",
    body: JSON.stringify({ records: tooMany }),
  });
  assert.equal(perPerson413.status, 413);

  // 4. Create Room 1 with privacy summary + 3 records
  const r1HostRes = await fetch(base + "/rooms", {
    method: "POST",
    body: JSON.stringify({
      records: [
        { ...baseRec, id: "h0", time: 1_700_000_000_000, day: "2025-05-01", latitude: 37.5, longitude: 127.0 },
        { ...baseRec, id: "h1", time: 1_700_090_000_000, day: "2025-05-02", latitude: 35.15, longitude: 129.11 },
        { ...baseRec, id: "h2", time: 1_700_200_000_000, day: "2025-05-03", latitude: 33.49, longitude: 126.53 },
      ],
      privacy: { mode: "approx_100m" },
    }),
  });
  assert.equal(r1HostRes.status, 201);
  const r1Host = await r1HostRes.json();

  // Check health reflects active room & records
  const hAfterCreate = await (await fetch(base + "/health")).json();
  assert.equal(hAfterCreate.rooms, 1);
  assert.equal(hAfterCreate.totalRecords, 3);

  // 5. ETag & 304 before guest joins, then version bump on join
  const get1 = await fetch(`${base}/rooms/${r1Host.id}`, {
    headers: { Authorization: "Bearer " + r1Host.key },
  });
  assert.equal(get1.status, 200);
  const etag1 = get1.headers.get("etag");
  assert.ok(etag1);
  const body1 = await get1.json();
  assert.equal(body1.joined, false);
  assert.deepEqual(body1.privacy, { mine: "approx_100m" });
  assert.ok(!JSON.stringify(body1).includes("latitude"));
  assert.ok(!JSON.stringify(body1).includes("longitude"));

  const get304 = await fetch(`${base}/rooms/${r1Host.id}`, {
    headers: {
      Authorization: "Bearer " + r1Host.key,
      "If-None-Match": etag1,
    },
  });
  assert.equal(get304.status, 304);
  assert.equal(await get304.text(), "");

  // Guest joins with 3 records (total = 6 <= maxTotalRecords 7) and approx_1km privacy
  const joinRes = await fetch(`${base}/rooms/${r1Host.id}/join`, {
    method: "POST",
    body: JSON.stringify({
      records: [
        { ...baseRec, id: "g0", time: 1_700_000_500_000, day: "2025-05-01", latitude: 37.5, longitude: 127.0 }, // all, day, hour
        { ...baseRec, id: "g1", time: 1_700_090_000_000 + 2 * 3600 * 1000, day: "2025-05-02", latitude: 35.15, longitude: 129.11 }, // all, day
        { ...baseRec, id: "g2", time: 1_700_200_000_000 + 3 * 3600 * 1000, day: "2025-05-04", latitude: 33.49, longitude: 126.53 }, // all only
      ],
      privacy: { mode: "approx_1km" },
    }),
  });
  assert.equal(joinRes.status, 200);
  const r1Guest = await joinRes.json();

  // ETag bumped after join -> previous ETag is stale and returns 200
  const getAfterJoin = await fetch(`${base}/rooms/${r1Host.id}?filter=all`, {
    headers: {
      Authorization: "Bearer " + r1Host.key,
      "If-None-Match": etag1,
    },
  });
  assert.equal(getAfterJoin.status, 200);
  const etag2 = getAfterJoin.headers.get("etag");
  assert.notEqual(etag2, etag1);
  const allBody = await getAfterJoin.json();
  assert.equal(allBody.joined, true);
  assert.equal(allBody.matches.length, 3);
  assert.deepEqual(allBody.privacy, { mine: "approx_100m", other: "approx_1km" });
  assert.ok(!JSON.stringify(allBody).includes("latitude"));
  assert.ok(!JSON.stringify(allBody).includes("longitude"));

  // Match cache consistency across all (3) / day (2) / hour (1) filters
  const dayBody = await (
    await fetch(`${base}/rooms/${r1Host.id}?filter=day`, {
      headers: { Authorization: "Bearer " + r1Host.key },
    })
  ).json();
  assert.equal(dayBody.matches.length, 2);

  const hourBody = await (
    await fetch(`${base}/rooms/${r1Host.id}?filter=hour`, {
      headers: { Authorization: "Bearer " + r1Host.key },
    })
  ).json();
  assert.equal(hourBody.matches.length, 1);
  assert.equal(hourBody.matches[0].mine, "h0");

  // Re-fetch all -> still returns 3 matches (separate cache key per filter)
  const allAgain = await (
    await fetch(`${base}/rooms/${r1Host.id}?filter=all`, {
      headers: { Authorization: "Bearer " + r1Host.key },
    })
  ).json();
  assert.equal(allAgain.matches.length, 3);

  // 6. ETag version bump on /photo share and revoke
  const photoShareRes = await fetch(`${base}/rooms/${r1Host.id}/photo`, {
    method: "POST",
    headers: { Authorization: "Bearer " + r1Guest.key },
    body: JSON.stringify({ id: "g0", image: "/9j/abcd" }),
  });
  assert.equal(photoShareRes.status, 200);

  const afterPhotoGet = await fetch(`${base}/rooms/${r1Host.id}?filter=all`, {
    headers: {
      Authorization: "Bearer " + r1Host.key,
      "If-None-Match": etag2,
    },
  });
  assert.equal(afterPhotoGet.status, 200);
  const etag3 = afterPhotoGet.headers.get("etag");
  assert.notEqual(etag3, etag2);
  const afterPhotoJson = await afterPhotoGet.json();
  assert.equal(afterPhotoJson.photos.g0, "/9j/abcd");

  // Revoke photo bumps ETag again
  await fetch(`${base}/rooms/${r1Host.id}/photo`, {
    method: "POST",
    headers: { Authorization: "Bearer " + r1Guest.key },
    body: JSON.stringify({ id: "g0", image: null }),
  });
  const afterRevokeGet = await fetch(`${base}/rooms/${r1Host.id}?filter=all`, {
    headers: {
      Authorization: "Bearer " + r1Host.key,
      "If-None-Match": etag3,
    },
  });
  assert.equal(afterRevokeGet.status, 200);
  assert.notEqual(afterRevokeGet.headers.get("etag"), etag3);
  const afterRevokeJson = await afterRevokeGet.json();
  assert.deepEqual(afterRevokeJson.photos, {});

  // 7. maxTotalRecords -> 503 (currently 6 records, adding 2 would reach 8 > 7)
  const overRecords503 = await fetch(base + "/rooms", {
    method: "POST",
    body: JSON.stringify({
      records: [
        { ...baseRec, id: "x0" },
        { ...baseRec, id: "x1" },
      ],
    }),
  });
  assert.equal(overRecords503.status, 503);

  // Room 2 with 1 record fits (total = 7 <= 7, rooms = 2)
  const room2Res = await fetch(base + "/rooms", {
    method: "POST",
    body: JSON.stringify({ records: [{ ...baseRec, id: "y0" }] }),
  });
  assert.equal(room2Res.status, 201);

  // 8. maxRooms -> 503 (rooms = 2 >= maxRooms 2)
  const overRooms503 = await fetch(base + "/rooms", {
    method: "POST",
    body: JSON.stringify({ records: [{ ...baseRec, id: "z0" }] }),
  });
  assert.equal(overRooms503.status, 503);
});

test("regression: POST /rooms/:id/photo with null or non-object JSON body returns 400 (not 500)", async (t) => {
  const base = await startTestServer(t);
  const rec = { id: "p0", time: 1_700_000_000_000, day: "2025-05-01", latitude: 37.5, longitude: 127.0 };
  const host = await (
    await fetch(base + "/rooms", {
      method: "POST",
      body: JSON.stringify({ records: [rec] }),
    })
  ).json();
  const guest = await (
    await fetch(`${base}/rooms/${host.id}/join`, {
      method: "POST",
      body: JSON.stringify({ records: [rec] }),
    })
  ).json();

  for (const rawBody of ["null", "[]", "123"]) {
    const res = await fetch(`${base}/rooms/${host.id}/photo`, {
      method: "POST",
      headers: { Authorization: "Bearer " + guest.key },
      body: rawBody,
    });
    assert.equal(res.status, 400, `Expected 400 for body ${rawBody}, got ${res.status}`);
    const payload = await res.json();
    assert.equal(typeof payload.error, "string");
  }
});
