// Reads the slugs of every publicly visible product, for sitemap.xml at build time. It uses the PUBLIC catalogue API, the same one the
// storefront uses, so "eligible" means exactly what a shopper can open: active and not deleted. Inactive, hidden or deleted products
// are never returned by that API and therefore can never reach the sitemap.

export interface SlugFetchOptions { pageSize?: number; maxPages?: number; timeoutMs?: number; fetchImpl?: typeof fetch }

/**
 * All product slugs, de-duplicated, in the order the API lists them. Throws (with a readable message) if the API cannot be reached or
 * answers with something that is not a product list: the caller then builds the sitemap without products instead of guessing.
 */
export async function fetchProductSlugs(apiBase: string, options: SlugFetchOptions = {}): Promise<string[]> {
  const { pageSize = 50, maxPages = 400, timeoutMs = 10_000, fetchImpl = fetch } = options;
  const base = apiBase.replace(/\/+$/, '');
  const slugs: string[] = []; const seen = new Set<string>();
  let totalPages = 1;
  for (let page = 1; page <= Math.min(totalPages, maxPages); page++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let res: Response;
    try {
      res = await fetchImpl(`${base}/api/products?limit=${pageSize}&page=${page}`, { signal: controller.signal, headers: { accept: 'application/json' } });
    } catch (err) {
      throw new Error(`could not reach ${base}/api/products (${err instanceof Error ? err.message : String(err)})`);
    } finally { clearTimeout(timer); }
    if (!res.ok) throw new Error(`${base}/api/products answered ${res.status}`);
    let body: unknown;
    try { body = await res.json(); } catch { throw new Error(`${base}/api/products did not answer with JSON`); }
    const data = (body as { data?: unknown })?.data; const meta = (body as { meta?: { totalPages?: unknown } })?.meta;
    if (!Array.isArray(data)) throw new Error(`${base}/api/products did not return a product list`);
    for (const p of data) {
      const slug = (p as { slug?: unknown })?.slug;
      if (typeof slug === 'string' && slug && !seen.has(slug)) { seen.add(slug); slugs.push(slug); }
    }
    totalPages = Number.isInteger(meta?.totalPages) && (meta?.totalPages as number) >= 1 ? (meta?.totalPages as number) : 1;
  }
  return slugs;
}
