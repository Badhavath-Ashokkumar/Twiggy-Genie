import type { Db } from '../db.ts';
import { loadCatalog } from '../data/load.ts';
import { config } from '../config.ts';
import { AppError } from '../errors.ts';
import { safetyRules, unsafeReason } from '../domain/dietary.ts';
import { distanceKm, etaMinutes, isOpen, type Point } from '../domain/delivery.ts';
import { safeName } from '../domain/sanitize.ts';
import type { Constraints, Dish, Restaurant, User } from '../domain/types.ts';

export interface SearchFilters {
  query?: string; cuisine?: string; vegOnly?: boolean; maxPrice?: number; minRating?: number;
  maxEtaMinutes?: number; minSpice?: number; maxSpice?: number; limit?: number;
}

/** The catalogue is read-only, so it is seeded into the database once and cached in memory. */
export class Catalog {
  restaurants = new Map<string, Restaurant>();
  dishes = new Map<string, Dish>();
  private menus = new Map<string, Dish[]>();

  async init(db: Db): Promise<void> {
    const [{ n }] = await db.query<{ n: string }>('SELECT COUNT(*) AS n FROM restaurants');
    if (Number(n) === 0) {
      const data = loadCatalog(config.datasetDir);
      if (data.synthetic) console.warn(`No dataset in "${config.datasetDir}": seeding stand-in data.`);
      await db.tx(async (q) => {
        for (const r of data.restaurants) await q('INSERT INTO restaurants VALUES ($1,$2,$3)', [r.id, r.city, JSON.stringify(r)]);
        for (const d of data.dishes) await q('INSERT INTO dishes VALUES ($1,$2,$3)', [d.id, d.restaurantId, JSON.stringify(d)]);
      });
    }
    for (const row of await db.query('SELECT data FROM restaurants ORDER BY id')) {
      const r: Restaurant = JSON.parse(row.data);
      this.restaurants.set(r.id, r);
      this.menus.set(r.id, []);
    }
    for (const row of await db.query('SELECT data FROM dishes ORDER BY id')) {
      const d: Dish = JSON.parse(row.data);
      this.dishes.set(d.id, d);
      this.menus.get(d.restaurantId)?.push(d);
    }
  }

  cities(): string[] {
    return [...new Set([...this.restaurants.values()].map((r) => r.city))].sort();
  }

  /** The user's own coordinates, or the centre of their city's restaurants. */
  location(user: User): Point {
    if (user.lat !== null && user.lng !== null) return { lat: user.lat, lng: user.lng };
    const all = this.inCity(user.city);
    if (!all.length) return { lat: 0, lng: 0 };
    return { lat: all.reduce((s, r) => s + r.lat, 0) / all.length, lng: all.reduce((s, r) => s + r.lng, 0) / all.length };
  }

  inCity(city: string): Restaurant[] {
    return [...this.restaurants.values()].filter((r) => r.city.toLowerCase() === city.toLowerCase());
  }

  restaurantFor(user: User, id: string): Restaurant {
    const r = this.restaurants.get(id);
    if (!r) throw new AppError('NOT_FOUND', `No restaurant with id ${id}.`, 404);
    if (r.city.toLowerCase() !== user.city.toLowerCase()) throw new AppError('OUT_OF_AREA', `${safeName(r.name)} does not deliver to ${user.city}.`);
    return r;
  }

  dishView(d: Dish) {
    return {
      dish_id: d.id, name: safeName(d.name), price: d.price, type: d.type, jain: d.jain, spice: d.spice,
      allergens: d.allergens ?? ['unknown'], prep_minutes: d.prepMinutes, rating: d.rating,
    };
  }

  private restaurantView(user: User, r: Restaurant) {
    return {
      restaurant_id: r.id, name: safeName(r.name), area: safeName(r.area || r.city), rating: r.rating,
      open: isOpen(r), distance_km: Math.round(distanceKm(this.location(user), r) * 10) / 10,
    };
  }

  /** Only dishes that are safe for the user are ever returned from search. */
  search(user: User, f: SearchFilters, c: Constraints = {}) {
    const rules = safetyRules(user, c);
    const here = this.location(user);
    const words = (f.query ?? '').toLowerCase().split(/\s+/).filter(Boolean);
    const cuisine = f.cuisine?.toLowerCase();
    const hits: { dish: Dish; r: Restaurant; eta: number; score: number }[] = [];
    for (const r of this.inCity(user.city)) {
      if (!isOpen(r) || (f.minRating && r.rating < f.minRating)) continue;
      const km = distanceKm(here, r);
      for (const dish of this.menus.get(r.id) ?? []) {
        const eta = etaMinutes(dish.prepMinutes, km);
        if (!dish.available || unsafeReason(dish, rules)) continue;
        if (f.vegOnly && dish.type !== 'veg') continue;
        if (f.maxPrice !== undefined && dish.price > f.maxPrice) continue;
        if (f.maxEtaMinutes !== undefined && eta > f.maxEtaMinutes) continue;
        if (f.minSpice !== undefined && dish.spice < f.minSpice) continue;
        if (f.maxSpice !== undefined && dish.spice > f.maxSpice) continue;
        const text = `${dish.name} ${dish.cuisine} ${r.cuisines.join(' ')} ${r.name}`.toLowerCase();
        if (cuisine && !`${dish.cuisine} ${r.cuisines.join(' ')}`.toLowerCase().includes(cuisine)) continue;
        const matched = words.filter((w) => text.includes(w)).length;
        if (words.length && !matched) continue;
        hits.push({ dish, r, eta, score: matched * 10 + dish.rating + r.rating - eta / 30 });
      }
    }
    hits.sort((a, b) => b.score - a.score || a.dish.price - b.dish.price);
    // At most three dishes per restaurant, so results offer a real choice.
    const perRestaurant = new Map<string, number>();
    const results = [];
    for (const h of hits) {
      const count = perRestaurant.get(h.r.id) ?? 0;
      if (count >= 3) continue;
      perRestaurant.set(h.r.id, count + 1);
      results.push({ ...this.dishView(h.dish), eta_minutes: h.eta, restaurant: this.restaurantView(user, h.r) });
      if (results.length >= (f.limit ?? 10)) break;
    }
    return { results, total_matches: hits.length };
  }

  menu(user: User, restaurantId: string, c: Constraints = {}) {
    const r = this.restaurantFor(user, restaurantId);
    const rules = safetyRules(user, c);
    const all = this.menus.get(r.id) ?? [];
    const safe = all.filter((d) => d.available && !unsafeReason(d, rules));
    return {
      restaurant: this.restaurantView(user, r),
      dishes: safe.map((d) => this.dishView(d)),
      hidden_as_unsafe_or_unavailable: all.length - safe.length,
    };
  }
}
