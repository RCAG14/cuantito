// Pruebas de la API de Cuantito contra el servidor local (wrangler pages dev) con IA simulada.
// Se corren con: bash tests/correr.sh   (nunca usan la IA real ni la base de producción)
import { test } from "node:test";
import assert from "node:assert/strict";

import { PAR_FOTOS, CODIGO, CLAVE_DUENO, uniq, tel, servidor } from "./ayuda.mjs";
const { B, cli, sql: sqlR, cuenta, dueno, darPlan, pagar, aprobar } = servidor(process.env.BASE || "http://127.0.0.1:8788", process.env.PERSIST);
const sql = (q) => JSON.stringify([{ results: sqlR(q) }]);
void CLAVE_DUENO;

/* ---------- P0-03: CSRF y tamaños ---------- */
test("CSRF: sin Origin ni Sec-Fetch-Site se rechaza; Origin ajeno se rechaza", async () => {
  const c = cli();
  assert.equal((await c("/login", { m: "POST", b: { wa: "1", pass: "x" }, origin: null })).s, 403);
  assert.equal((await c("/login", { m: "POST", b: { wa: "1", pass: "x" }, origin: "https://malo.example" })).s, 403);
  assert.equal((await c("/login", { m: "POST", b: { wa: "1", pass: "x" }, origin: null, h: { "sec-fetch-site": "same-origin" } })).s, 401);
});
test("Cuerpos demasiado grandes: 413 antes de procesar", async () => {
  const c = cli();
  const r = await c("/login", { m: "POST", raw: JSON.stringify({ wa: "1", pass: "x".repeat(70000) }), h: { "content-type": "application/json" } });
  assert.equal(r.s, 413);
});
test("Contraseña de más de 128 caracteres se rechaza (no se corta en silencio)", async () => {
  const c = cli();
  const r = await c("/signup", { m: "POST", b: { tipo: "personal", negocio: "X", email: uniq() + "@gmail.com", wa: tel(), pass: "a".repeat(129) } });
  assert.equal(r.s, 400); assert.match(r.j.error, /128/);
});
test("Claves raras como «constructor» no se aceptan como plan o tipo", async () => {
  const c = cli();
  const r = await c("/signup", { m: "POST", b: { tipo: "constructor", negocio: "X", email: uniq() + "@gmail.com", wa: tel(), pass: "clave-segura-123" } });
  assert.equal(r.s, 400);
});

/* ---------- P0-02: dueño reservado ---------- */
test("Número del dueño reservado: sin código no se puede registrar", async () => {
  const c = cli();
  const r = await c("/signup", { m: "POST", b: { tipo: "personal", negocio: "Intruso", email: uniq() + "@gmail.com", wa: "+591 640 47012", pass: "clave-segura-123" } });
  assert.equal(r.s, 403);
});
test("Dueño legítimo con código obtiene el rol; no puede existir un segundo dueño", async () => {
  const d = await dueno();
  assert.equal((await d("/admin/resumen")).s, 200);
  const c = cli();
  const r = await c("/signup", { m: "POST", b: { tipo: "personal", negocio: "Otro", email: uniq() + "@gmail.com", wa: "59164047012", pass: "clave-segura-123", codigo: CODIGO } });
  assert.notEqual(r.s, 200);
  const o = await cuenta("personal", { codigo: CODIGO });
  assert.equal(o.me.admin, false, "código correcto con otro número no da el rol");
  assert.equal((await o.c("/dueno/activar", { m: "POST", b: { codigo: CODIGO, wa: o.wa, pass: "otra-clave-larga-123" } })).s, 403);
});
test("Cuenta normal recibe 403 en todas las rutas del dueño", async () => {
  const { c } = await cuenta();
  for (const [ruta, m] of [["/admin/resumen", "GET"], ["/admin/reporte", "GET"], ["/admin/catalogo", "GET"], ["/admin/pago", "POST"], ["/admin/usuario", "POST"], ["/admin/qr", "POST"], ["/admin/afiliado", "POST"], ["/admin/catalogo/borrar", "POST"]])
    assert.equal((await c(ruta, { m, b: m === "POST" ? {} : undefined })).s, 403, ruta);
});
test("Acciones delicadas del dueño piden contraseña otra vez después de 15 minutos", async () => {
  const d = await dueno();
  sql("DELETE FROM reauth");
  let r = await d("/admin/afiliado", { m: "POST", b: { codigo: "R" + uniq().toUpperCase(), nombre: "x", wa: "1" } });
  assert.equal(r.s, 401); assert.equal(r.j.codigo, "reauth");
  assert.equal((await d("/admin/confirmar", { m: "POST", b: { pass: "mala-clave-123" } })).s, 401);
  assert.equal((await d("/admin/confirmar", { m: "POST", b: { pass: "clave-del-dueno-1" } })).s, 200);
  r = await d("/admin/afiliado", { m: "POST", b: { codigo: "R" + uniq().toUpperCase(), nombre: "x", wa: "1" } });
  assert.equal(r.s, 200);
});

