import { categories } from "./discovery.mjs";

const RADIANS = Math.PI / 180;
const BASE32 = "0123456789bcdefghjkmnpqrstuvwxyz";
const PRIVACY_MODES = new Set(["exact", "approx_100m", "approx_1km"]);
const BUCKET_MODES = new Set(["geohash", "grid", "blinded"]);
const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1,
  0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
  0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
  0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
  0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
  0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);
const SHA256_INIT = new Uint32Array([
  0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
  0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
]);

function utf8Bytes(input) {
  if (typeof TextEncoder === "function") {
    return new TextEncoder().encode(String(input));
  }
  const str = String(input);
  const out = [];
  for (let i = 0; i < str.length; i += 1) {
    let code = str.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < str.length) {
      const next = str.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        code = ((code - 0xd800) << 10) + (next - 0xdc00) + 0x10000;
        i += 1;
      }
    }
    if (code < 0x80) out.push(code);
    else if (code < 0x800) out.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    else if (code < 0x10000) {
      out.push(
        0xe0 | (code >> 12),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f),
      );
    } else {
      out.push(
        0xf0 | (code >> 18),
        0x80 | ((code >> 12) & 0x3f),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f),
      );
    }
  }
  return new Uint8Array(out);
}

function rotr(value, shift) {
  return (value >>> shift) | (value << (32 - shift));
}

