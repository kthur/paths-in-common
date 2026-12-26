import type { Photo } from "./library";

export type VaultYearStat = {
  year: string;
  count: number;
  located: number;
  places: number;
};

export function filterVaultByYear(photos: Photo[], year: string): Photo[];
export function sampleYearAlbum(photos: Photo[], limit?: number): Photo[];
export function computeVaultYearStats(photos: Photo[]): VaultYearStat[];
