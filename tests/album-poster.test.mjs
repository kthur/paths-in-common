import test from "node:test";
import assert from "node:assert/strict";
import { posterHtml } from "../src/poster.mjs";
import { albumHtml } from "../src/album-html.mjs";
import {
  filterVaultByYear,
  sampleYearAlbum,
  computeVaultYearStats,
} from "../src/vault-logic.mjs";

test("posterHtml throws exact Korean error on zero located photos and handles 1 located photo without NaN", () => {
  assert.throws(
    () => posterHtml([{ id: "n1", uri: "a.jpg", time: 1000, day: "2025-05-01" }], "메시지"),
    { message: "지도 포스터에 담을 위치가 있는 사진을 선택해 주세요." },
  );

  const singleHtml = posterHtml(
    [
      {
        id: "s1",
        uri: "a.jpg",
        time: 1000,
        day: "2025-05-01",
        place: "남산타워",
        point: { latitude: 37.5512, longitude: 126.9882 },
      },
    ],
    "단독 위치",
  );
  assert.equal(singleHtml.includes("NaN"), false);
  assert.ok(singleHtml.includes("남산타워"));
  assert.ok(singleHtml.includes("위치 사진 1장"));
});

test("posterHtml renders same-day polyline, escapes XSS, includes dynamic scale bar, stats, and handles antimeridian", () => {
  const html = posterHtml(
    [
      {
        id: "p1",
        uri: "1.jpg",
        time: 1000,
        day: "2025-05-01",
        place: "경복궁 <script>alert(1)</script>",
        point: { latitude: 37.5796, longitude: 126.977 },
      },
      {
        id: "p2",
        uri: "2.jpg",
        time: 2000,
        day: "2025-05-01",
        place: "광화문",
        point: { latitude: 37.5759, longitude: 126.9769 },
      },
      {
        id: "p3",
        uri: "3.jpg",
        time: 3000,
        day: "2025-05-02",
        place: "북촌",
        point: { latitude: 37.5826, longitude: 126.983 },
      },
    ],
    '안녕 & "친구"<img onerror=alert(1)>',
  );

  // Only 1 same-day polyline (p1->p2 on 2025-05-01; p3 is on 2025-05-02)
  const polylineMatches = html.match(/<polyline\b/g) || [];
  assert.equal(polylineMatches.length, 1);

  // Escaped place & message (no raw <script> or <img onerror>)
  assert.equal(html.includes("<script>"), false);
  assert.equal(html.includes("<img onerror"), false);
  assert.ok(html.includes("&lt;script&gt;"));
  assert.ok(html.includes("&amp; &quot;친구&quot;&lt;img"));

  // Dynamic metric scale bar & date/distance summary
  assert.match(html, />\d+\s*(m|km)<\/text>/);
  assert.ok(html.includes("2025-05-01 ~ 2025-05-02"));
  assert.ok(html.includes("위치 사진 3장"));
  assert.match(html, /같은 날 이동 \d+\.\d+ km/);

  // Antimeridian safety: points at +179.95 and -179.95 should project close together without NaN
  const antiHtml = posterHtml([
    { id: "a1", uri: "a.jpg", time: 1, day: "2025-05-01", place: "동쪽", point: { latitude: 0, longitude: 179.95 } },
    { id: "a2", uri: "b.jpg", time: 2, day: "2025-05-01", place: "서쪽", point: { latitude: 0, longitude: -179.95 } },
  ]);
  assert.equal(antiHtml.includes("NaN"), false);
  assert.ok(antiHtml.includes("<polyline"));
  assert.ok(antiHtml.includes("11.1") || antiHtml.includes("11.12 km"));
});

