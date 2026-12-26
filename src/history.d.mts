import type { Photo } from "./library";

export type RoutePoint = {
  i: number;
  lat: number;
  lon: number;
  time: number;
};

export type RouteSegment = {
  day: string;
  points: RoutePoint[];
};

export type DayStart = {
  day: string;
  first: number;
  count: number;
  located: number;
};

export function nearestTime(photos: Photo[], fraction: number): number;
export function summary(photos: Photo[]): {
  days: number;
  located: number;
  meters: number;
  peak: number;
  years: { year: string; count: number; first: number }[];
};
export function buildRouteSegments(
  photos: Photo[],
  options?: { maxGapMs?: number },
): RouteSegment[];
export function dayStarts(photos: Photo[]): DayStart[];
