import { apiOrigin } from "./auth.js";

export async function paspartuArticles(token, partNo) {
  const response = await fetch(
    `${apiOrigin}/api/paspartu-articles?partNo=${encodeURIComponent(partNo)}`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  let data;
  try {
    data = await response.json();
  } catch {
    /* Use the status-based fallback below. */
  }
  if (!response.ok)
    throw new Error(data?.message || "Не вдалося завантажити артикули паспарту.");
  if (!Array.isArray(data))
    throw new Error("Сервер повернув некоректний каталог артикулів паспарту.");
  return data;
}
