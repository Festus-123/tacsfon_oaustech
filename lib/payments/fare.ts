/**
 * Shared helpers for whole and half-fare passenger counts (e.g. 0.5, 1, 1.5, 2).
 */

export const MIN_FARE_UNITS = 0.5;
export const MAX_FARE_UNITS = 20;

export function normalizeFareUnits(value: number): number {
  if (!Number.isFinite(value)) return 1;
  const snapped = Math.round(value * 2) / 2;
  return Math.max(MIN_FARE_UNITS, Math.min(MAX_FARE_UNITS, snapped));
}

export function isHalfFareUnits(units: number): boolean {
  return Math.abs((units * 2) % 2) === 1;
}

export function requiredPassengerNamesCount(units: number): number {
  return Math.max(1, Math.ceil(normalizeFareUnits(units)));
}

export function calculateFareAmount(amountPerPerson: number, units: number): number {
  const rate = Number(amountPerPerson) || 0;
  const normalized = normalizeFareUnits(units);
  return Math.round(rate * normalized * 100) / 100;
}

export function formatFareUnits(units: number): string {
  const normalized = normalizeFareUnits(units);
  if (normalized === 0.5) return "½";
  if (Number.isInteger(normalized)) return String(normalized);
  const whole = Math.floor(normalized);
  return `${whole}½`;
}
