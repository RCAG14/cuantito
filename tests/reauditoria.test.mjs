// Pruebas de regresión de la reauditoría del PR #2 (R2-01 a R2-08). Se corren con bash tests/correr.sh.
// Servidor A (8788): el normal, con fallas simuladas a pedido. Servidor B (8787): con Turnstile y aprobación manual (piloto) activos.
import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { PAR_FOTOS, CODIGO, CLAVE_DUENO, uniq, tel, png, PNG_BYTES, totp, servidor } from "./ayuda.mjs";

const A = servidor("http://127.0.0.1:8788", process.env.PERSIST);
const S = servidor("http://127.0.0.1:8787", process.env.PERSIST_B);
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
const FALLO = (punto) => ({ "x-prueba-fallo": punto });
const LEASE = Number(process.env.LEASE_COTIZAR_MS || 8000);
let diaN = 0;
const diaPrueba = () => ({ "x-prueba-dia": "2031-01-" + String(++diaN).padStart(2, "0") }); // un día propio por prueba (presupuesto aislado)
const microDia = (h) => (A.sql(`SELECT micro FROM presup WHERE k='d${h["x-prueba-dia"]}'`)[0] || { micro: 0 }).micro;
const usadas = async (c) => (await c("/me")).j.me.usadas;
async function pagada(srv = A, plan = "personal") { const x = await srv.cuenta(); await srv.darPlan(x.me.cuenta, plan); return x; }

/* ---------- R2-01: inventario guardado de forma atómica ---------- */
test("R2-01 la versión la pone el servidor; no se pisa; esquema; datos de otra cuenta se rechazan", async () => {
  const { c, me } = await pagada(A, "emp");
  const put = (base, data, cuenta = me.cuenta, h) => c("/state", { m: "PUT", b: { cuenta, base, data }, h });
  const otra = await put(0, { "altoque.v2.inv": "[9]" }, "otra-cuenta-123");
  assert.equal(otra.s, 409); assert.equal(otra.j.codigo, "otra_cuenta");
  const r1 = await put(0, { "altoque.v2.inv": "[1]" }); assert.equal(r1.s, 200); assert.equal(r1.j.v, 1);
  assert.equal((await put(1, { "hackeo": "x" })).s, 400, "claves fuera del esquema");
  assert.equal((await put(1, { "altoque.v2.inv": 5 })).s, 400, "valores que no son texto");
  // tres aparatos guardan a la vez sobre la misma versión: gana uno, los otros reciben «conflicto» con la versión nueva
  const rs = await Promise.all([1, 2, 3].map((n) => put(1, { "altoque.v2.inv": `[${n}${n}]` })));
  const bien = rs.filter((r) => r.s === 200);
  assert.equal(bien.length, 1, rs.map((r) => r.s).join(","));
  assert.ok(rs.filter((r) => r.s === 409).every((r) => r.j.codigo === "conflicto" && r.j.v === 2));
  const g = (await c("/state")).j;
  assert.equal(g.v, 2); assert.equal(g.data["altoque.v2.inv"], JSON.parse(JSON.stringify(g.data))["altoque.v2.inv"]);
  assert.ok(["[11]", "[22]", "[33]"].includes(g.data["altoque.v2.inv"]), "el contenido es el del ganador, con su versión");
});
test("R2-01 si el guardado se corta a la mitad no queda nada a medias (versión y contenido siguen juntos)", async () => {
  const { c, me } = await pagada(A, "emp");
  const grande = "x".repeat(1_200_000); // más de una parte en la base
  assert.equal((await c("/state", { m: "PUT", b: { cuenta: me.cuenta, base: 0, data: { "altoque.v2.inv": grande } } })).s, 200);
  const r = await c("/state", { m: "PUT", b: { cuenta: me.cuenta, base: 1, data: { "altoque.v2.inv": "[nuevo]" } }, h: FALLO("state") });
  assert.equal(r.s, 500);
  const g = (await c("/state")).j;
  assert.equal(g.v, 1); assert.equal(g.data["altoque.v2.inv"].length, grande.length, "sigue lo de antes, completo");
  const r2 = await c("/state", { m: "PUT", b: { cuenta: me.cuenta, base: 1, data: { "altoque.v2.inv": "[nuevo]" } } });
  assert.equal(r2.s, 200); assert.equal(r2.j.v, 2);
});
test("R2-01 base de una versión anterior (sin versión anotada): vale la versión del documento guardado", async () => {
  const { c, me } = await pagada(A, "emp");
  assert.equal((await c("/state", { m: "PUT", b: { cuenta: me.cuenta, base: 0, data: { "altoque.v2.inv": "[1]" } } })).j.v, 1);
  A.sql(`DELETE FROM estado_v WHERE uid='${me.cuenta}'`);
  const g = (await c("/state")).j;
  assert.equal(g.v, 1); assert.equal(g.data["altoque.v2.inv"], "[1]");
  assert.equal((await c("/state", { m: "PUT", b: { cuenta: me.cuenta, base: 0, data: {} } })).s, 409, "no se puede pisar con base 0");
  assert.equal((await c("/state", { m: "PUT", b: { cuenta: me.cuenta, base: 1, data: { "altoque.v2.inv": "[2]" } } })).j.v, 2);
});

