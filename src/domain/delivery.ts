import { config } from '../config.ts';
import type { Restaurant } from './types.ts';

export interface Point { lat: number; lng: number }

export function distanceKm(a: Point, b: Point): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(h));
}

/** ETA = preparation time + distance-based travel time. */
export const etaMinutes = (prepMinutes: number, km: number): number =>
  Math.ceil(prepMinutes + (km / config.travelKmPerHour) * 60);

const toMinutes = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + (m || 0);
};

/** Opening hours are in India time; a closing time before the opening time means past midnight. */
export function isOpen(r: Restaurant, now = new Date()): boolean {
  if (!r.isOpen) return false;
  if (!r.opensAt || !r.closesAt) return true;
  const ist = new Date(now.getTime() + 330 * 60_000);
  const t = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  const open = toMinutes(r.opensAt), close = toMinutes(r.closesAt);
  if (open === close) return true;
  return open < close ? t >= open && t < close : t >= open || t < close;
}
