-- Production hardening for customer order creation.
-- Apply only after the protected Cloudflare Pages Function is deployed and tested.
-- Customer checkout must call /api/create-order; direct browser RPC is intentionally disabled.

CREATE OR REPLACE FUNCTION public.create_customer_order(p_order jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO ''
AS $function$
DECLARE
  v_name text;
  v_phone text;
  v_delivery text;
  v_address text;
  v_payment text;
  v_notes text;
  v_item jsonb;
  v_product public.products%rowtype;
  v_qty integer;
  v_items jsonb := '[]'::jsonb;
  v_total numeric(12,2) := 0;
  v_order_code text;
  v_tracking_token text := gen_random_uuid()::text;
  v_created_at timestamptz := clock_timestamp();
  v_order_data jsonb;
  v_row_id uuid;
BEGIN
  IF p_order IS NULL OR jsonb_typeof(p_order) <> 'object' THEN
    RAISE EXCEPTION 'Datos del pedido inválidos';
  END IF;

  v_name := btrim(coalesce(p_order->>'customer_name',''));
  v_phone := btrim(coalesce(p_order->>'customer_phone',''));
  v_delivery := btrim(coalesce(p_order->>'delivery_type',''));
  v_address := left(btrim(coalesce(p_order->>'address','')), 250);
  v_payment := btrim(coalesce(p_order->>'payment_method','Efectivo'));
  v_notes := left(btrim(coalesce(p_order->>'notes','')), 500);

  IF length(v_name) < 2 OR length(v_name) > 100 THEN
    RAISE EXCEPTION 'Nombre del cliente inválido';
  END IF;
  IF length(v_phone) < 7 OR length(v_phone) > 25 THEN
    RAISE EXCEPTION 'Teléfono inválido';
  END IF;
  IF v_delivery NOT IN ('Delivery','Pick-up','En local') THEN
    RAISE EXCEPTION 'Tipo de entrega inválido';
  END IF;

  -- A street address is required only for delivery. Pick-up and dine-in
  -- orders receive a descriptive server-side location when no reference is supplied.
  IF v_delivery = 'Delivery' AND length(v_address) < 5 THEN
    RAISE EXCEPTION 'Indica una dirección de delivery válida';
  ELSIF v_delivery = 'Pick-up' AND length(v_address) = 0 THEN
    v_address := 'Recogida en el local';
  ELSIF v_delivery = 'En local' AND length(v_address) = 0 THEN
    v_address := 'Consumo en el local';
  END IF;

  IF v_payment NOT IN ('Efectivo','Transferencia','Tarjeta') THEN
    RAISE EXCEPTION 'Método de pago inválido';
  END IF;
  IF coalesce(jsonb_typeof(p_order->'items'),'') <> 'array' THEN
    RAISE EXCEPTION 'La lista de productos no es válida';
  END IF;
  IF jsonb_array_length(p_order->'items') < 1 OR jsonb_array_length(p_order->'items') > 20 THEN
    RAISE EXCEPTION 'El pedido debe contener entre 1 y 20 artículos';
  END IF;

  FOR v_item IN SELECT value FROM jsonb_array_elements(p_order->'items') LOOP
    IF coalesce(v_item->>'id','') = '' THEN
      RAISE EXCEPTION 'Producto inválido';
    END IF;

    BEGIN
      v_qty := (v_item->>'qty')::integer;
    EXCEPTION WHEN others THEN
      RAISE EXCEPTION 'Cantidad inválida';
    END;

    IF v_qty < 1 OR v_qty > 20 THEN
      RAISE EXCEPTION 'La cantidad debe estar entre 1 y 20';
    END IF;

    SELECT * INTO v_product
    FROM public.products
    WHERE id = v_item->>'id'
      AND is_active = true
      AND is_available = true;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Uno de los productos ya no está disponible';
    END IF;

    v_items := v_items || jsonb_build_array(jsonb_build_object(
      'id', v_product.id,
      'name', v_product.name,
      'price', v_product.price,
      'qty', v_qty
    ));
    v_total := v_total + (v_product.price * v_qty);
  END LOOP;

  v_order_code := 'YB-' || to_char(v_created_at,'YYMMDD') || '-' ||
    lpad(nextval('public.yb_order_code_seq')::text,7,'0');

  v_order_data := jsonb_build_object(
    'id', v_order_code,
    'tracking_token', v_tracking_token,
    'customer_name', v_name,
    'customer_phone', v_phone,
    'delivery_type', v_delivery,
    'address', v_address,
    'payment_method', v_payment,
    'notes', v_notes,
    'status', 'recibida',
    'items', v_items,
    'total', v_total,
    'created_at', v_created_at,
    'updated_at', v_created_at
  );

  INSERT INTO public.orders(order_data)
  VALUES(v_order_data)
  RETURNING id INTO v_row_id;

  RETURN jsonb_build_object(
    'id', v_row_id,
    'created_at', v_created_at,
    'order_data', v_order_data
  );
END;
$function$;

-- The tracking RPC returns only a narrow, private-token-gated status payload.
-- It is invoked only by the server-side Pages Function, not by public clients.
CREATE OR REPLACE FUNCTION public.track_order_status(p_tracking_token text)
RETURNS TABLE(order_code text, status text, updated_at text)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path TO ''
AS $function$
  SELECT
    o.order_data ->> 'id',
    o.order_data ->> 'status',
    o.order_data ->> 'updated_at'
  FROM public.orders o
  WHERE p_tracking_token IS NOT NULL
    AND length(p_tracking_token) = 36
    AND o.order_data ->> 'tracking_token' = p_tracking_token
  LIMIT 1;
$function$;

-- Supporting indexes for purchase workflows and foreign-key lookups.
CREATE INDEX IF NOT EXISTS purchase_order_items_ingredient_id_idx
  ON public.purchase_order_items(ingredient_id);
CREATE INDEX IF NOT EXISTS purchase_orders_created_by_idx
  ON public.purchase_orders(created_by);
CREATE INDEX IF NOT EXISTS purchase_orders_supplier_id_idx
  ON public.purchase_orders(supplier_id);

-- Both RPCs are callable only by the Cloudflare server endpoints using the
-- private Supabase service-role key. Never expose that key to the browser.
REVOKE EXECUTE ON FUNCTION public.create_customer_order(jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_customer_order(jsonb)
  TO service_role;

REVOKE EXECUTE ON FUNCTION public.track_order_status(text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.track_order_status(text)
  TO service_role;