/* ---------- R2-03: una cotización = un cobro, pase lo que pase ---------- */
test("R2-03 sin número de cotización no se cotiza; el mismo número con otra foto o datos se rechaza", async () => {
  const { c } = await A.cuenta();
  const r = await c("/cotizar", { m: "POST", b: { images: PAR_FOTOS, params: { notas: "taladro" } } });
  assert.equal(r.s, 400); assert.equal(r.j.codigo, "sin_id");
  const id = "req-" + uniq() + uniq();
  assert.equal((await c("/cotizar", { m: "POST", b: { request_id: id, images: PAR_FOTOS, params: { notas: "taladro" } } })).s, 200);
  const otro = await c("/cotizar", { m: "POST", b: { request_id: id, images: PAR_FOTOS, params: { notas: "licuadora" } } });
  assert.equal(otro.s, 422); assert.equal(otro.j.codigo, "id_reusado");
  assert.equal(await usadas(c), 1);
});
test("R2-03 cancelar de verdad: el cupo se devuelve y el resultado que llega tarde no se guarda", async () => {
  const { c } = await A.cuenta();
  const id = "req-" + uniq() + uniq();
  const enCurso = c("/cotizar", { m: "POST", b: { request_id: id, images: PAR_FOTOS, params: { notas: "LENTO taladro" } } });
  await esperar(1500);
  const can = await c("/cotizar/cancelar", { m: "POST", b: { id } });
  assert.equal(can.s, 200); assert.equal(can.j.estado, "cancelada");
  assert.equal(can.j.me.usadas, 0, "el cupo se devolvió al cancelar");
  await enCurso;
  assert.equal(await usadas(c), 0, "terminar tarde no vuelve a descontar");
  assert.equal((await c("/cotizar/estado?id=" + id)).j.estado, "cancelada");
});
test("R2-03 el servidor se cae después de reservar: al vencer el plazo se devuelve el cupo y el mismo número se puede reintentar", async () => {
  const { c } = await A.cuenta();
  const b = { request_id: "req-" + uniq() + uniq(), images: PAR_FOTOS, params: { notas: "taladro " + uniq() } };
  assert.equal((await c("/cotizar", { m: "POST", b, h: FALLO("tras-reserva") })).s, 500);
  assert.equal(await usadas(c), 1, "mientras tanto queda reservado");
  assert.equal((await c("/cotizar", { m: "POST", b })).s, 409, "dentro del plazo no se duplica");
  await esperar(LEASE + 600);
  const e = (await c("/cotizar/estado?id=" + b.request_id)).j;
  assert.equal(e.estado, "abandonada"); assert.equal(e.me.usadas, 0);
  const r = await c("/cotizar", { m: "POST", b });
  assert.equal(r.s, 200, JSON.stringify(r.j)); assert.equal(await usadas(c), 1, "se cobra una sola vez");
});
test("R2-03 si falla guardar el cierre: 502 «guardar», cupo devuelto y se puede reintentar", async () => {
  const { c } = await A.cuenta();
  const b = { request_id: "req-" + uniq() + uniq(), images: PAR_FOTOS, params: { notas: "taladro " + uniq() } };
  const r = await c("/cotizar", { m: "POST", b, h: FALLO("final") });
  assert.equal(r.s, 502); assert.equal(r.j.codigo, "guardar");
  assert.equal(await usadas(c), 0);
  assert.equal((await c("/cotizar", { m: "POST", b })).s, 200); assert.equal(await usadas(c), 1);
});
test("R2-03 si falla la reserva: 503, nada descontado ni reservado", async () => {
  const { c } = await A.cuenta(); const h = { ...diaPrueba(), ...FALLO("reserva") };
  const r = await A.cotizar(c, "taladro", {}, h);
  assert.equal(r.s, 503); assert.equal(r.j.codigo, "reserva");
  assert.equal(await usadas(c), 0); assert.equal(microDia(h), 0);
});

