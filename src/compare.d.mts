import type { Photo, Point } from "./library";

export type CompareFilter = "all" | "day" | "hour";

export type CompareRecord = {
  id: string;
  time: number;
  day: string;
  latitude: number;
  longitude: number;
  place?: string;
  category?: string;
};

export type Match = {
  mine: string;
  other: string;
  otherDay: string;
  otherTime: number;
  samePlace: boolean;
};

export type TimeGap = {
  label: string;
  years: number;
  days: number;
  minutes: number;
  sameDay: boolean;
  sameMoment: boolean;
};

export type PlaceGroup = {
  id: string;
  title: string;
  samePlace: boolean;
  center?: Point;
  count: number;
  matches: Match[];
  firstMineTime: number;
  lastMineTime: number;
  representative: Match;
  narrative: string;
};

export type MinePhotoLike =
  | Photo
  | {
      id: string;
      time: number;
      day: string;
      title?: string;
      place?: string;
      point?: Point;
      latitude?: number;
      longitude?: number;
    };

export function distanceMeters(a: Point, b: Point): number;

export function compare(
  mine: CompareRecord[],
  theirs: CompareRecord[],
  filter?: CompareFilter,
): Match[];

export function describeTimeGap(
  mineTime: number,
  otherTime: number,
  mineDay?: string,
  otherDay?: string,
): TimeGap;

export function describePlaceComparison(
  group?: Partial<PlaceGroup> | null,
  minePhoto?: MinePhotoLike | null,
  match?: Match | null,
): string;

export function groupMatchesByPlace(
  matches: Match[],
  minePhotos: MinePhotoLike[],
  radiusMeters?: number,
): PlaceGroup[];
