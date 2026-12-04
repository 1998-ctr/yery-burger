/**
 * Cloudflare Pages Function: private-token order status lookup.
 * Uses the server-only Supabase service key; returns no customer PII.
 */
const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });

async function handlePost({ request, env }) {
  const origin = request.headers.get("Origin");
  const requestOrigin = new URL(request.url).origin;
  if (origin && origin !== requestOrigin) return json({ error: "Origen no autorizado." }, 403);

  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
    return json({ error: "El servicio de seguimiento no está configurado todavía." }, 503);
  }

  const contentType = request.headers.get("Content-Type") || "";
  if (!contentType.toLowerCase().includes("application/json")) {
    return json({ error: "Formato de solicitud no válido." }, 415);
  }

  let body;
  try {
    const raw = await request.text();
    if (raw.length > 2_000) return json({ error: "La solicitud es demasiado grande." }, 413);
    body = JSON.parse(raw);
  } catch {
    return json({ error: "No se pudo interpretar la solicitud." }, 400);
  }

  const token = typeof body?.trackingToken === "string" ? body.trackingToken.trim().toLowerCase() : "";
  const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  if (!uuidPattern.test(token)) return json([], 200);

  let response;
  try {
    const supabaseUrl = env.SUPABASE_URL.replace(/\/+$/, "");
    response = await fetch(`${supabaseUrl}/rest/v1/rpc/track_order_status`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        apikey: env.SUPABASE_SERVICE_ROLE_KEY,
        Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
      },
      body: JSON.stringify({ p_tracking_token: token }),
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    return json({ error: "No se pudo consultar el seguimiento. Inténtalo nuevamente." }, 502);
  }

  if (!response.ok) return json({ error: "No se pudo consultar el seguimiento. Inténtalo nuevamente." }, 502);
  const rows = await response.json().catch(() => null);
  if (!Array.isArray(rows) || !rows.length) return json([], 200);

  const row = rows[0];
  // Whitelist only the fields that customers are allowed to see.
  if (typeof row?.order_code !== "string" || typeof row?.status !== "string") return json([], 200);
  return json([{
    order_code: row.order_code,
    status: row.status,
    updated_at: row.updated_at || null,
  }], 200);
}

export async function onRequest(context) {
  if (context.request.method === "POST") return handlePost(context);
  return json({ error: "Método no permitido." }, 405);
}