/* ---------- R2-04: presupuesto con límite real ---------- */
test("R2-04 una llamada cortada sin saber el costo se cuenta como la reserva entera, no como 0", async () => {
  const { c } = await pagada(); const h = diaPrueba();
  const r = await A.cotizar(c, "CORTE taladro", {}, h);
  assert.equal(r.s, 502); assert.equal(await usadas(c), 0, "al cliente no se le descuenta");
  assert.ok(microDia(h) >= 100000, "se anotó al menos US$ 0,10: " + microDia(h));
});
test("R2-04 la reserva es un límite real: dos a la vez cerca del tope, pasa una sola", async () => {
  const a = await pagada(), b = await pagada(); const h = diaPrueba();
  A.sql(`INSERT INTO presup (k, micro) VALUES ('d${h["x-prueba-dia"]}', 1850000)`);
  const rs = await Promise.all([A.cotizar(a.c, "LENTO taladro", {}, h), A.cotizar(b.c, "LENTO taladro", {}, h)]);
  assert.deepEqual(rs.map((r) => r.s).sort(), [200, 503], JSON.stringify(rs.map((r) => r.j)));
  assert.equal(rs.find((r) => r.s === 503).j.codigo, "presupuesto");
  assert.ok(microDia(h) <= 2000000, "nunca pasa del tope diario (US$ 2)");
});
test("R2-04 una búsqueda carísima se anota entera y frena las siguientes", async () => {
  const { c } = await pagada(); const h = diaPrueba();
  A.sql(`INSERT INTO presup (k, micro) VALUES ('d${h["x-prueba-dia"]}', 1750000)`);
  assert.equal((await A.cotizar(c, "CARO taladro", {}, h)).s, 200);
  assert.ok(microDia(h) >= 1940000, "el costo real (más que la reserva) quedó anotado: " + microDia(h));
  const r = await A.cotizar(c, "taladro otro", {}, h);
  assert.equal(r.s, 503); assert.equal(r.j.codigo, "presupuesto");
});
test("R2-04 el panel distingue gasto de hoy, acumulado y disponible; conciliar con la consola", async () => {
  const d = await A.confirmar();
  const g = (await d("/admin/resumen")).j.gasto;
  for (const k of ["hoy", "diario", "total", "totalMax", "disponible", "hoyGratis", "inciertos", "inciertosUSD"]) assert.equal(typeof g[k], "number", k);
  assert.ok(Math.abs(g.disponible - Math.max(0, g.totalMax - g.total)) < 1e-6);
  assert.equal((await d("/admin/gasto", { m: "POST", b: { totalUSD: -1 } })).s, 400);
  const r = await d("/admin/gasto", { m: "POST", b: { totalUSD: 1.25 } });
  assert.equal(r.s, 200); assert.equal(r.j.gasto.total, 1.25); assert.equal(r.j.gasto.inciertos, 0);
});

