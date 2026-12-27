// The only file that knows the dataset's field names. Accepts common spellings.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { normalizeAllergens } from '../domain/dietary.ts';
import type { Dish, DishType, Restaurant } from '../domain/types.ts';
import { syntheticCatalog } from './synthetic.ts';

type Row = Record<string, any>;

function pick(row: Row, ...keys: string[]): any {
  for (const k of keys) if (row[k] !== undefined && row[k] !== null && row[k] !== '') return row[k];
  return undefined;
}
const bool = (v: unknown, fallback: boolean) =>
  v === undefined ? fallback : ['true', '1', 'yes', 'y'].includes(String(v).toLowerCase());
const list = (v: unknown): string[] =>
  Array.isArray(v) ? v.map(String) : String(v ?? '').split(/[,;|]/).map((s) => s.trim()).filter(Boolean);

function required(row: Row, what: string, ...keys: string[]): any {
  const v = pick(row, ...keys);
  if (v === undefined) throw new Error(`Dataset ${what} is missing ${keys[0]}; fields are: ${Object.keys(row).join(', ')}`);
  return v;
}

export function toRestaurant(r: Row): Restaurant {
  const loc = typeof r.location === 'object' && r.location ? r.location : {};
  const flat = { ...loc, ...r };
  return {
    id: String(required(flat, 'restaurant', 'restaurant_id', 'id')),
    name: String(required(flat, 'restaurant', 'name', 'restaurant_name')),
    city: String(required(flat, 'restaurant', 'city')),
    area: String(pick(flat, 'area', 'locality', 'neighbourhood', 'neighborhood') ?? ''),
    cuisines: list(pick(flat, 'cuisines', 'cuisine')),
    rating: Number(pick(flat, 'rating', 'avg_rating') ?? 0),
    lat: Number(required(flat, 'restaurant', 'lat', 'latitude')),
    lng: Number(required(flat, 'restaurant', 'lng', 'lon', 'longitude')),
    opensAt: pick(flat, 'opens_at', 'open_time', 'opening_time') ?? null,
    closesAt: pick(flat, 'closes_at', 'close_time', 'closing_time') ?? null,
    isOpen: bool(pick(flat, 'is_open', 'open'), true),
    description: String(pick(flat, 'description', 'about') ?? ''),
  };
}

function dishType(r: Row): DishType {
  const raw = String(pick(r, 'veg_type', 'diet_type', 'food_type', 'veg_or_nonveg', 'type', 'category_type') ?? '').toLowerCase().replace(/[^a-z]/g, '');
  if (raw.startsWith('non')) return 'nonveg';
  if (raw.startsWith('egg')) return 'egg';
  if (raw.startsWith('veg')) return 'veg';
  const veg = pick(r, 'is_veg', 'veg', 'vegetarian');
  if (veg === undefined) throw new Error(`Dataset dish has no veg/non-veg field; fields are: ${Object.keys(r).join(', ')}`);
  if (/^(non|egg)/i.test(String(veg))) return /^egg/i.test(String(veg)) ? 'egg' : 'nonveg';
  return String(veg).toLowerCase() === 'veg' || bool(veg, false) ? 'veg' : 'nonveg';
}

const SPICE: Record<string, number> = { none: 0, 'not spicy': 0, mild: 1, low: 1, medium: 2, high: 3, hot: 3, spicy: 3 };

export function toDish(r: Row): Dish {
  const spice = pick(r, 'spice_level', 'spice', 'spiciness') ?? 0;
  const allergens = r.allergens ?? r.allergen;
  const type = dishType(r);
  const found = allergens === undefined || allergens === null ? null : normalizeAllergens(list(allergens));
  return {
    id: String(required(r, 'dish', 'dish_id', 'item_id', 'id')),
    restaurantId: String(required(r, 'dish', 'restaurant_id')),
    name: String(required(r, 'dish', 'name', 'dish_name', 'item_name')),
    cuisine: String(pick(r, 'cuisine') ?? ''),
    type: type === 'veg' && found?.includes('egg') ? 'egg' : type,
    jain: bool(pick(r, 'is_jain', 'jain_friendly', 'jain'), false),
    spice: Number.isFinite(Number(spice)) ? Number(spice) : (SPICE[String(spice).toLowerCase()] ?? 0),
    allergens: found,
    price: Number(required(r, 'dish', 'price', 'price_inr', 'price_rs')),
    prepMinutes: Number(pick(r, 'prep_time_min', 'prep_time', 'prep_minutes', 'prep_time_mins', 'prep_time_minutes') ?? 20),
    rating: Number(pick(r, 'rating', 'avg_rating') ?? 0),
    available: bool(pick(r, 'available', 'is_available', 'in_stock'), true),
  };
}

function findFile(dir: string, pattern: RegExp): string | undefined {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, e.name);
    if (e.isDirectory()) {
      const hit = findFile(path, pattern);
      if (hit) return hit;
    } else if (pattern.test(e.name)) return path;
  }
}

export function loadCatalog(dir: string): { restaurants: Restaurant[]; dishes: Dish[]; synthetic: boolean } {
  const rFile = existsSync(dir) ? findFile(dir, /^restaurants.*\.json$/i) : undefined;
  const dFile = existsSync(dir) ? findFile(dir, /^(dishes|menu).*\.json$/i) : undefined;
  if (rFile && dFile) {
    const read = (f: string, key: string): Row[] => {
      const json = JSON.parse(readFileSync(f, 'utf8'));
      return Array.isArray(json) ? json : json[key];
    };
    return { restaurants: read(rFile, 'restaurants').map(toRestaurant), dishes: read(dFile, 'dishes').map(toDish), synthetic: false };
  }
  const s = syntheticCatalog();
  return { restaurants: s.restaurants.map(toRestaurant), dishes: s.dishes.map(toDish), synthetic: true };
}
