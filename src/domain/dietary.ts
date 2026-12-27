import type { Constraints, Diet, Dish, User } from './types.ts';

const SYNONYMS: Record<string, string> = {
  peanut: 'peanut', peanuts: 'peanut', groundnut: 'peanut', groundnuts: 'peanut', moongfali: 'peanut', mungfali: 'peanut',
  dairy: 'dairy', milk: 'dairy', lactose: 'dairy', paneer: 'dairy', curd: 'dairy',
  gluten: 'gluten', wheat: 'gluten',
  nut: 'tree_nut', nuts: 'tree_nut', tree_nut: 'tree_nut', tree_nuts: 'tree_nut', cashew: 'tree_nut', cashews: 'tree_nut',
  almond: 'tree_nut', almonds: 'tree_nut', walnut: 'tree_nut', walnuts: 'tree_nut', pistachio: 'tree_nut',
  soy: 'soy', soya: 'soy', egg: 'egg', eggs: 'egg', fish: 'fish',
  shellfish: 'shellfish', prawn: 'shellfish', prawns: 'shellfish', shrimp: 'shellfish', crab: 'shellfish',
  sesame: 'sesame', til: 'sesame', mustard: 'mustard',
};

export function normalizeAllergen(raw: string): string {
  const key = raw.trim().toLowerCase().replace(/[\s-]+/g, '_');
  return SYNONYMS[key] ?? key;
}
export const normalizeAllergens = (list: string[]): string[] =>
  [...new Set(list.map(normalizeAllergen).filter((a) => a && a !== 'none'))].sort();

/** "nut" allergies are treated as covering peanuts too: the safer reading. */
function expand(allergens: string[]): Set<string> {
  const set = new Set(normalizeAllergens(allergens));
  if (set.has('tree_nut')) set.add('peanut');
  return set;
}

function dietAllows(diet: Diet, dish: Dish): boolean {
  if (diet === 'jain') return dish.type === 'veg' && dish.jain;
  if (diet === 'veg') return dish.type === 'veg';
  if (diet === 'eggetarian') return dish.type !== 'nonveg';
  return true;
}

export interface SafetyRules { diets: Diet[]; allergens: string[] }

/** Profile and request rules are combined, so a request can only make things stricter. */
export function safetyRules(user: User, c: Constraints = {}): SafetyRules {
  return {
    diets: c.diet ? [user.diet, c.diet] : [user.diet],
    allergens: normalizeAllergens([...user.allergens, ...(c.excludeAllergens ?? [])]),
  };
}

/** Returns why a dish is unsafe for these rules, or null when it is safe. */
export function unsafeReason(dish: Dish, rules: SafetyRules): { code: string; message: string } | null {
  for (const diet of rules.diets) {
    if (!dietAllows(diet, dish)) return { code: 'DIET_VIOLATION', message: `${dish.name} is not suitable for a ${diet} diet.` };
  }
  if (rules.allergens.length) {
    if (dish.allergens === null) return { code: 'ALLERGEN_UNKNOWN', message: `${dish.name} has no allergen information.` };
    const banned = expand(rules.allergens);
    const hit = dish.allergens.map(normalizeAllergen).find((a) => banned.has(a));
    if (hit) return { code: 'ALLERGEN_VIOLATION', message: `${dish.name} contains ${hit}.` };
  }
  return null;
}