/* ---------- teléfonos y sesión ---------- */
test("El mismo celular escrito distinto (+591, espacios) es la misma cuenta", async () => {
  const wa = "7" + String(Math.floor(Math.random() * 1e7)).padStart(7, "0");
  await cuenta("personal", { wa: "+591 " + wa });
  const c = cli();
  const r = await c("/signup", { m: "POST", b: { tipo: "personal", negocio: "X", email: uniq() + "@gmail.com", wa, pass: "clave-segura-123" } });
  assert.equal(r.s, 409);
  assert.equal((await c("/login", { m: "POST", b: { wa: "591" + wa, pass: "clave-segura-123" } })).s, 200);
});
test("5 contraseñas malas seguidas bloquean 15 minutos (contador atómico)", async () => {
  const { wa } = await cuenta();
  const c = cli("10.7.7.7");
  const rs = await Promise.all([1, 2, 3, 4, 5].map(() => c("/login", { m: "POST", b: { wa, pass: "incorrecta-123" } })));
  assert.ok(rs.every((r) => r.s === 401));
  assert.equal((await c("/login", { m: "POST", b: { wa, pass: "clave-segura-123" } })).s, 429);
});
test("Salir en todos los aparatos cierra las otras sesiones", async () => {
  const { c, wa } = await cuenta();
  const otro = cli(); await otro("/login", { m: "POST", b: { wa, pass: "clave-segura-123" } });
  assert.equal((await otro("/me")).s, 200);
  await c("/logout", { m: "POST", b: { todas: true } });
  assert.equal((await otro("/me")).s, 401);
});

/* ---------- P0-04: pagos ---------- */
test("Solo un comprobante pendiente por cuenta, aunque lleguen dos a la vez", async () => {
  const { c } = await cuenta();
  const rs = await Promise.all([pagar(c, "personal"), pagar(c, "personal")]);
  assert.deepEqual(rs.map((r) => r.s).sort(), [200, 409]);
});
test("Aprobar: pide referencia, rechaza acción desconocida y dos aprobaciones simultáneas activan una sola vez", async () => {
  const d = await dueno(); await d("/admin/confirmar", { m: "POST", b: { pass: "clave-del-dueno-1" } });
  const af = "AF" + uniq().toUpperCase();
  await d("/admin/afiliado", { m: "POST", b: { codigo: af, nombre: "Paquetería", wa: "79999999" } });
  const { c, me } = await cuenta("personal", { ref: af });
  const p = (await pagar(c, "pro")).j.id;
  assert.equal((await d("/admin/pago", { m: "POST", b: { id: p, accion: "aprobar" } })).s, 400, "sin banco ni referencia");
  assert.equal((await aprobar(d, p, { ref: "" })).s, 400, "sin referencia");
  assert.equal((await d("/admin/pago", { m: "POST", b: { id: p, accion: "borrar" } })).s, 400, "acción desconocida");
  const ref = "OP" + uniq().toUpperCase();
  const rs = await Promise.all([1, 2, 3].map(() => aprobar(d, p, { ref })));
  assert.equal(rs.filter((r) => r.s === 200).length, 1, rs.map((r) => r.s).join(","));
  const yo = (await c("/me")).j.me;
  assert.equal(yo.plan, "pro");
  const dias = Math.round((yo.vence - Date.now()) / 864e5);
  assert.ok(dias >= 29 && dias <= 30, "30 días, no 60: " + dias);
  const res = (await d("/admin/resumen")).j;
  const a = res.afiliados.find((x) => x.codigo === af);
  assert.equal(a.debe, 20, "una sola comisión de 20 Bs");
  // el mismo número de operación no sirve para otro pago
  const p2 = (await pagar(c, "pro")).j.id;
  assert.equal((await aprobar(d, p2, { ref })).s, 409);
  assert.equal((await d("/admin/pago", { m: "POST", b: { id: p2, accion: "rechazar", nota: "no llegó" } })).s, 200);
  assert.equal((await c("/me")).j.ultimoPago.estado, "rechazado");
  // marcar pagada solo hasta la hora del resumen
  const r = await d("/admin/comision-pagada", { m: "POST", b: { codigo: af, hasta: res.hora } });
  assert.equal(r.j.marcadas, 1);
  void me;
});
test("Renovar antes de tiempo suma 30 días pero no regala cupo nuevo", async () => {
  const d = await dueno(); await d("/admin/confirmar", { m: "POST", b: { pass: "clave-del-dueno-1" } });
  const { c } = await cuenta();
  let p = (await pagar(c, "personal")).j.id;
  assert.equal((await aprobar(d, p)).s, 200);
  const r1 = await c("/cotizar", { m: "POST", b: { request_id: "req-" + uniq(), images: PAR_FOTOS, params: { notas: "taladro parkside" } } });
  assert.equal(r1.s, 200, JSON.stringify(r1.j));
  const antes = (await c("/me")).j.me;
  assert.equal(antes.usadas, 1);
  p = (await pagar(c, "personal")).j.id;
  assert.equal((await aprobar(d, p)).s, 200);
  const despues = (await c("/me")).j.me;
  assert.equal(despues.usadas, 1, "el cupo usado se mantiene");
  assert.ok(despues.vence - antes.vence > 29 * 864e5, "se sumaron 30 días");
  // el dueño suma días a mano: tampoco reinicia el cupo
  await darPlan(despues.cuenta, undefined, 7);
  assert.equal((await c("/me")).j.me.usadas, 1);
});

