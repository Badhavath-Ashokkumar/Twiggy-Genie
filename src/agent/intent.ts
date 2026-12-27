// Deterministic reading of the user's words. These run in code so safety never depends on the model.
import { normalizeAllergens } from '../domain/dietary.ts';
import type { Constraints, Diet } from '../domain/types.ts';

const ALLERGEN = '(peanuts?|groundnuts?|moongfali|dairy|milk|lactose|gluten|wheat|tree ?nuts?|nuts?|cashews?|almonds?|walnuts?|pistachios?|soy|soya|eggs?|fish|shellfish|prawns?|shrimps?|crab|sesame|mustard)';
const LIST = `${ALLERGEN}(?:\\s*(?:,|and|or|&|\\/)\\s*(?:no\\s+)?${ALLERGEN})*`;
const ALLERGEN_PHRASES = [
  new RegExp(`\\b(?:no|without|avoid|allergic to|allergy to|can'?t (?:eat|have))\\s+(?:any\\s+)?(${LIST})\\b`, 'gi'),
  new RegExp(`\\b(${LIST})[\\s-]*(?:free|allergy|allergies|nahi|mat dalna)\\b`, 'gi'),
];

export function readConstraints(text: string): Constraints {
  const found: string[] = [];
  for (const phrase of ALLERGEN_PHRASES) {
    for (const match of text.matchAll(phrase)) {
      found.push(...[...match[1].matchAll(new RegExp(ALLERGEN, 'gi'))].map((m) => m[0].replace(/tree ?nuts?/i, 'tree_nut')));
    }
  }
  const t = text.toLowerCase();
  let diet: Diet | undefined;
  if (/\bjain\b/.test(t)) diet = 'jain';
  else if (/\beggetarian\b/.test(t)) diet = 'eggetarian';
  else if (/\b(vegetarian|shakahari|pure[- ]veg|veg only|only veg|i'?m veg|i am veg)\b/.test(t)) diet = 'veg';

  const money =
    t.match(/(?:under|below|within|less than|max(?:imum)?|up ?to|budget(?: is| of)?)\s*(?:₹|rs\.?|inr|rupees)\s*(\d[\d,]*)/) ??
    t.match(/(?:under|below|within|budget(?: is| of)?)\s+(\d[\d,]*)(?![\d,])(?!\s*(?:min|minute|hr|hour|km))/) ??
    t.match(/(?:₹|rs\.?\s*)?(\d[\d,]*)\s*(?:rupees?\s*|rs\s*)?(?:ke andar|se kam)/);
  const maxTotal = money ? Number(money[1].replace(/,/g, '')) : undefined;

  const c: Constraints = {};
  if (diet) c.diet = diet;
  if (found.length) c.excludeAllergens = normalizeAllergens(found);
  if (maxTotal) c.maxTotal = maxTotal;
  return c;
}

const clean = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}\s']/gu, ' ').replace(/\s+/g, ' ').trim();

const YES = '(yes|yeah|yep|yup|sure|ok|okay|confirm|confirmed|go ahead|do it|place it|place the order|place order|order it|haan|haa|ji|theek hai|thik hai|kar do|order kar do)';
const YES_TAIL = '(yes|please|pls|thanks|go ahead|confirm|place it|place the order|place order|order it|kar do|hai|ji)';

/** Only a plain agreement counts. "yes but make it two" is an edit, not consent. */
export const isAffirmative = (s: string) => new RegExp(`^${YES}( ${YES_TAIL})*$`).test(clean(s));
export const isNegative = (s: string) => /^(no|nope|cancel|stop|don't|dont|not now|nahi|mat karo|rehne do)( (thanks|please|it|that|the order))*$/.test(clean(s));
