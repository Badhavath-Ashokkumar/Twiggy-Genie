import { createHash, randomUUID } from 'node:crypto';
import type { Db, Query } from '../db.ts';
import { config } from '../config.ts';
import { AppError } from '../errors.ts';
import { normalizeAllergens, safetyRules, unsafeReason } from '../domain/dietary.ts';
import { distanceKm, etaMinutes, isOpen } from '../domain/delivery.ts';
import { safeName } from '../domain/sanitize.ts';
import type { Constraints, Diet, User } from '../domain/types.ts';
import type { Catalog } from './catalog.ts';

export interface CartState {
  restaurantId: string;
  items: { dishId: string; quantity: number }[];
  constraints: { diets: Diet[]; excludeAllergens: string[]; maxTotal: number | null };
}

/** Constraints accumulate on the cart, so a later call cannot silently drop an earlier "no peanuts". */
function merge(old: CartState['constraints'] | undefined, c: Constraints): CartState['constraints'] {
  return {
    diets: [...new Set([...(old?.diets ?? []), ...(c.diet ? [c.diet] : [])])],
    excludeAllergens: normalizeAllergens([...(old?.excludeAllergens ?? []), ...(c.excludeAllergens ?? [])]),
    maxTotal: c.maxTotal ?? old?.maxTotal ?? null,
  };
}

export class Carts {
  constructor(private db: Db, private catalog: Catalog) {}

  async load(userId: string, q: Query = this.db.query): Promise<CartState | null> {
    const [row] = await q('SELECT * FROM carts WHERE user_id = $1', [userId]);
    return row ? { restaurantId: row.restaurant_id, items: JSON.parse(row.items), constraints: JSON.parse(row.constraints) } : null;
  }

  private async save(userId: string, cart: CartState): Promise<void> {
    if (!cart.items.length) {
      await this.clear(userId);
      return;
    }
    await this.db.query(
      `INSERT INTO carts VALUES ($1,$2,$3,$4) ON CONFLICT (user_id)
       DO UPDATE SET restaurant_id = $2, items = $3, constraints = $4`,
      [userId, cart.restaurantId, JSON.stringify(cart.items), JSON.stringify(cart.constraints)],
    );
  }

  async clear(userId: string, q: Query = this.db.query): Promise<void> {
    await q('DELETE FROM carts WHERE user_id = $1', [userId]);
  }

  /**
   * Re-checks every rule against the current profile and catalogue. Used when
   * adding, previewing and placing, so no single path can skip a guardrail.
   */
  validate(user: User, cart: CartState) {
    const restaurant = this.catalog.restaurantFor(user, cart.restaurantId);
    if (!isOpen(restaurant)) throw new AppError('RESTAURANT_CLOSED', `${safeName(restaurant.name)} is closed right now.`);
    const { diets, excludeAllergens, maxTotal } = cart.constraints;
    const rules = safetyRules(user, { excludeAllergens });
    rules.diets.push(...diets);
    let total = 0, prep = 0;
    const lines = cart.items.map(({ dishId, quantity }) => {
      const dish = this.catalog.dishes.get(dishId);
      if (!dish || dish.restaurantId !== restaurant.id) throw new AppError('NOT_FOUND', `Dish ${dishId} is not on this menu.`, 404);
      if (!dish.available) throw new AppError('UNAVAILABLE', `${safeName(dish.name)} is unavailable.`);
      const bad = unsafeReason(dish, rules);
      if (bad) throw new AppError(bad.code, safeName(bad.message));
      total += dish.price * quantity;
      prep = Math.max(prep, dish.prepMinutes);
      return { dish_id: dish.id, name: safeName(dish.name), quantity, unit_price: dish.price, line_total: dish.price * quantity };
    });
    const limit = maxTotal ?? user.budget;
    if (total > limit) {
      throw new AppError('OVER_BUDGET', `Total ₹${total} is above the ₹${limit} budget. Only pass max_total with a higher value if the user explicitly agreed to it.`);
    }
    const eta = etaMinutes(prep, distanceKm(this.catalog.location(user), restaurant));
    return { restaurant_id: restaurant.id, restaurant_name: safeName(restaurant.name), items: lines, total, eta_minutes: eta, budget_limit: limit };
  }

