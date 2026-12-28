export const INVENTORY_POLICY = {
  defaultTTL: 15 * 60 * 1000, // when to check inventory again (contact employee) 
  safetyMargin: 0.25, // reconfirm with employee if request exceeds 75% of last confirmed stock
  soldOutTTL: 5 * 60 * 1000,  // if sold out recheck after 5 minutes
  quantityIncrement: 7,
  requestTimeout: 45 * 1000, // caller waits at most ~45s for staff confirmation
};