/* ---------- R2-07: pagos ---------- */
test("R2-07 comprobante cortado, muy chico o que no es foto se rechaza; un corte a la mitad no deja un pago sin foto", async () => {
  const { c } = await A.cuenta();
  assert.equal((await A.pagar(c, "personal", PNG_BYTES.subarray(0, PNG_BYTES.length - 20))).s, 400, "cortado");
  assert.equal((await A.pagar(c, "personal", png(50, 50))).s, 400, "muy chico");
  assert.equal((await A.pagar(c, "personal", crypto.randomBytes(3000))).s, 400, "no es foto");
  assert.equal((await A.pagar(c, "personal", PNG_BYTES, FALLO("pago"))).s, 500);
  assert.equal((await c("/me")).j.pagoPendiente, null, "no quedó un pago pendiente sin su foto");
  assert.equal((await A.pagar(c, "personal")).s, 200);
});
test("R2-07 aprobar exige banco, el monto completo y la fecha; banco + operación no se repite", async () => {
  const d = await A.confirmar();
  const x = await A.cuenta(), y = await A.cuenta();
  const p = (await A.pagar(x.c, "personal")).j.id, q = (await A.pagar(y.c, "personal")).j.id;
  assert.equal((await A.aprobar(d, p, { banco: "" })).s, 400, "sin banco");
  const poco = await A.aprobar(d, p, { monto: 39 });
  assert.equal(poco.s, 400, "menos de lo que cuesta"); assert.match(poco.j.error, /39/);
  assert.equal((await A.aprobar(d, p, { monto: 1 })).s, 400, "1 Bs nunca activa un plan");
  assert.equal((await A.aprobar(d, p, { fecha: "" })).s, 400, "sin fecha");
  assert.equal((await A.aprobar(d, p, { fecha: "2020-01-01" })).s, 400, "fecha vieja");
  const ref = "OP" + uniq().toUpperCase();
  assert.equal((await A.aprobar(d, p, { ref, monto: 49 })).s, 200);
  assert.equal((await x.c("/me")).j.me.plan, "personal");
  assert.equal((await A.aprobar(d, q, { ref })).s, 409, "mismo banco y número");
  assert.equal((await A.aprobar(d, q, { ref, banco: "bcp" })).s, 200, "el mismo número en otro banco es otro depósito");
});
test("R2-07 revertir un pago: la cuenta vuelve a como estaba y la comisión sin pagar se anula", async () => {
  const d = await A.confirmar(), af = "RV" + uniq().toUpperCase();
  await d("/admin/afiliado", { m: "POST", b: { codigo: af, nombre: "Paquetería", wa: "78888888" } });
  const { c } = await A.cuenta("personal", { ref: af });
  const p = (await A.pagar(c, "pro")).j.id;
  assert.equal((await A.aprobar(d, p)).s, 200);
  assert.equal((await c("/me")).j.me.plan, "pro");
  assert.equal((await d("/admin/resumen")).j.afiliados.find((a) => a.codigo === af).debe, 20);
  assert.equal((await d("/admin/pago", { m: "POST", b: { id: p, accion: "revertir" } })).s, 400, "pide el motivo");
  const r = await d("/admin/pago", { m: "POST", b: { id: p, accion: "revertir", motivo: "devolución" } });
  assert.equal(r.s, 200); assert.equal(r.j.comisionYaPagada, false);
  const yo = (await c("/me")).j.me;
  assert.equal(yo.plan, "gratis", "volvió al plan de antes");
  assert.equal((await d("/admin/resumen")).j.afiliados.find((a) => a.codigo === af).debe, 0, "la comisión se anuló");
  assert.equal((await d("/admin/pago", { m: "POST", b: { id: p, accion: "revertir", motivo: "otra vez" } })).s, 409);
});
test("R2-07 el dueño puede quitar días (sin dejar la fecha antes de hoy)", async () => {
  const { c, me } = await pagada();
  const d = await A.confirmar(), v0 = (await c("/me")).j.me.vence;
  assert.equal((await d("/admin/usuario", { m: "POST", b: { id: me.cuenta, dias: -7 } })).s, 200);
  const v1 = (await c("/me")).j.me.vence;
  assert.ok(Math.abs(v0 - v1 - 7 * 864e5) < 6e4, "se quitaron 7 días");
  const t0 = Date.now() - 2000;
  await d("/admin/usuario", { m: "POST", b: { id: me.cuenta, dias: -400 } });
  const vence = A.sql(`SELECT vence FROM usuarios WHERE id='${me.cuenta}'`)[0].vence;
  assert.ok(vence >= t0 && vence <= Date.now() + 2000, "como mucho vence ahora, no meses atrás: " + (vence - t0));
  assert.equal((await c("/me")).j.me.plan, "gratis", "y la cuenta queda como gratis");
});

