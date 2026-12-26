export type PrivacyMode = "exact" | "approx_100m" | "approx_1km";

export type BucketMode = "geohash" | "grid" | "blinded";

export type LatLon = { latitude: number; longitude: number };

export type PrivacyRecord = {
  id: string;
  time: number;
  day: string;
  latitude: number;
  longitude: number;
  place?: string;
  category?: string;
};

export type BucketedRecord = {
  id: string;
  time: number;
  day: string;
  bucket: string;
  neighbors: string[];
  place?: string;
  placeToken?: string;
  category?: string;
};

export type BucketMatch = {
  mine: string;
  other: string;
  otherDay: string;
  otherTime: number;
  samePlace: boolean;
  bucket: string;
};

export type InviteLinkParts = {
  server?: string;
  code: string;
  protocol?: "v1" | "v2";
  bucketMode?: BucketMode;
  salt?: string;
};

export function normalizePrivacyMode(mode?: string): PrivacyMode;
export function normalizeBucketMode(mode?: string): BucketMode;
export function hmacSha256Hex(key: string, message: string): string;
export function blindToken(
  salt: string,
  namespace: string,
  value: string,
  hexLength?: number,
): string;
export function generateRoomSalt(byteLength?: number): string;
export function minimizePoint(point: LatLon, mode?: PrivacyMode): LatLon;
export function minimizeRecords<T extends LatLon>(records: T[], mode?: PrivacyMode): T[];
export function encodeGeohash(
  latitude: number,
  longitude: number,
  precision?: number,
): string;
export function geohashNeighbors(hash: string): string[];
export function gridBucketId(
  latitude: number,
  longitude: number,
  cellMeters?: number,
): string;
export function prepareBucketedRecords<T extends PrivacyRecord>(
  records: T[],
  options?: { precision?: number; mode?: "geohash" | "grid"; cellMeters?: number },
): BucketedRecord[];
export function prepareBlindedBucketedRecords<T extends PrivacyRecord>(
  records: T[],
  salt: string,
  options?: {
    precision?: number;
    mode?: "geohash" | "grid";
    cellMeters?: number;
    tokenLength?: number;
    includeCategory?: boolean;
  },
): BucketedRecord[];
export function bucketCompare(
  mine: Pick<BucketedRecord, "id" | "time" | "day" | "bucket" | "place" | "placeToken">[],
  theirs: Pick<
    BucketedRecord,
    "id" | "time" | "day" | "bucket" | "neighbors" | "place" | "placeToken"
  >[],
  filter?: "all" | "day" | "hour",
): BucketMatch[];
export function bucketRecordsOverlap(
  record: Pick<BucketedRecord, "bucket">,
  others: Pick<BucketedRecord, "bucket" | "neighbors">[],
): boolean;
export function bucketDiscoveries(
  mine: Pick<BucketedRecord, "id" | "time" | "bucket" | "neighbors" | "category">[],
  theirs: Pick<BucketedRecord, "category">[],
  matches: Pick<BucketMatch, "mine" | "otherTime">[],
): { interests: string[]; route: string[] };
export function buildInviteLink(params: {
  server: string;
  id: string;
  protocol?: "v1" | "v2";
  bucketMode?: BucketMode;
  salt?: string;
}): string;
export function parseInviteLink(input: string): InviteLinkParts;