/* ---------- P0-05: permisos de plan ---------- */
test("Guardar en la nube (/state) es solo de Emprendedor y Negocio; leer siempre se puede", async () => {
  const { c, me } = await cuenta();
  assert.equal((await c("/state", { m: "PUT", b: { cuenta: me.cuenta, base: 0, data: {} } })).s, 403);
  assert.equal((await c("/state")).s, 200);
  await darPlan(me.cuenta, "emp");
  const r1 = await c("/state", { m: "PUT", b: { cuenta: me.cuenta, base: 0, data: { "altoque.v2.inv": "[]" } } });
  assert.equal(r1.s, 200); assert.equal(r1.j.v, 1, "la versión la pone el servidor");
  // otro aparato con una versión vieja no pisa los datos
  const r = await c("/state", { m: "PUT", b: { cuenta: me.cuenta, base: 0, data: {} } });
  assert.equal(r.s, 409); assert.equal(r.j.codigo, "conflicto");
  assert.equal((await c("/state", { m: "PUT", b: { cuenta: me.cuenta, base: 1, data: { "altoque.v2.inv": "[1]" } } })).s, 200);
});
test("Live: plan gratis 403; plan Negocio crea enlace y el código se guarda solo como huella", async () => {
  const { c, me } = await cuenta();
  assert.equal((await c("/live/token", { m: "POST" })).s, 403);
  await darPlan(me.cuenta, "neg");
  const t = (await c("/live/token", { m: "POST" })).j.token;
  assert.match(t, /^[0-9a-f]{20}$/);
  const guardado = JSON.parse(sql(`SELECT live_token FROM usuarios WHERE id='${me.cuenta}'`))[0].results[0].live_token;
  assert.notEqual(guardado, t);
  const push = await fetch(B + "/live/push", { method: "POST", headers: { "content-type": "application/json", origin: "https://www.tiktok.com" }, body: JSON.stringify({ token: t, items: [{ autor: "a", texto: "mío 120" }] }) });
  assert.equal(push.status, 200);
  const feed = (await c("/live/feed")).j.items;
  assert.equal(feed.length, 1); assert.equal(feed[0].texto, "mío 120");
});

