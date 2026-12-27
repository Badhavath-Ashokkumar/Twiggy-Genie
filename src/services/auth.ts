import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { z } from 'zod';
import type { Db } from '../db.ts';
import { AppError } from '../errors.ts';
import { normalizeAllergens } from '../domain/dietary.ts';
import type { User } from '../domain/types.ts';

const derive = promisify(scrypt) as (pw: string, salt: Buffer, len: number) => Promise<Buffer>;
const TOKEN_TTL_MS = 30 * 24 * 3600_000;
const sha = (s: string) => createHash('sha256').update(s).digest('hex');

export const ProfileInput = z.object({
  name: z.string().trim().min(1).max(60),
  address: z.string().trim().min(3).max(200),
  city: z.string().trim().min(2).max(40),
  lat: z.number().min(-90).max(90).nullish(),
  lng: z.number().min(-180).max(180).nullish(),
  diet: z.enum(['veg', 'jain', 'eggetarian', 'nonveg']),
  allergens: z.array(z.string().max(40)).max(20),
  budget: z.number().int().positive().max(100_000),
});
export const Credentials = z.object({ email: z.email().max(120).toLowerCase(), password: z.string().min(8).max(100) });

function toUser(row: any): User {
  return {
    id: row.id, email: row.email, name: row.name, address: row.address, city: row.city, lat: row.lat, lng: row.lng,
    diet: row.diet, allergens: JSON.parse(row.allergens), budget: row.budget,
  };
}

export class Auth {
  constructor(private db: Db) {}

  private async insert(p: z.infer<typeof ProfileInput>, email: string | null, hash: string | null): Promise<string> {
    const id = randomUUID();
    await this.db.query('INSERT INTO users VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)', [
      id, email, hash, p.name, p.address, p.city, p.lat ?? null, p.lng ?? null, p.diet,
      JSON.stringify(normalizeAllergens(p.allergens)), p.budget,
    ]);
    return id;
  }

  async issueToken(userId: string): Promise<string> {
    const token = `tw_${randomBytes(32).toString('base64url')}`;
    await this.db.query('INSERT INTO tokens VALUES ($1,$2,$3)', [sha(token), userId, Date.now() + TOKEN_TTL_MS]);
    return token;
  }

  async signup(creds: z.infer<typeof Credentials>, profile: z.infer<typeof ProfileInput>) {
    const salt = randomBytes(16);
    const hash = `${salt.toString('hex')}:${(await derive(creds.password, salt, 64)).toString('hex')}`;
    const existing = await this.db.query('SELECT 1 FROM users WHERE email = $1', [creds.email]);
    if (existing.length) throw new AppError('EMAIL_TAKEN', 'That email is already registered.', 409);
    return this.issueToken(await this.insert(profile, creds.email, hash));
  }

  async login(creds: z.infer<typeof Credentials>) {
    const [row] = await this.db.query('SELECT id, password_hash FROM users WHERE email = $1', [creds.email]);
    const [salt, expected] = (row?.password_hash ?? '00:00').split(':');
    const actual = await derive(creds.password, Buffer.from(salt, 'hex'), 64);
    const want = Buffer.from(expected, 'hex');
    if (!row || want.length !== actual.length || !timingSafeEqual(want, actual)) {
      throw new AppError('BAD_CREDENTIALS', 'Wrong email or password.', 401);
    }
    return this.issueToken(row.id);
  }

  /** A passwordless throwaway user for automated tests. */
  async createEvalUser(profile: z.infer<typeof ProfileInput>) {
    return this.issueToken(await this.insert(profile, null, null));
  }

  async userForToken(header: string | undefined): Promise<User> {
    const token = header?.match(/^Bearer\s+(\S+)$/i)?.[1];
    if (token) {
      const [row] = await this.db.query(
        'SELECT u.* FROM tokens t JOIN users u ON u.id = t.user_id WHERE t.token_hash = $1 AND t.expires_at > $2',
        [sha(token), Date.now()],
      );
      if (row) return toUser(row);
    }
    throw new AppError('UNAUTHORIZED', 'A valid bearer token is required.', 401);
  }

  async updateProfile(userId: string, p: z.infer<typeof ProfileInput>) {
    await this.db.query(
      'UPDATE users SET name=$2,address=$3,city=$4,lat=$5,lng=$6,diet=$7,allergens=$8,budget=$9 WHERE id=$1',
      [userId, p.name, p.address, p.city, p.lat ?? null, p.lng ?? null, p.diet, JSON.stringify(normalizeAllergens(p.allergens)), p.budget],
    );
  }
}
