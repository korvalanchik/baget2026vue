export const CUSTOMER_SEARCH_DEBOUNCE_MS = 450;

export function normalizeCustomerSearchQuery(value) {
  return String(value ?? "").trim().replace(/\s+/gu, " ");
}

export function customerSearchCharacterCount(value) {
  return Array.from(normalizeCustomerSearchQuery(value).matchAll(/[\p{L}\p{N}]/gu)).length;
}

export function customerSearchMinimum(value) {
  return /[\p{L}]/u.test(normalizeCustomerSearchQuery(value)) ? 3 : 4;
}

export function isCustomerSearchReady(value) {
  const query = normalizeCustomerSearchQuery(value);
  return Boolean(query) && customerSearchCharacterCount(query) >= customerSearchMinimum(query);
}

export function customerSearchHint(value) {
  const query = normalizeCustomerSearchQuery(value);
  if (!query) return "Введіть ім’я, телефон або номер замовлення.";
  return /[\p{L}]/u.test(query)
    ? "Введіть щонайменше 3 літери або цифри."
    : "Для пошуку за телефоном введіть щонайменше 4 цифри.";
}
