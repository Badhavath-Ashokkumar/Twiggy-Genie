export type Diet = 'veg' | 'jain' | 'eggetarian' | 'nonveg';
export type DishType = 'veg' | 'egg' | 'nonveg';

export interface Restaurant {
  id: string; name: string; city: string; area: string; cuisines: string[];
  rating: number; lat: number; lng: number;
  opensAt: string | null; closesAt: string | null; isOpen: boolean;
  description: string; // untrusted free text: stored, never sent to a model
}

export interface Dish {
  id: string; restaurantId: string; name: string; cuisine: string; type: DishType; jain: boolean;
  spice: number; // 0 (none) to 3 (hot)
  allergens: string[] | null; // null => unknown, treated as unsafe for users with allergies
  price: number; prepMinutes: number; rating: number; available: boolean;
}

export interface User {
  id: string; email: string | null; name: string; address: string; city: string;
  lat: number | null; lng: number | null; diet: Diet; allergens: string[]; budget: number;
}

/** Per-request limits from the person's words. They may tighten diet and allergens, never loosen them. */
export interface Constraints {
  diet?: Diet;
  excludeAllergens?: string[];
  maxTotal?: number;
}
