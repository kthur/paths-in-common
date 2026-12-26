import test from "node:test";
import assert from "node:assert/strict";
import {
  groupMatchesByPlace,
  describeTimeGap,
  describePlaceComparison,
} from "../src/compare.mjs";

const HOUR = 3600000;
const DAY = 86400000;

test("describeTimeGap formats all narrative time buckets accurately", () => {
  const base = Date.UTC(2024, 4, 1, 14, 0, 0);

  const cases = [
    {
      name: "within 1 minute",
      args: [base, base + 30000, "2024-05-01", "2024-05-01"],
      expected: { label: "거의 같은 시각", sameMoment: true, sameDay: true, years: 0 },
    },
    {
      name: "within 1 hour",
      args: [base, base + 25 * 60000, "2024-05-01", "2024-05-01"],
      expected: { label: "같은 시간대 · 25분 차이", sameMoment: true, sameDay: true, years: 0 },
    },
    {
      name: "same day over 1 hour",
      args: [base, base + 4 * HOUR, "2024-05-01", "2024-05-01"],
      expected: { label: "같은 날 · 4시간 차이", sameMoment: false, sameDay: true, years: 0 },
    },
    {
      name: "days apart (< 30 days)",
      args: [base, base + 5 * DAY, "2024-05-01", "2024-05-06"],
      expected: { label: "5일 차이", sameMoment: false, sameDay: false, days: 5, years: 0 },
    },
    {
      name: "months apart (< 365 days)",
      args: [base, base + 95 * DAY, "2024-05-01", "2024-08-04"],
      expected: { label: "3개월 차이", sameMoment: false, sameDay: false, years: 0 },
    },
    {
      name: "6 years apart (2018-05-01 vs 2024-06-12)",
      args: [Date.UTC(2018, 4, 1, 9, 0, 0), Date.UTC(2024, 5, 12, 9, 0, 0), "2018-05-01", "2024-06-12"],
      expected: { label: "6년 차이", sameMoment: false, sameDay: false, years: 6 },
    },
  ];

  for (const c of cases) {
    const res = describeTimeGap(...c.args);
    for (const [k, v] of Object.entries(c.expected)) {
      assert.equal(res[k], v, `${c.name}: expected ${k}=${v}, got ${res[k]}`);
    }
  }
});

test("describePlaceComparison covers same-moment, multi-year, and named/unnamed narratives", () => {
  const base = Date.UTC(2024, 4, 1, 14, 0, 0);

  assert.equal(
    describePlaceComparison(
      { title: "해운대", firstMineTime: base },
      { id: "p1", time: base, day: "2024-05-01", place: "해운대" },
      { mine: "p1", other: "o1", otherDay: "2024-05-01", otherTime: base + 10 * 60000, samePlace: true },
    ),
    "그날 비슷한 시간대, 두 사람 모두 해운대 근처에 있었어요.",
  );

  assert.equal(
    describePlaceComparison(
      { title: "두 사람이 다녀간 근처", firstMineTime: base },
      { id: "p2", time: base, day: "2024-05-01" },
      { mine: "p2", other: "o2", otherDay: "2024-05-01", otherTime: base + 1000, samePlace: false },
    ),
    "그날 비슷한 시간대, 두 사람이 가까운 곳에 있었어요.",
  );

  assert.equal(
    describePlaceComparison(
      { title: "광안리", firstMineTime: Date.UTC(2018, 4, 1) },
      { id: "p3", time: Date.UTC(2018, 4, 1), day: "2018-05-01", place: "광안리" },
      { mine: "p3", other: "o3", otherDay: "2024-06-12", otherTime: Date.UTC(2024, 5, 12), samePlace: true },
    ),
    "6년 차이로 같은 광안리 근처를 걸었어요.",
  );

  assert.equal(
    describePlaceComparison(
      { title: "근처 장소 1", firstMineTime: Date.UTC(2018, 4, 1) },
      { id: "p4", time: Date.UTC(2018, 4, 1), day: "2018-05-01" },
      { mine: "p4", other: "o4", otherDay: "2024-06-12", otherTime: Date.UTC(2024, 5, 12), samePlace: false },
    ),
    "6년 차이로 같은 동네를 걸었어요.",
  );

  assert.equal(
    describePlaceComparison(
      { title: "성수동", firstMineTime: base },
      { id: "p5", time: base, day: "2024-05-01", place: "성수동" },
      { mine: "p5", other: "o5", otherDay: "2024-05-04", otherTime: base + 3 * DAY, samePlace: true },
    ),
    "3일 차이로 성수동 근처에 다녀갔어요.",
  );
});

