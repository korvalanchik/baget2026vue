import { apiOrigin } from "./auth.js";
import { clearCatalogCache, getCachedCatalog } from "./catalogCache.js";

async function request(token, path, method = "GET", body = null) {
  const response = await fetch(`${apiOrigin}/api${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  let data;
  try { data = await response.json(); } catch { /* status fallback */ }
  if (!response.ok)
    throw new Error(data?.message || "Не вдалося виконати операцію з каталогом паспарту.");
  return data;
}

export async function paspartuArticles(token, partNo, options = {}) {
  const cacheKey = `paspartu-articles:${token}:${partNo}`;
  return getCachedCatalog(
    cacheKey,
    async () => {
      const data = await request(token, `/paspartu-articles?partNo=${encodeURIComponent(partNo)}`);
      if (!Array.isArray(data))
        throw new Error("Сервер повернув некоректний каталог артикулів паспарту.");
      return data;
    },
    options,
  );
}

export async function listPaspartuArticles(token) {
  const data = await request(token, "/admin/paspartu-articles");
  if (!Array.isArray(data))
    throw new Error("Сервер повернув некоректний каталог артикулів паспарту.");
  return data;
}

export async function createPaspartuArticle(token, article) {
  const result = await request(token, "/admin/paspartu-articles", "POST", article);
  clearCatalogCache(`paspartu-articles:${token}:`);
  return result;
}

export async function updatePaspartuArticle(token, id, changes) {
  const result = await request(token, `/admin/paspartu-articles/${encodeURIComponent(id)}`, "PUT", changes);
  clearCatalogCache(`paspartu-articles:${token}:`);
  return result;
}
