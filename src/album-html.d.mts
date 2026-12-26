import type { Photo } from "./library";

export type AlbumHtmlEntry = {
  photo: Photo;
  myImage?: string;
  otherDay?: string;
  otherTime?: number;
  otherImage?: string;
  gapLabel?: string;
};

export type AlbumHtmlOptions = {
  title?: string;
  maxEntries?: number;
};

export function albumHtml(
  entries: AlbumHtmlEntry[],
  message?: string,
  options?: AlbumHtmlOptions,
): string;