function sha256Bytes(bytes) {
  const len = bytes.length;
  const bitLen = len * 8;
  const paddedLen = Math.ceil((len + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes);
  padded[len] = 0x80;
  const view = new DataView(padded.buffer);
  const highBits = Math.floor(bitLen / 0x100000000);
  const lowBits = bitLen >>> 0;
  view.setUint32(paddedLen - 8, highBits, false);
  view.setUint32(paddedLen - 4, lowBits, false);

  const hash = new Uint32Array(SHA256_INIT);
  const w = new Uint32Array(64);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i += 1) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let [a, b, c, d, e, f, g, h] = hash;
    for (let i = 0; i < 64; i += 1) {
      const s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + s1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (s0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    hash[0] = (hash[0] + a) >>> 0;
    hash[1] = (hash[1] + b) >>> 0;
    hash[2] = (hash[2] + c) >>> 0;
    hash[3] = (hash[3] + d) >>> 0;
    hash[4] = (hash[4] + e) >>> 0;
    hash[5] = (hash[5] + f) >>> 0;
    hash[6] = (hash[6] + g) >>> 0;
    hash[7] = (hash[7] + h) >>> 0;
  }

  const out = new Uint8Array(32);
  const outView = new DataView(out.buffer);
  for (let i = 0; i < 8; i += 1) {
    outView.setUint32(i * 4, hash[i], false);
  }
  return out;
}

function bytesToHex(bytes) {
  let hex = "";
  for (let i = 0; i < bytes.length; i += 1) {
    hex += bytes[i].toString(16).padStart(2, "0");
  }
  return hex;
}

export function hmacSha256Hex(key, message) {
  if (typeof key !== "string" || !key.length) {
    throw Error("블라인드 토큰 생성에는 비어 있지 않은 솔트가 필요합니다.");
  }
  const blockSize = 64;
  let keyBytes = utf8Bytes(key);
  if (keyBytes.length > blockSize) keyBytes = sha256Bytes(keyBytes);

  const ipad = new Uint8Array(blockSize);
  const opad = new Uint8Array(blockSize);
  ipad.fill(0x36);
  opad.fill(0x5c);
  for (let i = 0; i < keyBytes.length; i += 1) {
    ipad[i] ^= keyBytes[i];
    opad[i] ^= keyBytes[i];
  }

  const msgBytes = utf8Bytes(message);
  const inner = new Uint8Array(blockSize + msgBytes.length);
  inner.set(ipad);
  inner.set(msgBytes, blockSize);
  const innerHash = sha256Bytes(inner);

  const outer = new Uint8Array(blockSize + innerHash.length);
  outer.set(opad);
  outer.set(innerHash, blockSize);
  return bytesToHex(sha256Bytes(outer));
}

export function blindToken(salt, namespace, value, hexLength = 32) {
  const len = Math.max(16, Math.min(64, Math.floor(hexLength)));
  return hmacSha256Hex(salt, `${namespace}:${value}`).slice(0, len);
}

export function generateRoomSalt(byteLength = 32) {
  if (typeof globalThis.crypto?.getRandomValues !== "function") {
    throw Error(
      "이 환경에서는 보안 난수를 생성할 수 없습니다. 공유 솔트를 직접 입력해 주세요.",
    );
  }
  const len = Math.max(16, Math.min(64, Math.floor(byteLength)));
  const bytes = new Uint8Array(len);
  globalThis.crypto.getRandomValues(bytes);
  return bytesToHex(bytes);
}

export function normalizeBucketMode(mode) {
  return BUCKET_MODES.has(mode) ? mode : "geohash";
}

function normalizeZero(n) {
  return n === 0 ? 0 : n;
}

function clamp(n, min, max) {
  return Math.max(min, Math.min(max, n));
}

function wrapLon(lon) {
  if (lon >= -180 && lon <= 180) return normalizeZero(lon);
  const wrapped = ((((lon + 180) % 360) + 360) % 360) - 180;
  return normalizeZero(wrapped);
}

export function normalizePrivacyMode(mode) {
  return PRIVACY_MODES.has(mode) ? mode : "exact";
}

export function minimizePoint(point, mode = "exact") {
  const normalized = normalizePrivacyMode(mode);
  if (normalized === "exact") {
    return { latitude: point.latitude, longitude: point.longitude };
  }
  const factor = normalized === "approx_1km" ? 100 : 1000;
  const lat = normalizeZero(
    Math.round(clamp(point.latitude, -90, 90) * factor) / factor,
  );
  const lon = normalizeZero(
    Math.round(clamp(point.longitude, -180, 180) * factor) / factor,
  );
  return { latitude: lat, longitude: lon };
}

export function minimizeRecords(records, mode = "exact") {
  const normalized = normalizePrivacyMode(mode);
  return records.map((record) => ({
    ...record,
    ...minimizePoint(record, normalized),
  }));
}

export function encodeGeohash(latitude, longitude, precision = 7) {
  const prec = Math.max(
    1,
    Math.min(12, Math.floor(Number.isFinite(precision) ? precision : 7)),
  );
  const latVal = clamp(latitude, -90, 90);
  const lonVal = wrapLon(longitude);

  let latMin = -90;
  let latMax = 90;
  let lonMin = -180;
  let lonMax = 180;
  let even = true;
  let bit = 0;
  let ch = 0;
  let hash = "";

  while (hash.length < prec) {
    if (even) {
      const mid = (lonMin + lonMax) / 2;
      if (lonVal >= mid) {
        ch = (ch << 1) | 1;
        lonMin = mid;
      } else {
        ch = ch << 1;
        lonMax = mid;
      }
    } else {
      const mid = (latMin + latMax) / 2;
      if (latVal >= mid) {
        ch = (ch << 1) | 1;
        latMin = mid;
      } else {
        ch = ch << 1;
        latMax = mid;
      }
    }
    even = !even;
    bit += 1;
    if (bit === 5) {
      hash += BASE32[ch];
      bit = 0;
      ch = 0;
    }
  }
  return hash;
}

export function geohashNeighbors(hash) {
  if (typeof hash !== "string" || hash.length === 0) return [];
  const normalized = hash.toLowerCase();
  let latMin = -90;
  let latMax = 90;
  let lonMin = -180;
  let lonMax = 180;
  let even = true;

  for (let i = 0; i < normalized.length; i += 1) {
    const idx = BASE32.indexOf(normalized[i]);
    if (idx === -1) return [];
    for (let shift = 4; shift >= 0; shift -= 1) {
      const bit = (idx >> shift) & 1;
      if (even) {
        const mid = (lonMin + lonMax) / 2;
        if (bit) lonMin = mid;
        else lonMax = mid;
      } else {
        const mid = (latMin + latMax) / 2;
        if (bit) latMin = mid;
        else latMax = mid;
      }
      even = !even;
    }
  }

  const centerLat = (latMin + latMax) / 2;
  const centerLon = (lonMin + lonMax) / 2;
  const dLat = latMax - latMin;
  const dLon = lonMax - lonMin;
  const result = new Set();

  for (let dy = -1; dy <= 1; dy += 1) {
    for (let dx = -1; dx <= 1; dx += 1) {
      if (dx === 0 && dy === 0) continue;
      const nLat = clamp(centerLat + dy * dLat, -90, 90);
      const nLon = wrapLon(centerLon + dx * dLon);
      const neighbor = encodeGeohash(nLat, nLon, normalized.length);
      if (neighbor !== normalized) result.add(neighbor);
    }
  }

  return [...result];
}

function gridCoords(latitude, longitude, cellMeters = 200) {
  const r = 6371000 / Math.max(1, cellMeters);
  const lat = clamp(latitude, -90, 90) * RADIANS;
  const lon = wrapLon(longitude) * RADIANS;
  return [
    normalizeZero(Math.floor(r * Math.cos(lat) * Math.cos(lon))),
    normalizeZero(Math.floor(r * Math.cos(lat) * Math.sin(lon))),
    normalizeZero(Math.floor(r * Math.sin(lat))),
  ];
}

export function gridBucketId(latitude, longitude, cellMeters = 200) {
  return gridCoords(latitude, longitude, cellMeters).join(",");
}

export function prepareBucketedRecords(records, options = {}) {
  const mode = options?.mode === "grid" ? "grid" : "geohash";
  const precision = options?.precision ?? 7;
  const cellMeters = options?.cellMeters ?? 200;

  return records.map((record) => {
    let bucket;
    let neighbors;

    if (mode === "grid") {
      const [x, y, z] = gridCoords(record.latitude, record.longitude, cellMeters);
      bucket = `${x},${y},${z}`;
      neighbors = [];
      for (let dx = -1; dx <= 1; dx += 1) {
        for (let dy = -1; dy <= 1; dy += 1) {
          for (let dz = -1; dz <= 1; dz += 1) {
            if (dx === 0 && dy === 0 && dz === 0) continue;
            neighbors.push(
              `${normalizeZero(x + dx)},${normalizeZero(y + dy)},${normalizeZero(z + dz)}`,
            );
          }
        }
      }
    } else {
      bucket = encodeGeohash(record.latitude, record.longitude, precision);
      neighbors = geohashNeighbors(bucket);
    }

    const out = {
      id: record.id,
      time: record.time,
      day: record.day,
      bucket,
      neighbors,
    };
    if (record.place !== undefined) out.place = record.place;
    if (record.category !== undefined) out.category = record.category;
    return out;
  });
}

export function prepareBlindedBucketedRecords(records, salt, options = {}) {
  if (typeof salt !== "string" || !salt.trim()) {
    throw Error("블라인드 토큰 생성에는 비어 있지 않은 솔트가 필요합니다.");
  }
  const tokenLength = options?.tokenLength ?? 32;
  const includeCategory = options?.includeCategory !== false;
  const bucketed = prepareBucketedRecords(records, options);

  return bucketed.map((record) => {
    const blindedBucket = blindToken(salt, "cell", record.bucket, tokenLength);
    const neighborSet = new Set();
    for (const nb of record.neighbors) {
      const token = blindToken(salt, "cell", nb, tokenLength);
      if (token !== blindedBucket) neighborSet.add(token);
    }
    const out = {
      id: record.id,
      time: record.time,
      day: record.day,
      bucket: blindedBucket,
      neighbors: [...neighborSet].sort(),
    };
    const normalizedPlace =
      typeof record.place === "string"
        ? record.place.trim().normalize("NFC")
        : "";
    if (normalizedPlace) {
      out.placeToken = blindToken(salt, "place", normalizedPlace, tokenLength);
    }
    if (includeCategory && record.category !== undefined) {
      out.category = record.category;
    }
    return out;
  });
}

export function bucketCompare(mine, theirs, filter = "all") {
  if (!mine.length || !theirs.length) return [];

  const index = new Map();
  const addToIndex = (key, record) => {
    let list = index.get(key);
    if (!list) {
      list = [];
      index.set(key, list);
    }
    list.push(record);
  };

  for (const b of theirs) {
    const suffix = filter === "day" ? ":" + b.day : "";
    const seen = new Set([b.bucket]);
    addToIndex(b.bucket + suffix, b);
    if (Array.isArray(b.neighbors)) {
      for (const nb of b.neighbors) {
        if (seen.has(nb)) continue;
        seen.add(nb);
        addToIndex(nb + suffix, b);
      }
    }
  }

  for (const list of index.values()) {
    list.sort((a, b) => a.time - b.time);
  }

  const matches = [];
  for (const a of mine) {
    const key = a.bucket + (filter === "day" ? ":" + a.day : "");
    const list = index.get(key);
    if (!list) continue;

    let lo = 0;
    let hi = list.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (list[mid].time < a.time) lo = mid + 1;
      else hi = mid;
    }

    let closest = null;
    let bestTime = Infinity;
    for (const idx of [lo - 1, lo]) {
      if (idx < 0 || idx >= list.length) continue;
      const b = list[idx];
      const gap = Math.abs(a.time - b.time);
      if (filter === "hour" && gap > 3600000) continue;
      if (gap < bestTime) {
        closest = b;
        bestTime = gap;
      }
    }

    if (closest) {
      const samePlace =
        a.placeToken && closest.placeToken
          ? a.placeToken === closest.placeToken
          : !!a.place &&
            a.place.trim().normalize("NFC") ===
              closest.place?.trim().normalize("NFC");
      matches.push({
        mine: a.id,
        other: closest.id,
        otherDay: closest.day,
        otherTime: closest.time,
        samePlace,
        bucket: a.bucket,
      });
    }
  }

  return matches;
}