/* ---------- R2-08: contraseña ---------- */
test("R2-08 cambiar la contraseña cierra los otros aparatos y desconecta el lector del live", async () => {
  const { c, me, wa } = await pagada(A, "neg");
  assert.equal((await c("/live/token", { m: "POST" })).s, 200);
  const otro = A.cli(); assert.equal((await otro("/login", { m: "POST", b: { wa, pass: "clave-segura-123" } })).s, 200);
  assert.equal((await c("/cuenta/clave", { m: "POST", b: { actual: "mala-clave-000", nueva: "clave-nueva-456" } })).s, 401);
  assert.equal((await c("/cuenta/clave", { m: "POST", b: { actual: "clave-segura-123", nueva: "corta" } })).s, 400);
  assert.equal((await c("/cuenta/clave", { m: "POST", b: { actual: "clave-segura-123", nueva: "clave-nueva-456" } })).s, 200);
  assert.equal((await otro("/me")).s, 401, "el otro aparato quedó fuera");
  assert.equal((await c("/me")).s, 200, "este aparato sigue con una sesión nueva");
  assert.equal(A.sql(`SELECT live_token FROM usuarios WHERE id='${me.cuenta}'`)[0].live_token, null);
  assert.equal((await A.cli()("/login", { m: "POST", b: { wa, pass: "clave-segura-123" } })).s, 401);
  assert.equal((await A.cli()("/login", { m: "POST", b: { wa, pass: "clave-nueva-456" } })).s, 200);
});
test("R2-08 medir PBKDF2 en el servidor", async () => {
  const d = await A.dueno(); const r = (await d("/admin/pbkdf2")).j;
  assert.equal(r.actual, 100000); assert.equal(typeof r.ms100k, "number"); assert.equal(typeof r.ms600k, "number");
});

