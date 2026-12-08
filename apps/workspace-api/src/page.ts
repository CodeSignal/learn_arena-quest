/**
 * The workspace page's one switch: whether the game has its side of the page.
 * Served on the admin listener, which the ingress has no route to.
 *
 *   GET  /page                      what it is now
 *   POST /page {"showGame": false}  change it
 */
export interface PageResult {
  status: number;
  body: Record<string, unknown>;
  /** The switch after this request. */
  showGame: boolean;
}

export function pageRequest(
  method: string,
  pathname: string,
  text: string,
  showGame: boolean,
): PageResult {
  if (pathname !== '/page') {
    return { status: 404, body: { ok: false, reason: 'not found' }, showGame };
  }
  if (method === 'GET') {
    return { status: 200, body: { ok: true, showGame }, showGame };
  }
  if (method !== 'POST') {
    return { status: 405, body: { ok: false, reason: 'use GET or POST' }, showGame };
  }
  let wanted: unknown;
  try {
    const parsed: unknown = text === '' ? {} : JSON.parse(text);
    wanted = parsed && typeof parsed === 'object' ? (parsed as { showGame?: unknown }).showGame : 0;
  } catch {
    wanted = 0;
  }
  if (wanted === undefined) {
    return { status: 200, body: { ok: true, showGame }, showGame };
  }
  if (typeof wanted !== 'boolean') {
    return { status: 400, body: { ok: false, reason: 'showGame must be true or false' }, showGame };
  }
  return { status: 200, body: { ok: true, showGame: wanted }, showGame: wanted };
}