export function bucketRecordsOverlap(record, others) {
  if (!record || !Array.isArray(others) || !others.length) return false;
  const mineNeighbors = Array.isArray(record.neighbors)
    ? new Set(record.neighbors)
    : null;
  for (const other of others) {
    if (!other) continue;
    if (other.bucket === record.bucket) return true;
    if (Array.isArray(other.neighbors) && other.neighbors.includes(record.bucket)) {
      return true;
    }
    if (mineNeighbors && mineNeighbors.has(other.bucket)) return true;
  }
  return false;
}

function bucketsAreSeparated(a, b) {
  if (a.bucket === b.bucket) return false;
  if (Array.isArray(a.neighbors) && a.neighbors.includes(b.bucket)) return false;
  if (Array.isArray(b.neighbors) && b.neighbors.includes(a.bucket)) return false;
  return true;
}

export function bucketDiscoveries(mine, theirs, matches) {
  const otherTags = new Set(theirs.map((p) => p.category));
  const interests = categories.filter(
    (c) => otherTags.has(c) && mine.some((p) => p.category === c),
  );
  const own = new Map(mine.map((p) => [p.id, p]));
  const ordered = matches
    .slice()
    .sort((a, b) => own.get(a.mine).time - own.get(b.mine).time);
  const paths = [];
  const earliest = new Map();

  for (const match of ordered) {
    const point = own.get(match.mine);
    if (!point) continue;
    if (earliest.get(point.bucket) <= match.otherTime) continue;
    earliest.set(point.bucket, match.otherTime);

    let best = [];
    for (const prior of paths) {
      const tail = prior.at(-1);
      const tailPoint = own.get(tail.mine);
      if (
        !tailPoint ||
        tail.otherTime >= match.otherTime ||
        tailPoint.time >= point.time ||
        prior.length <= best.length
      ) {
        continue;
      }
      if (prior.every((p) => bucketsAreSeparated(own.get(p.mine), point))) {
        best = prior;
      }
    }

    const next = [...best, match];
    if (next.length === 3) {
      return { interests, route: next.map((p) => p.mine) };
    }
    paths.push(next);
    if (paths.length > 256) paths.shift();
  }

  return { interests, route: [] };
}