test("groupMatchesByPlace handles empty input, NFC normalization, 200m clustering, chronological order, and index fallback", () => {
  assert.deepEqual(groupMatchesByPlace([], []), []);

  const nfcCafe = "카페".normalize("NFC");
  const nfdCafe = "카페".normalize("NFD");

  const minePhotos = [
    {
      id: "m0",
      time: 3000,
      day: "2024-01-03",
      place: `  ${nfdCafe}  `,
      point: { latitude: 37.5, longitude: 127.0 },
    },
    {
      id: "m1",
      time: 1000,
      day: "2024-01-01",
      place: nfcCafe,
      point: { latitude: 37.5005, longitude: 127.0005 },
    },
    {
      id: "m2",
      time: 2000,
      day: "2024-01-02",
      latitude: 35.1587,
      longitude: 129.1604,
    },
    {
      id: "m3",
      time: 2500,
      day: "2024-01-02",
      latitude: 35.1592,
      longitude: 129.1609, // ~72m from m2 -> same unnamed cluster
    },
    {
      id: "m4",
      time: 500,
      day: "2023-12-20",
      point: { latitude: 35.2, longitude: 129.2 }, // far away -> separate unnamed cluster
    },
  ];

  const matches = [
    { mine: "m0", other: "o0", otherDay: "2024-02-01", otherTime: 3000 + 29 * DAY, samePlace: true },
    { mine: "m1", other: "o1", otherDay: "2024-01-01", otherTime: 1500, samePlace: false },
    { mine: "2", other: "o2", otherDay: "2024-01-02", otherTime: 2100, samePlace: false }, // numeric index fallback to minePhotos[2]
    { mine: "m3", other: "o3", otherDay: "2024-01-02", otherTime: 2600, samePlace: false },
    { mine: "m4", other: "o4", otherDay: "2023-12-20", otherTime: 600, samePlace: false },
  ];

  const groups = groupMatchesByPlace(matches, minePhotos, 200);
  assert.equal(groups.length, 3);

  // Sorted chronologically by firstMineTime: m4 (500), cafe (1000), m2+m3 (2000)
  assert.deepEqual(
    groups.map((g) => g.firstMineTime),
    [500, 1000, 2000],
  );

  // Group 0: unnamed far cluster
  assert.equal(groups[0].title, "근처 장소 1");
  assert.equal(groups[0].count, 1);

  // Group 1: NFC-merged named place
  assert.equal(groups[1].id, `place:${nfcCafe}`);
  assert.equal(groups[1].title, nfcCafe);
  assert.equal(groups[1].count, 2);
  assert.equal(groups[1].samePlace, true);
  assert.deepEqual(
    groups[1].matches.map((m) => m.mine),
    ["m1", "m0"],
  );
  assert.equal(groups[1].firstMineTime, 1000);
  assert.equal(groups[1].lastMineTime, 3000);
  assert.equal(groups[1].representative.mine, "m1");
  assert.ok(groups[1].narrative.includes(nfcCafe));

  // Group 2: unnamed <=200m cluster (including index fallback "2")
  assert.equal(groups[2].title, "근처 장소 2");
  assert.equal(groups[2].count, 2);
  assert.deepEqual(
    groups[2].matches.map((m) => m.mine),
    ["2", "m3"],
  );
});

test("groupMatchesByPlace uses single generic title when only one unnamed cluster exists", () => {
  const photos = [
    { id: "a", time: 100, day: "2024-01-01", point: { latitude: 37.5, longitude: 127.0 } },
    { id: "b", time: 200, day: "2024-01-01", point: { latitude: 37.5003, longitude: 127.0003 } },
  ];
  const matches = [
    { mine: "a", other: "x", otherDay: "2024-01-01", otherTime: 110, samePlace: false },
    { mine: "b", other: "y", otherDay: "2024-01-01", otherTime: 210, samePlace: false },
  ];
  const groups = groupMatchesByPlace(matches, photos);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].title, "두 사람이 다녀간 근처");
  assert.equal(groups[0].count, 2);
});
