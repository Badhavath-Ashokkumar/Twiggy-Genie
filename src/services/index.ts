import { openDb, type Db } from '../db.ts';
import { Auth } from './auth.ts';
import { Carts } from './cart.ts';
import { Catalog } from './catalog.ts';
import { Orders } from './orders.ts';

export interface Services { db: Db; auth: Auth; catalog: Catalog; carts: Carts; orders: Orders }

export async function createServices(): Promise<Services> {
  const db = await openDb();
  const catalog = new Catalog();
  await catalog.init(db);
  const carts = new Carts(db, catalog);
  return { db, catalog, carts, auth: new Auth(db), orders: new Orders(db, carts) };
}
