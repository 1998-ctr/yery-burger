# Yery Burger — preparación para producción

Esta rama prepara cambios de endurecimiento y despliegue. No se considera una certificación formal ni se debe activar en el restaurante hasta cerrar todos los elementos de la lista de lanzamiento.

## Despliegue recomendado

GitHub Pages no es el destino adecuado para una tienda que recibe pedidos: los términos de GitHub Pages excluyen sitios de comercio electrónico/negocios. Desplegar esta rama en Cloudflare Pages (plan Free) u otro proveedor que permita expresamente uso comercial. Cloudflare Pages admite HTML estático, conexión a Git y Functions.

1. En Cloudflare, crea un proyecto Pages conectado al repositorio 1998-ctr/yery-burger.
2. Selecciona como rama de despliegue production/hardening-2026-12-03 para probar antes de cambiar producción.
3. Framework preset: None. Build command: vacío. Build output directory: punto (directorio raíz).
4. Comprueba que Cloudflare detecte la carpeta functions/ y publique POST /api/create-order y POST /api/track-order.
5. Añade las variables de entorno Production como secrets:
   - SUPABASE_URL: URL del proyecto Supabase existente.
   - SUPABASE_SERVICE_ROLE_KEY: clave privada de servidor de Supabase. Nunca debe aparecer en HTML, JavaScript público, GitHub o capturas.
   - TURNSTILE_SECRET_KEY: secret key de Turnstile.
6. En Cloudflare Turnstile, crea un widget y autoriza el hostname exacto del sitio de producción. Copia la site key pública en el atributo data-sitekey de index.html, reemplazando REPLACE_WITH_TURNSTILE_SITE_KEY.
7. Prueba checkout en un hostname de preview con credenciales y widget de prueba. Verifica que POST /api/create-order devuelve una orden y que cocina/administración la reciben.
8. Solo después de probar el endpoint y contar con un respaldo recuperable, aplica supabase/migrations/20261204000100_production_order_hardening.sql al proyecto Supabase de producción. Esta migración cambia ambos RPC a SECURITY INVOKER, retira EXECUTE a PUBLIC, anon y authenticated y deja EXECUTE únicamente a service_role. Los endpoints de Cloudflare llaman los RPC usando la clave privada de servidor.
9. Vuelve a probar cliente → administrador → cocina → seguimiento.
10. Cuando Cloudflare esté estable, configura el dominio y desactiva GitHub Pages. No apagues el sitio actual antes de confirmar el nuevo destino.

## Configuración de seguridad

- index.html conserva la clave pública/anon de Supabase. Es una clave de cliente, no un secreto; la seguridad depende de RLS y de las funciones autorizadas.
- La clave service_role nunca se coloca en el navegador.
- El endpoint de pedidos valida Turnstile del lado servidor y valida el origen.
- El endpoint de seguimiento valida el UUID privado y solo devuelve código de orden, estado y actualización; no expone nombre, teléfono, dirección ni artículos.
- Los RPC create_customer_order y track_order_status deben quedar restringidos a service_role; la web los consume únicamente mediante las Pages Functions.
- Los headers de seguridad están en _headers. La CSP mantiene unsafe-inline porque las páginas actuales tienen JavaScript y estilos inline; una segunda etapa debe extraer los scripts para poder endurecer más la CSP.
- Configura una regla de rate limiting en Cloudflare para POST /api/create-order y POST /api/track-order (punto de partida: 10 solicitudes/minuto por IP; ajustar con el patrón real del restaurante). Turnstile no sustituye el rate limiting.

## Lista de validación antes de producción

### Alojamiento y recuperación
- [ ] Cloudflare Pages/otro host comercial desplegado.
- [ ] Dominio y HTTPS configurados.
- [ ] Respaldo independiente y restauración probada de Supabase.
- [ ] Procedimiento de rollback de frontend documentado.

### Meta y pedidos
- [ ] Turnstile site key real configurada en el frontend.
- [ ] Turnstile secret y Supabase service-role key configurados como secrets de Cloudflare.
- [ ] Auth > Security and Protection: activar leaked password protection en Supabase.
- [ ] Migración protegida aplicada después de probar la Function.
- [ ] Pruebas de pedidos Delivery, Pick-up y En local.
- [ ] Prueba de doble clic / reintento y de pedidos duplicados.
- [ ] Regla de rate limiting activada y ajustada.

### Catálogo
- [ ] El negocio valida los 63 productos, precios y categorías publicados.
- [ ] Descripciones/ingredientes verificadas por el restaurante.
- [ ] Fotografías reales cargadas por el propietario (ahora mismo no hay imágenes asociadas).
- [ ] Confirmación de disponibilidad y variaciones de cada producto.

### Inventario
- [ ] Ingredientes reales cargados con unidades correctas.
- [ ] Recetas verificadas por el negocio, con pesos/volúmenes/unidades por producto.
- [ ] Existencias iniciales contadas físicamente.
- [ ] Pruebas de consumo, stock insuficiente, cancelación y corrección de inventario.
- [ ] Proveedores y compras iniciales registradas.

### Operación y cumplimiento
- [ ] Política de privacidad y términos completos con identidad y datos reales del responsable.
- [ ] Horarios, zona de entrega, tarifas y pagos confirmados.
- [ ] Transferencias y tarjetas descritas de acuerdo con los métodos reales disponibles.
- [ ] Personal capacitado y usuarios con permisos mínimos.
- [ ] Prueba de concurrencia, desconexión/reconexión y jornada de operación supervisada.

## Limitaciones conocidas

- Esta rama no cambia el proyecto Supabase de producción.
- No crea ni inventa fotografías, ingredientes, recetas, tarifas de delivery, datos bancarios ni textos legales definitivos.
- El envío de pedidos queda bloqueado hasta sustituir la Turnstile site key y configurar las secrets de Cloudflare.\n- El seguimiento también requiere configurar SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY para su Pages Function.
- No se procesa tarjeta ni transferencia en línea; el sitio registra el método preferido y el comercio verifica el pago.
- No hay un certificado independiente de seguridad, PCI DSS, protección de datos ni disponibilidad. Esas verificaciones requieren pruebas y, según el caso, un proveedor o auditor externo.
