import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const pages = ["../index.html", "../admin.html", "../kds.html"];

for (const path of pages) {
  const html = read(path);
  const scripts = [...html.matchAll(/<script\b(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)];
  assert.ok(scripts.length > 0, path + " must contain an inline app script");
  for (const [index, match] of scripts.entries()) {
    const source = match[1].trim();
    if (source) new vm.Script(source, { filename: path + " inline script " + (index + 1) });
  }
}

const customer = read("../index.html");
const admin = read("../admin.html");
const kds = read("../kds.html");
const createEndpoint = read("../functions/api/create-order.js");
const trackEndpoint = read("../functions/api/track-order.js");
const migration = read("../supabase/migrations/20261204000100_production_order_hardening.sql");

assert.match(customer, /fetch\(["']\/api\/create-order["']/);
assert.match(customer, /fetch\(["']\/api\/track-order["']/);
assert.match(customer, /turnstile\?\.getResponse/);
assert.match(customer, /REPLACE_WITH_TURNSTILE_SITE_KEY/);
assert.match(customer, /address\.required = required/);
assert.match(customer, /id="clear-cart-btn"/);
assert.doesNotMatch(customer, /create_customer_order|track_order_status/);
assert.doesNotMatch(customer + admin + kds, /SUPABASE_SERVICE_ROLE_KEY|service_role/);
for (const html of [customer, admin, kds]) {
  assert.ok(!html.includes("localStorage.setItem(LOCAL_ORDERS_KEY"), "Customer orders must not be persisted in browser storage");
  assert.ok(html.includes("localStorage.removeItem(LOCAL_ORDERS_KEY"), "Legacy browser order cache must be removed");
}

assert.doesNotMatch(admin, /value="franyellbrito@gmail\.com"/);
assert.match(admin, /product-description/);
assert.match(admin, /description: document\.getElementById\("product-description"\)/);
assert.match(admin, /select\("id,name,description,price/);

assert.match(kds, /verifyKdsAdmin/);
assert.match(kds, /kitchen_users/);

assert.match(createEndpoint, /TURNSTILE_SECRET_KEY/);
assert.match(createEndpoint, /SUPABASE_SERVICE_ROLE_KEY/);
assert.match(createEndpoint, /challenges\.cloudflare\.com\/turnstile\/v0\/siteverify/);
assert.match(createEndpoint, /CF-Connecting-IP/);
assert.match(createEndpoint, /handlePost/);

assert.match(trackEndpoint, /SUPABASE_SERVICE_ROLE_KEY/);
assert.match(trackEndpoint, /trackingToken/);
assert.match(trackEndpoint, /order_code/);

assert.match(migration, /SECURITY INVOKER/);
assert.match(migration, /REVOKE EXECUTE ON FUNCTION public\.create_customer_order/);
assert.match(migration, /REVOKE EXECUTE ON FUNCTION public\.track_order_status/);
assert.match(migration, /FROM PUBLIC, anon, authenticated/);
assert.match(migration, /TO service_role/);
assert.match(migration, /Recogida en el local/);
assert.match(migration, /Consumo en el local/);

console.log("Yery Burger smoke checks passed.");