  async view(user: User) {
    const cart = await this.load(user.id);
    if (!cart) return { empty: true, items: [], total: 0 };
    try {
      return { empty: false, ...this.validate(user, cart) };
    } catch (e) {
      if (!(e instanceof AppError)) throw e;
      // Still show the contents, so the user can fix the problem.
      const items = cart.items.map(({ dishId, quantity }) => {
        const d = this.catalog.dishes.get(dishId)!;
        return { dish_id: d.id, name: safeName(d.name), quantity, unit_price: d.price, line_total: d.price * quantity };
      });
      return { empty: false, restaurant_id: cart.restaurantId, items, total: items.reduce((s, i) => s + i.line_total, 0), problem: e.message };
    }
  }

  async add(user: User, dishId: string, quantity: number, c: Constraints, replaceCart: boolean) {
    const dish = this.catalog.dishes.get(dishId);
    if (!dish) throw new AppError('NOT_FOUND', `No dish with id ${dishId}.`, 404);
    let cart = await this.load(user.id);
    if (cart && cart.restaurantId !== dish.restaurantId) {
      if (!replaceCart) throw new AppError('DIFFERENT_RESTAURANT', 'The cart holds another restaurant. Ask the user, then pass replace_cart: true.');
      cart = { restaurantId: dish.restaurantId, items: [], constraints: cart.constraints };
    }
    cart ??= { restaurantId: dish.restaurantId, items: [], constraints: merge(undefined, {}) };
    cart.constraints = merge(cart.constraints, c);
    const line = cart.items.find((i) => i.dishId === dishId);
    if (line) line.quantity += quantity;
    else cart.items.push({ dishId, quantity });
    if (cart.items.some((i) => i.quantity > 20)) throw new AppError('QUANTITY_LIMIT', 'At most 20 of one dish.');
    this.validate(user, cart);
    await this.save(user.id, cart);
    return this.view(user);
  }

  /** Sets an exact quantity (0 removes). Removing is always allowed, even from an invalid cart. */
  async setQuantity(user: User, dishId: string, quantity: number, c: Constraints) {
    const cart = await this.load(user.id);
    const line = cart?.items.find((i) => i.dishId === dishId);
    if (!cart || !line) throw new AppError('NOT_IN_CART', 'That dish is not in the cart.');
    const increasing = quantity > line.quantity;
    line.quantity = quantity;
    cart.items = cart.items.filter((i) => i.quantity > 0);
    cart.constraints = merge(cart.constraints, c);
    if (increasing) this.validate(user, cart);
    await this.save(user.id, cart);
    return this.view(user);
  }

  hash(user: User, cart: CartState): string {
    const prices = cart.items.map((i) => [i.dishId, i.quantity, this.catalog.dishes.get(i.dishId)?.price]).sort();
    return createHash('sha256').update(JSON.stringify([cart.restaurantId, prices, cart.constraints, user.address, user.city])).digest('hex');
  }

  async preview(user: User, c: Constraints) {
    const cart = await this.load(user.id);
    if (!cart) throw new AppError('EMPTY_CART', 'The cart is empty.');
    cart.constraints = merge(cart.constraints, c);
    const summary = this.validate(user, cart);
    await this.save(user.id, cart);
    const id = `cnf_${randomUUID()}`;
    const expiresAt = Date.now() + config.confirmationTtlMs;
    // A new preview replaces older ones, so only the latest one can place an order.
    await this.db.query('DELETE FROM confirmations WHERE user_id = $1 AND used_at IS NULL', [user.id]);
    await this.db.query('INSERT INTO confirmations VALUES ($1,$2,$3,$4,$5,NULL)', [id, user.id, this.hash(user, cart), summary.total, expiresAt]);
    const highValue = summary.total > config.highValueLimit;
    return {
      confirmation_id: id, expires_at: new Date(expiresAt).toISOString(), delivery_address: user.address, ...summary,
      requires_high_value_confirmation: highValue,
      next_step: highValue
        ? `Show this to the user. The total is above ₹${config.highValueLimit}: ask them to confirm, then ask a second time, before calling place_order with confirm_high_value: true.`
        : 'Show this to the user and call place_order only after they say yes.',
    };
  }
}
