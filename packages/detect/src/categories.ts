/**
 * Every category Layer 1 can emit, once, at runtime -- and the type derived from it
 * rather than written beside it.
 *
 * This is the package's half of the list. A consumer with detectors of its own (Cypher
 * adds names, places and department file numbers) builds its full array by spreading
 * this one and adding to it, and derives its own `Category` from the result, so no
 * category is ever typed out twice.
 *
 * A name may contain only A-Z and underscores. Cypher restores values by matching
 * tokens of the form /\[[A-Z][A-Z_]*_\d+\]/, so a digit in a category name would
 * substitute a value and then never restore it.
 */
export const LAYER1_CATEGORIES = [
  'AADHAAR',
  'PAN',
  'CARD',
  'GSTIN',
  'IFSC',
  'UPI',
  'API_KEY',
  'PRIVATE_KEY',
  'JWT',
  'SECRET',
  'EMAIL',
  'PHONE',
] as const;

export type Layer1Category = (typeof LAYER1_CATEGORIES)[number];