/* ---------- Servidor B: Turnstile, piloto y dueño ---------- */
test("R2-08 (B) activar el dueño sobre una cuenta que ocupó su número: contraseña nueva y se cierran las sesiones viejas", async () => {
  // una cuenta creada con una versión anterior con el número del dueño (contraseña conocida por quien la ocupó)
  const sal = "salvieja1", hash = crypto.pbkdf2Sync("clave-del-intruso", sal, 100000, 32, "sha256").toString("hex"), id = "legado" + uniq();
  S.sql(`INSERT INTO usuarios (id, wa, negocio, email, tipo, sal, hash, plan, plan_pedido, desde, vence, inicio, usadas, mes, ref, admin, creado) VALUES ('${id}', '64047012', 'Ocupado', 'ocupa${uniq()}@gmail.com', 'personal', '${sal}', '${hash}', 'gratis', NULL, 0, 0, NULL, 0, '', NULL, 0, ${Date.now()})`);
  const intruso = S.cli(); assert.equal((await intruso("/login", { m: "POST", b: { wa: "64047012", pass: "clave-del-intruso" } })).s, 200);
  const yo = S.cli();
  assert.equal((await yo("/dueno/activar", { m: "POST", b: { wa: "64047012", codigo: "codigo-malo-1234567", pass: CLAVE_DUENO } })).s, 403);
  assert.equal((await yo("/dueno/activar", { m: "POST", b: { wa: "64047012", codigo: CODIGO, pass: "corta" } })).s, 400, "contraseña fuerte");
  const r = await yo("/dueno/activar", { m: "POST", b: { wa: "64047012", codigo: CODIGO, pass: CLAVE_DUENO } });
  assert.equal(r.s, 200, JSON.stringify(r.j)); assert.match(r.j.email, /^ocupa/, "avisa qué correo tenía la cuenta, para revisarlo");
  assert.equal((await intruso("/me")).s, 401, "la sesión del que la ocupó se cerró");
  assert.equal((await S.cli()("/login", { m: "POST", b: { wa: "64047012", pass: "clave-del-intruso" } })).s, 401);
  assert.equal((await yo("/me")).j.me.admin, true);
  assert.equal((await yo("/dueno/activar", { m: "POST", b: { wa: "64047012", codigo: CODIGO, pass: CLAVE_DUENO } })).s, 403, "con un dueño ya activo no sirve otra vez");
});
test("R2-05 (B) Turnstile: sin token, token de otro sitio o de otra acción no registra; token bueno sí", async () => {
  assert.equal((await S.cli()("/config")).j.turnstile, "sitio-turnstile-prueba");
  const alta = (turnstile) => S.cli()("/signup", { m: "POST", b: { tipo: "personal", negocio: "X", email: uniq() + "@gmail.com", wa: tel(), pass: "clave-segura-123", turnstile } });
  for (const t of [undefined, "", "token-falso", "otro-host", "otra-accion"]) { const r = await alta(t); assert.equal(r.s, 403, String(t)); assert.equal(r.j.codigo, "turnstile"); }
  assert.equal((await alta("ok-signup")).s, 200);
});
test("R2-08 (B) piloto: una cuenta nueva gratis no cotiza hasta que el dueño la aprueba", async () => {
  const { c, me } = await S.cuenta("personal", { turnstile: "ok-signup" });
  const r = await S.cotizar(c, "taladro");
  assert.equal(r.s, 403); assert.equal(r.j.codigo, "aprobacion");
  const d = await S.confirmar();
  assert.equal((await d("/admin/usuario", { m: "POST", b: { id: me.cuenta, aprobar: true } })).s, 200);
  assert.equal((await S.cotizar(c, "taladro")).s, 200);
});
test("R2-08 (B) verificación en 2 pasos del dueño con códigos de recuperación de un solo uso", async () => {
  const d = await S.confirmar();
  const ini = (await d("/admin/2fa/iniciar", { m: "POST" })).j;
  assert.match(ini.secreto, /^[A-Z2-7]{32}$/); assert.match(ini.url, /^otpauth:\/\/totp\//);
  assert.equal((await d("/admin/2fa/activar", { m: "POST", b: { codigo: "000000" === totp(ini.secreto) ? "111111" : "000000" } })).s, 400);
  const act = await d("/admin/2fa/activar", { m: "POST", b: { codigo: totp(ini.secreto) } });
  assert.equal(act.s, 200); assert.equal(act.j.codigos.length, 8);
  const sin = await S.cli()("/login", { m: "POST", b: { wa: "64047012", pass: CLAVE_DUENO } });
  assert.equal(sin.s, 401); assert.equal(sin.j.codigo, "totp", "la contraseña sola ya no basta");
  assert.equal((await S.cli()("/login", { m: "POST", b: { wa: "64047012", pass: CLAVE_DUENO, totp: totp(ini.secreto) } })).s, 200);
  const rec = act.j.codigos[0];
  assert.equal((await S.cli()("/login", { m: "POST", b: { wa: "64047012", pass: CLAVE_DUENO, totp: rec } })).s, 200, "código de recuperación");
  assert.equal((await S.cli()("/login", { m: "POST", b: { wa: "64047012", pass: CLAVE_DUENO, totp: rec } })).s, 401, "sirve una sola vez");
  const seg = (await d("/admin/resumen")).j.seguridad;
  assert.equal(seg.dosPasos, true); assert.equal(seg.recuperacion, 7); assert.equal(seg.turnstile, true); assert.equal(seg.piloto, true);
  await d("/admin/confirmar", { m: "POST", b: { pass: CLAVE_DUENO } });
  assert.equal((await d("/admin/2fa/desactivar", { m: "POST", b: { codigo: totp(ini.secreto) } })).s, 200);
});
