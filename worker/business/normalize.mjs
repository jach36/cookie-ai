const flavorAliases = {
  "sugar": "Snickerdoodles",
  "sugar cookie": "Snickerdoodles",
  "sugar cookies": "Snickerdoodles",
  "snickerdoodle": "Snickerdoodles",
  "snickerdoodles": "Snickerdoodles",
  "chocolate chip cookies": "Chocolate Chip",
  "peanut butter cookies": "Peanut Butter",
  "oatmeal raisin cookies": "Oatmeal Raisin",
};

export function normalizeFlavor(flavor) {
  if (!flavor) return null;

  const normalized = flavor.toLowerCase().trim();

  return flavorAliases[normalized] ?? flavor.trim();
}