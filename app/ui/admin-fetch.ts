/** Same-origin admin call with the header the server requires on state-changing cookie requests. */
export async function adminFetch(path: string, init: { method: string; body?: unknown }): Promise<{ ok: boolean; status: number; data: Record<string, unknown> }> {
  const response = await fetch(path, {
    method: init.method,
    headers: { "x-admin-request": "1", ...(init.body === undefined ? {} : { "content-type": "application/json" }) },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  return { ok: response.ok, status: response.status, data };
}
