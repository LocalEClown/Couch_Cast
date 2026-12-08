/**
 * Safely parses a JSON response body while guarding against HTML fallback documents
 * (such as SPA index.html pages or transient proxy interstitials) that would otherwise
 * throw `SyntaxError: Unexpected token '<'`.
 */
export async function readJsonResponse<T>(res: Pick<Response, 'headers' | 'text'>): Promise<T | null> {
  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  if (contentType.includes('text/html') || contentType.includes('application/xhtml')) {
    return null;
  }

  let rawText = '';
  try {
    rawText = await res.text();
  } catch {
    return null;
  }

  const trimmed = rawText.trim();
  if (!trimmed || trimmed.startsWith('<')) {
    return null;
  }

  try {
    return JSON.parse(trimmed) as T;
  } catch {
    return null;
  }
}
