import type { Point } from "./library";
export type Visit = { start: number; end: number; point: Point };
export function parseVisits(data: unknown): Visit[];
