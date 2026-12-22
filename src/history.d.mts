import type { Photo } from "./library";
export function nearestTime(photos: Photo[], fraction: number): number;
export function summary(photos: Photo[]): {
  days: number;
  located: number;
  meters: number;
  peak: number;
  years: { year: string; count: number; first: number }[];
};