/* ---------- P0-06/07/09: cotizaciones ---------- */
test("Cotizar: repetir el mismo request_id no cobra dos veces y devuelve lo mismo", async () => {
  const { c } = await cuenta();
  const id = "req-" + uniq();
  const b = { request_id: id, images: PAR_FOTOS, params: { notas: "taladro parkside " + uniq() } };
  const r1 = await c("/cotizar", { m: "POST", b });
  const r2 = await c("/cotizar", { m: "POST", b });
  assert.equal(r1.s, 200); assert.equal(r2.s, 200); assert.equal(r1.j.id, r2.j.id);
  assert.equal((await c("/me")).j.me.usadas, 1);
  const e = (await c("/cotizar/estado?id=" + id)).j;
  assert.equal(e.estado, "completada"); assert.equal(e.resultado.id, r1.j.id);
});
test("Dos pedidos iguales al mismo tiempo: uno espera (409 procesando), se cobra uno", async () => {
  const { c } = await cuenta();
  const b = { request_id: "req-" + uniq(), images: PAR_FOTOS, params: { notas: "LENTO taladro" } };
  const rs = await Promise.all([c("/cotizar", { m: "POST", b }), c("/cotizar", { m: "POST", b })]);
  assert.deepEqual(rs.map((r) => r.s).sort(), [200, 409]);
  assert.equal(rs.find((r) => r.s === 409).j.codigo, "procesando");
  assert.equal((await c("/me")).j.me.usadas, 1);
});
test("Respuesta sin precios útiles: no_cotizable; no se descuenta en ningún plan", async () => {
  const p = await cuenta(); await darPlan(p.me.cuenta, "personal");
  const r = await p.c("/cotizar", { m: "POST", b: { request_id: "req-" + uniq(), images: PAR_FOTOS, params: { notas: "SINPRECIO cosa" } } });
  assert.equal(r.s, 200); assert.equal(r.j.noCotizable, true); assert.equal(r.j.cobrada, false);
  assert.equal((await p.c("/me")).j.me.usadas, 0);
  const { c } = await cuenta();
  const g = await c("/cotizar", { m: "POST", b: { request_id: "req-" + uniq(), images: PAR_FOTOS, params: { notas: "SINPRECIO cosa" } } });
  assert.equal(g.s, 200); assert.equal(g.j.noCotizable, true); assert.equal(g.j.cobrada, false);
  assert.equal((await c("/me")).j.me.usadas, 0, "en el Gratis solo cuentan errores de imagen y resultados útiles");
});
test("Respuesta rara de la IA se limpia: textos cortados, sin HTML, números válidos, fuentes reales", async () => {
  const { c } = await cuenta();
  const r = await c("/cotizar", { m: "POST", b: { request_id: "req-" + uniq(), images: PAR_FOTOS, params: { notas: "RARO cosa" } } });
  assert.equal(r.s, 200, JSON.stringify(r.j));
  const x = JSON.parse(r.j.text);
  assert.ok(x.producto.length <= 80 && !/[<>]/.test(x.producto));
  assert.ok(x.confianza <= 100);
  assert.ok(["alta", "media", "baja"].includes(x.nivel));
  assert.ok(x.precio_nuevo_bs.min <= x.precio_nuevo_bs.max);
  assert.ok(x.precio_nuevo_bs.tipico >= 0);
  assert.ok(x.beneficios.length <= 5 && x.beneficios.every((b) => b.length <= 30));
  assert.ok(x.fuentes.every((f) => f.url.startsWith("https://")));
});
test("Nivel alta solo con fuente local real: la fuente inventada se quita y baja a media", async () => {
  const { c } = await cuenta();
  const r = await c("/cotizar", { m: "POST", b: { request_id: "req-" + uniq(), images: PAR_FOTOS, params: { notas: "taladro" } } });
  const x = JSON.parse(r.j.text);
  assert.ok(!x.fuentes.some((f) => f.url.includes("inventada")), "la URL que la búsqueda no devolvió no aparece");
  assert.equal(x.nivel, "media");
});
test("Fallo del proveedor: 502 con código; el cupo se devuelve en todos los planes", async () => {
  const p = await cuenta(); await darPlan(p.me.cuenta, "personal");
  const r = await p.c("/cotizar", { m: "POST", b: { request_id: "req-" + uniq(), images: PAR_FOTOS, params: { notas: "ERROR500" } } });
  assert.equal(r.s, 502); assert.equal(r.j.codigo, "proveedor"); assert.equal(r.j.cobrada, false);
  assert.equal((await p.c("/me")).j.me.usadas, 0);
  const { c } = await cuenta();
  const g = await c("/cotizar", { m: "POST", b: { request_id: "req-" + uniq(), images: PAR_FOTOS, params: { notas: "ERROR500" } } });
  assert.equal(g.s, 502); assert.equal(g.j.cobrada, false); assert.match(g.j.error, /No se descontó/);
  assert.equal((await c("/me")).j.me.usadas, 0);
});
test("Catálogo compartido: foto sola se reutiliza; con otro dólar o con notas/precios vistos NO", async () => {
  const d = await dueno(); await d("/admin/confirmar", { m: "POST", b: { pass: "clave-del-dueno-1" } });
  await d("/admin/catalogo/borrar", { m: "POST", b: { todo: true } });
  const a = await cuenta(), b = await cuenta(), e = await cuenta(), f = await cuenta();
  const q = (cl, params) => cl.c("/cotizar", { m: "POST", b: { request_id: "req-" + uniq(), images: PAR_FOTOS, params: { tc: 12.5, ...params } } });
  const r1 = await q(a, {});
  assert.equal(r1.s, 200, JSON.stringify(r1.j));
  assert.ok(!JSON.parse(r1.j.text).reutilizado);
  const r2 = await q(b, {});
  assert.equal(JSON.parse(r2.j.text).reutilizado, true, "mismo modelo, ciudad y dólar: se reutiliza");
  const r3 = await q(e, { tc: 10 });
  assert.ok(!JSON.parse(r3.j.text).reutilizado, "otro dólar: no se reutiliza el cálculo de otro cliente");
  const r4 = await q(f, { vistos: [123] });
  assert.ok(!JSON.parse(r4.j.text).reutilizado, "con precios vistos por el usuario: no se usa ni se guarda");
  const cat = (await d("/admin/catalogo")).j.filas;
  assert.ok(cat.every((x) => x.clave.startsWith("v3|original|")));
  assert.equal(cat.length, 2, "se guardaron solo los dos resultados sin datos privados (dólar 12,5 y dólar 10)");
});
test("Foto que no es imagen de verdad se rechaza", async () => {
  const { c } = await cuenta();
  const r = await c("/cotizar", { m: "POST", b: { request_id: "req-" + uniq(), images: ["data:image/jpeg;base64,QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVo=", PAR_FOTOS[1]], params: {} } });
  assert.equal(r.s, 400); assert.equal(r.j.codigo, "foto");
});
test("Reportar error de identificación llega al panel del dueño", async () => {
  const { c } = await cuenta();
  const r = await c("/cotizar", { m: "POST", b: { request_id: "req-" + uniq(), images: PAR_FOTOS, params: { notas: "taladro" } } });
  assert.equal((await c("/reporte", { m: "POST", b: { id: r.j.id, motivo: "no es ese modelo" } })).s, 200);
  const d = await dueno();
  assert.ok((await d("/admin/resumen")).j.denuncias.some((x) => x.motivo === "no es ese modelo"));
});