export function buildInviteLink({
  server,
  id,
  protocol = "v1",
  bucketMode,
  salt,
}) {
  const params = new URLSearchParams();
  params.set("server", server);
  params.set("code", id);
  if (protocol === "v2") {
    params.set("protocol", "v2");
    if (bucketMode) params.set("bucketMode", normalizeBucketMode(bucketMode));
  }
  const fragment = salt ? "#salt=" + encodeURIComponent(salt) : "";
  return `paths-in-common://compare?${params.toString()}${fragment}`;
}

export function parseInviteLink(input) {
  const trimmed = String(input ?? "").trim();
  if (/^[a-f0-9]{24}$/.test(trimmed)) {
    return { code: trimmed };
  }
  let url;
  try {
    url = new URL(trimmed);
  } catch {
    return { code: trimmed };
  }
  const code = url.searchParams.get("code") || "";
  const server = url.searchParams.get("server") || undefined;
  const protocolRaw = url.searchParams.get("protocol");
  const protocol =
    protocolRaw === "v2" ? "v2" : protocolRaw === "v1" ? "v1" : undefined;
  const bucketModeRaw = url.searchParams.get("bucketMode");
  const bucketMode = bucketModeRaw ? normalizeBucketMode(bucketModeRaw) : undefined;
  const hash = url.hash.startsWith("#") ? url.hash.slice(1) : url.hash;
  const hashParams = new URLSearchParams(hash);
  const salt = hashParams.get("salt") || undefined;
  return { server, code, protocol, bucketMode, salt };
}