test("albumHtml renders cover, escaped message, place groups, side-by-side cards, image fallbacks, and mini SVG", () => {
  assert.throws(() => albumHtml([]), { message: "앨범에 넣을 사진을 선택해 주세요." });

  const t1 = Date.UTC(2018, 4, 1, 10, 0, 0);
  const t2 = Date.UTC(2024, 5, 12, 10, 0, 0);

  const html = albumHtml(
    [
      {
        photo: {
          id: "1",
          uri: "file:///local/photo1.jpg",
          time: t1,
          day: "2018-05-01",
          place: "해운대",
          point: { latitude: 35.1587, longitude: 129.1604 },
        },
        myImage: "/9j/MYBASE64",
        otherDay: "2024-06-12",
        otherTime: t2,
        otherImage: "/9j/OTHERBASE64",
      },
      {
        photo: {
          id: "2",
          uri: "file:///local/photo2.jpg",
          time: t1 + 3600000,
          day: "2018-05-01",
          place: "해운대",
          point: { latitude: 35.16, longitude: 129.162 },
        },
        // myImage omitted -> falls back to photo.uri
        gapLabel: "직접 지정 라벨",
      },
      {
        photo: {
          id: "3",
          uri: "",
          time: t2,
          day: "2024-06-12",
          title: "제목만 있는 사진",
        },
        // both myImage and photo.uri empty -> placeholder div
      },
    ],
    "소중한 <기억> & 발자국",
    { title: "부산 추억" },
  );

  // Cover & stats
  assert.ok(html.includes("<h1>부산 추억</h1>"));
  assert.ok(html.includes("2018-05-01 ~ 2024-06-12"));
  assert.ok(html.includes("사진 3장"));
  assert.ok(html.includes("장소 1곳"));

  // Escaped message card
  assert.ok(html.includes("소중한 &lt;기억&gt; &amp; 발자국"));

  // Place-grouped entries: 2 entries grouped under 해운대, 1 under 2024-06-12
  assert.ok(html.includes("<h2>해운대</h2>"));
  assert.ok(html.includes("2장"));

  // Side-by-side friend card + time-gap badges
  assert.ok(html.includes('class="entry-card pair"'));
  assert.ok(html.includes("data:image/jpeg;base64,/9j/MYBASE64"));
  assert.ok(html.includes("data:image/jpeg;base64,/9j/OTHERBASE64"));
  assert.ok(html.includes("6년 차이"));
  assert.ok(html.includes("직접 지정 라벨"));

  // photo.uri fallback and placeholder fallback
  assert.ok(html.includes('src="file:///local/photo2.jpg"'));
  assert.ok(html.includes('class="photo-placeholder">제목만 있는 사진</div>'));

  // Mini SVG route preview present when coordinates exist
  assert.ok(html.includes('class="mini-map"'));
  assert.ok(html.includes("<polyline"));

  // Mini SVG omitted when no entries have coordinates
  const noGpsHtml = albumHtml([{ photo: { id: "x", uri: "x.jpg", time: 1, day: "2025-01-01" } }]);
  assert.equal(noGpsHtml.includes('class="mini-map"'), false);
});

test("vault-logic functions filter by year, sample <= 12 uniformly, and compute descending year stats", () => {
  const photos2024 = Array.from({ length: 25 }, (_, i) => ({
    id: "y24_" + i,
    uri: `${i}.jpg`,
    time: 1000 + (24 - i) * 100, // unsorted input
    day: `2024-05-${String((i % 20) + 1).padStart(2, "0")}`,
    place: i < 5 ? "경주" : i < 10 ? " 경주 " : undefined,
    point: i % 2 === 0 ? { latitude: 35.8, longitude: 129.2 } : undefined,
  }));
  const photos2025 = [
    {
      id: "y25_0",
      uri: "25a.jpg",
      time: 5000,
      day: "2025-01-10",
      place: "서울",
      point: { latitude: 37.5, longitude: 127.0 },
    },
    {
      id: "y25_1",
      uri: "25b.jpg",
      time: 6000,
      day: "2025-02-10",
      place: "부산",
    },
  ];
  const all = [...photos2024, ...photos2025];

  const filtered2024 = filterVaultByYear(all, "2024");
  assert.equal(filtered2024.length, 25);
  assert.ok(filtered2024[0].time < filtered2024[24].time);
  assert.deepEqual(filterVaultByYear(all, ""), []);

  const sampled = sampleYearAlbum(filtered2024);
  assert.equal(sampled.length, 12);
  assert.equal(sampled[0].time, filtered2024[0].time);
  assert.equal(sampled[11].time, filtered2024[24].time);
  // Check roughly uniform index spacing
  const gaps = [];
  for (let i = 1; i < sampled.length; i++) {
    gaps.push(sampled[i].time - sampled[i - 1].time);
  }
  assert.ok(Math.min(...gaps) >= 200 && Math.max(...gaps) <= 300);

  // When fewer than limit, returns all sorted
  assert.equal(sampleYearAlbum(photos2025, 12).length, 2);
  assert.deepEqual(sampleYearAlbum([], 12), []);

  const stats = computeVaultYearStats(all);
  assert.deepEqual(stats, [
    { year: "2025", count: 2, located: 1, places: 2 },
    { year: "2024", count: 25, located: 13, places: 1 },
  ]);
  assert.deepEqual(computeVaultYearStats([]), []);
});