/* ---------- P0-08: presupuesto ---------- */
test("Presupuesto: el cupo de los gratis se llena y se pausan, pero los pagados siguen", async () => {
  const dia = new Date(Date.now() - 4 * 36e5).toISOString().slice(0, 10);
  const g = await cuenta(), p = await cuenta();
  await darPlan(p.me.cuenta, "personal");
  sql(`INSERT INTO presup (k, micro) VALUES ('d${dia}', 1150000), ('dg${dia}', 1150000) ON CONFLICT(k) DO UPDATE SET micro=excluded.micro`);
  const rg = await g.c("/cotizar", { m: "POST", b: { request_id: "req-" + uniq(), images: PAR_FOTOS, params: { notas: "taladro" } } });
  assert.equal(rg.s, 503); assert.equal(rg.j.codigo, "presupuesto");
  assert.equal((await g.c("/me")).j.me.usadas, 0, "al gratis no se le descontó");
  const rp = await p.c("/cotizar", { m: "POST", b: { request_id: "req-" + uniq(), images: PAR_FOTOS, params: { notas: "taladro" } } });
  assert.equal(rp.s, 200, JSON.stringify(rp.j));
  const d = await dueno(); const gs = (await d("/admin/resumen")).j.gasto;
  assert.ok(gs.hoy > 1.15 && gs.hoy < 1.23, "la reserva se ajustó al costo real: " + gs.hoy);
  assert.ok(Math.abs(gs.hoyGratis - 1.15) < 0.001, "lo del pagado no se cuenta en el cupo de los gratis: " + gs.hoyGratis);
  assert.equal(gs.alerta, null);
  sql(`UPDATE presup SET micro=1950000 WHERE k='d${dia}'`);
  assert.equal((await d("/admin/resumen")).j.gasto.alerta, "rojo");
  sql(`UPDATE presup SET micro=0 WHERE k IN ('d${dia}', 'dg${dia}')`);
});
test("Cupo atómico: 5 pedidos a la vez de un gratis, como máximo 3 pasan", async () => {
  const { c } = await cuenta();
  const rs = await Promise.all([1, 2, 3, 4, 5].map(() => c("/cotizar", { m: "POST", b: { request_id: "req-" + uniq(), images: PAR_FOTOS, params: { notas: "taladro " + uniq() } } })));
  assert.ok(rs.filter((r) => r.s === 200).length <= 3);
  assert.ok((await c("/me")).j.me.usadas <= 3);
});
