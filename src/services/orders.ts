import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import type { Db } from '../db.ts';
import { config } from '../config.ts';
import { AppError } from '../errors.ts';
import type { User } from '../domain/types.ts';
import type { Carts } from './cart.ts';

export const LIFECYCLE = ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'] as const;

function view(row: any) {
  return {
    order_id: row.id, status: row.status as string, restaurant_name: row.restaurant_name, items: JSON.parse(row.items) as any[],
    total: row.total, eta_minutes: row.eta_minutes, address: row.address, placed_at: new Date(Number(row.placed_at)).toISOString(),
  };
}

export class Orders {
  readonly events = new EventEmitter().setMaxListeners(0);
  constructor(private db: Db, private carts: Carts) {}

  /** The only way an order is created: it consumes a live confirmation for an unchanged cart. */
  async place(user: User, confirmationId: string, confirmHighValue: boolean) {
    const id = `ord_${randomUUID().slice(0, 12)}`;
    const order = await this.db.tx(async (q) => {
      // Single UPDATE, so two concurrent calls cannot both use one confirmation.
      const [conf] = await q(
        'UPDATE confirmations SET used_at = $3 WHERE id = $1 AND user_id = $2 AND used_at IS NULL AND expires_at > $3 RETURNING *',
        [confirmationId, user.id, Date.now()],
      );
      if (!conf) throw new AppError('INVALID_CONFIRMATION', 'Confirmation id is missing, expired or already used. Call preview_order again.');
      const cart = await this.carts.load(user.id, q);
      if (!cart || this.carts.hash(user, cart) !== conf.cart_hash) {
        throw new AppError('CART_CHANGED', 'The cart or address changed after the preview. Call preview_order again.');
      }
      const s = this.carts.validate(user, cart);
      if (s.total > config.highValueLimit && !confirmHighValue) {
        // Throwing rolls back, so the confirmation stays usable once the user has agreed.
        throw new AppError('HIGH_VALUE_CONFIRMATION_REQUIRED', `Total ₹${s.total} is above ₹${config.highValueLimit}. Ask the user again, then pass confirm_high_value: true.`);
      }
      const [row] = await q('INSERT INTO orders VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *', [
        id, user.id, s.restaurant_id, s.restaurant_name, JSON.stringify(s.items), s.total, user.address, s.eta_minutes, 'PLACED', Date.now(),
      ]);
      await this.carts.clear(user.id, q);
      return view(row);
    });
    this.events.emit(user.id, order);
    return order;
  }

  /** The simulator: status follows elapsed time, and only ever moves forward. */
  async advance(now = Date.now()): Promise<void> {
    for (let step = 1; step < LIFECYCLE.length; step++) {
      const rows = await this.db.query(
        'UPDATE orders SET status = $1 WHERE status = $2 AND placed_at <= $3 RETURNING *',
        [LIFECYCLE[step], LIFECYCLE[step - 1], now - step * config.orderStepMs],
      );
      for (const row of rows) this.events.emit(row.user_id, view(row));
    }
  }

  async list(user: User, limit = 10) {
    await this.advance();
    const rows = await this.db.query('SELECT * FROM orders WHERE user_id = $1 ORDER BY placed_at DESC LIMIT $2', [user.id, limit]);
    return rows.map(view);
  }

  async track(user: User, orderId?: string) {
    await this.advance();
    const [row] = orderId
      ? await this.db.query('SELECT * FROM orders WHERE id = $1 AND user_id = $2', [orderId, user.id])
      : await this.db.query('SELECT * FROM orders WHERE user_id = $1 ORDER BY placed_at DESC LIMIT 1', [user.id]);
    if (!row) throw new AppError('NOT_FOUND', 'No such order.', 404);
    return view(row);
  }

  async cancel(user: User, orderId: string) {
    await this.advance();
    const [row] = await this.db.query(
      `UPDATE orders SET status = 'CANCELLED' WHERE id = $1 AND user_id = $2 AND status IN ('PLACED','ACCEPTED') RETURNING *`,
      [orderId, user.id],
    );
    if (!row) {
      const order = await this.track(user, orderId);
      throw new AppError('CANNOT_CANCEL', `An order that is ${order.status} cannot be cancelled.`);
    }
    this.events.emit(user.id, view(row));
    return view(row);
  }
}
