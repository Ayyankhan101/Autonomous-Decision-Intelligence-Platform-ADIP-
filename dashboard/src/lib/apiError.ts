interface ValidationItem {
  loc?: unknown[];
  msg?: unknown;
}

/**
 * FastAPI sends `detail` as a string for most errors but as a list of `{loc, msg}` objects for
 * request validation (422). A template string turns that list into "[object Object]", which is
 * what the override and resolve dialogs used to show.
 */
export function formatApiDetail(detail: unknown, fallback: string): string {
  if (typeof detail === 'string' && detail.trim()) return detail;
  if (Array.isArray(detail)) {
    const parts = (detail as ValidationItem[])
      .map((item) => {
        if (!item || typeof item.msg !== 'string') return '';
        // loc starts with where the value came from ("body", "query"); the field name is what matters
        const field = (item.loc ?? []).slice(1).join('.');
        return field ? `${field}: ${item.msg}` : item.msg;
      })
      .filter(Boolean);
    if (parts.length) return parts.join('; ');
  }
  return fallback;
}
