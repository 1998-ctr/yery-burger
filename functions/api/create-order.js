/**
 * Cloudflare Pages Function: protected customer order submission.
 *
 * Required Cloudflare Pages environment variables (Production):
 * - SUPABASE_URL
 * - SUPABASE_SERVICE_ROLE_KEY
 * - TURNSTILE_SECRET_KEY
 *
 * The Supabase service-role key must ONLY exist in Cloudflare's encrypted
 * environment settings. Never put it in a browser file or Git.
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

export async function onRequestPost({ request, env }) {
  const origin = request.headers.get("Origin");
  const requestOrigin = new URL(request.url).origin;

  if (origin && origin !== requestOrigin) {
    return json({ error: "Origen no autorizado." }, 403);
  }

  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY || !env.TURNSTILE_SECRET_KEY) {
    return json({ error: "El servicio de pedidos no está configurado todavía." }, 503);
  }

  const contentType = request.headers.get("Content-Type") || "";
  if (!contentType.toLowerCase().includes("application/json")) {
    return json({ error: "Formato de solicitud no válido." }, 415);
  }

  const declaredLength = Number(request.headers.get("Content-Length") || 0);
  if (declaredLength > 20_000) {
    return json({ error: "La solicitud es demasiado grande." }, 413);
  }

  let body;
  try {
    const raw = await request.text();
    if (raw.length > 20_000) return json({ error: "La solicitud es demasiado grande." }, 413);
    body = JSON.parse(raw);
  } catch {
    return json({ error: "No se pudo interpretar la solicitud." }, 400);
  }

  const order = body?.order;
  const turnstileToken = body?.turnstileToken;
  if (!order || typeof order !== "object" || Array.isArray(order) ||
      typeof turnstileToken !== "string" || turnstileToken.length < 10 ||
      turnstileToken.length > 4096) {
    return json({ error: "Faltan datos para validar el pedido." }, 400);
  }

  // Verify the browser challenge server-side. A browser-only check is not security.
  let challenge;
  try {
    const form = new URLSearchParams({
      secret: env.TURNSTILE_SECRET_KEY,
      response: turnstileToken,
    });
    const remoteIp = request.headers.get("CF-Connecting-IP");
    if (remoteIp) form.set("remoteip", remoteIp);

    const verifyResponse = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: form,
      signal: AbortSignal.timeout(10_000),
    });
    if (!verifyResponse.ok) return json({ error: "No se pudo validar la verificación. Inténtalo otra vez." }, 502);
    challenge = await verifyResponse.json();
  } catch {
    return json({ error: "No se pudo validar la verificación. Inténtalo otra vez." }, 502);
  }

  const expectedHost = new URL(request.url).hostname;
  if (!challenge?.success || (challenge.hostname && challenge.hostname !== expectedHost)) {
    return json({ error: "La verificación de seguridad expiró o no es válida. Vuelve a intentarlo." }, 400);
  }

  // Only the server can call this RPC after the migration revokes anon/authenticated EXECUTE.
  let supabaseResponse;
  try {
    const supabaseUrl = env.SUPABASE_URL.replace(/\/+$/, "");
    supabaseResponse = await fetch(`${supabaseUrl}/rest/v1/rpc/create_customer_order`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        apikey: env.SUPABASE_SERVICE_ROLE_KEY,
        Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
      },
      body: JSON.stringify({ p_order: order }),
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    return json({ error: "No se pudo contactar el sistema de pedidos. Inténtalo nuevamente." }, 502);
  }

  const payload = await supabaseResponse.json().catch(() => null);
  if (!supabaseResponse.ok || !payload?.id || !payload?.order_data) {
    // Do not return database internals or customer input to the browser.
    return json({ error: "No se pudo validar y guardar el pedido. Revisa los datos e inténtalo nuevamente." }, 422);
  }

  return json(payload, 201);
}

export async function onRequest(context) {
  if (context.request.method === "POST") return onRequestPost(context);
  return json({ error: "Método no permitido." }, 405);
}
