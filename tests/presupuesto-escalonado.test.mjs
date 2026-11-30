// Presupuesto escalonado por cotización y reglas de calidad (IA simulada, no gasta saldo). Se corre con bash tests/correr.sh.
// Cada cotización reserva US$ 0,10. Solo si las fuentes no alcanzan o se contradicen, amplía hasta US$ 0,30 para una segunda vuelta.
// Se prueba con los dos motores: el 1.2 (por defecto: búsquedas en paralelo) y el 1.1 (anterior, queda de respaldo con MOTOR=1.1).
import { test } from "node:test";
import assert from "node:assert/strict";
import { PAR_FOTOS, servidor, JPG } from "./ayuda.mjs";

const A = servidor("http://127.0.0.1:8788", process.env.PERSIST);
let diaN = 0;
const diaPrueba = (motor) => ({ "x-prueba-dia": "2032-02-" + String(++diaN).padStart(2, "0"), "x-prueba-motor": motor }); // un día propio por prueba
const micro = (k) => (A.sql(`SELECT micro FROM presup WHERE k='${k}'`)[0] || { micro: 0 }).micro;
const microDia = (h) => micro("d" + h["x-prueba-dia"]);
const usadas = async (c) => (await c("/me")).j.me.usadas;
const ultima = (uid) => A.sql(`SELECT version, busquedas, usd, ok, tiempos FROM cotizaciones WHERE uid='${uid}' ORDER BY ts DESC LIMIT 1`)[0];
const reservaIntento = (uid) => A.sql(`SELECT res_micro, real_micro, estado FROM intentos WHERE uid='${uid}' ORDER BY ts DESC LIMIT 1`)[0];
async function pagada() { const x = await A.cuenta(); await A.darPlan(x.me.cuenta, "personal"); return x; }
const resultado = (r) => JSON.parse(r.j.text);
const esperar = (ms) => new Promise((ok) => setTimeout(ok, ms));

for (const motor of ["1.2", "1.1"]) {
  const V = "motor-" + motor;
  test(`[${V}] Con fuentes suficientes NO se amplía: reserva solo US$ 0,10 y se cobra lo real`, async () => {
    const { c, me } = await pagada(); const h = diaPrueba(motor);
    const r = await A.cotizar(c, "taladro normal", {}, h);
    assert.equal(r.s, 200, JSON.stringify(r.j));
    const u = ultima(me.cuenta), it = reservaIntento(me.cuenta);
    assert.equal(u.version, V, "sin segunda vuelta");
    assert.equal(it.res_micro, 100000, "solo la reserva base");
    assert.ok(microDia(h) > 0 && microDia(h) < 100000, "queda anotado el costo real, no la reserva: " + microDia(h));
  });

  test(`[${V}] Con una sola fuente se amplía la investigación y mejora el resultado (sin pasar de US$ 0,30)`, async () => {
    const { c, me } = await pagada(); const h = diaPrueba(motor);
    const r = await A.cotizar(c, "POCAS taladro", {}, h);
    assert.equal(r.s, 200, JSON.stringify(r.j));
    const x = resultado(r), u = ultima(me.cuenta), it = reservaIntento(me.cuenta);
    assert.equal(u.version, V + "+ampliada:si");
    // 1.2 (30-nov): la segunda vuelta queda dentro de US$ 0,12 (umbral de precaución); 1.1 sigue con su tope de US$ 0,30
    const tope = motor === "1.1" ? 300000 : 120000;
    assert.equal(it.res_micro, tope, "la reserva subió solo para esta cotización");
    assert.ok(it.real_micro <= tope && microDia(h) === it.real_micro, "se anota lo real, nunca más del tope: " + it.real_micro);
    // 1.1: 2 búsquedas + 4 de la segunda vuelta. 1.2: origen 1 + Bolivia 2 + parecidos 1, y en la segunda vuelta Bolivia 2 + origen 2
    assert.equal(u.busquedas, motor === "1.1" ? 6 : 8);
    assert.ok(x.fuentes.some((f) => f.url === "https://tienda.com.bo/mismo" && f.tipo === "local"), "trae la fuente local nueva");
    assert.ok(x.fuentes.length >= 3);
    assert.equal(x.nivel, "alta", "modelo seguro + varias fuentes + precio local exacto");
    assert.equal(await usadas(c), 1, "se descuenta una sola cotización");
  });

  test(`[${V}] Fuentes contradictorias (40 vs 400 EUR del mismo modelo) también amplían`, async () => {
    const { c, me } = await pagada(); const h = diaPrueba(motor);
    const r = await A.cotizar(c, "CONTRA taladro", {}, h);
    assert.equal(r.s, 200, JSON.stringify(r.j));
    assert.equal(ultima(me.cuenta).version, V + "+ampliada:si");
    assert.ok(!resultado(r).fuentes.some((f) => f.precio === 400), "la segunda vuelta resolvió la contradicción");
  });

  test(`[${V}] Sin ninguna fuente verificable no se inventa precio: no cotizable y no se descuenta`, async () => {
    const { c, me } = await pagada(); const h = diaPrueba(motor);
    const r = await A.cotizar(c, "NADA taladro", {}, h);
    assert.equal(r.s, 200); assert.equal(r.j.noCotizable, true);
    const x = resultado(r);
    assert.equal(x.nivel, "no_cotizable"); assert.match(x.alerta, /no te doy un precio inventado/);
    assert.equal(ultima(me.cuenta).version, V + "+ampliada:si", "antes de rendirse buscó una segunda vez");
    assert.equal(await usadas(c), 0, "al cliente no se le descuenta");
  });

  test(`[${V}] Ampliar nunca usa el último 15 % del día: con poco margen se entrega la primera vuelta`, async () => {
    const { c, me } = await pagada(); const h = diaPrueba(motor);
    A.sql(`INSERT INTO presup (k, micro) VALUES ('d${h["x-prueba-dia"]}', 1650000)`); // US$ 1,65 de 2 ya usados
    const r = await A.cotizar(c, "POCAS taladro", {}, h);
    assert.equal(r.s, 200, JSON.stringify(r.j));
    assert.equal(ultima(me.cuenta).version, V + "+ampliada:sin_presupuesto");
    assert.equal(reservaIntento(me.cuenta).res_micro, 100000, "no se amplió la reserva");
    assert.ok(microDia(h) < 1750000, "solo la primera vuelta: " + microDia(h));
    assert.equal(resultado(r).fuentes.filter((f) => f.tipo !== "parecido").length, 1, "se entrega lo que hay, con su confianza");
    assert.notEqual(resultado(r).nivel, "alta");
  });

  test(`[${V}] Los gratis también pueden ampliar, pero dentro de su propio cupo del día`, async () => {
    const g = await A.cuenta(); const h = diaPrueba(motor), d = h["x-prueba-dia"];
    const r = await A.cotizar(g.c, "POCAS taladro", {}, h);
    assert.equal(r.s, 200, JSON.stringify(r.j));
    assert.equal(ultima(g.me.cuenta).version, V + "+ampliada:si");
    assert.equal(micro("dg" + d), microDia(h), "se cuenta en el cupo de los gratis");
    // con el cupo de los gratis casi lleno (US$ 1,2 = 60 % del día), ya no amplía
    const g2 = await A.cuenta();
    A.sql(`UPDATE presup SET micro = 950000 WHERE k='dg${d}'`);
    const r2 = await A.cotizar(g2.c, "POCAS taladro", {}, h);
    assert.equal(r2.s, 200, JSON.stringify(r2.j));
    assert.equal(ultima(g2.me.cuenta).version, V + "+ampliada:sin_presupuesto");
  });

  test(`[${V}] El saldo total manda: aunque el día tenga margen, sin saldo no se cotiza ni se amplía`, async () => {
    const d = await A.confirmar();
    const total = (await d("/admin/resumen")).j.gasto.totalMax;
    const antes = micro("t");
    try {
      // deja el saldo a US$ 0,15 del total: alcanza para una cotización (0,10) pero no para ampliar (0,30)
      A.sql(`UPDATE presup SET micro = ${Math.round(total * 1e6) - 150000} WHERE k='t'`);
      const { c, me } = await pagada(); const h = diaPrueba(motor);
      const r = await A.cotizar(c, "POCAS taladro", {}, h);
      assert.equal(r.s, 200, JSON.stringify(r.j));
      assert.equal(ultima(me.cuenta).version, V + "+ampliada:sin_presupuesto");
      A.sql(`UPDATE presup SET micro = ${Math.round(total * 1e6) - 50000} WHERE k='t'`);
      const r2 = await A.cotizar(c, "taladro", {}, h);
      assert.equal(r2.s, 503); assert.equal(r2.j.codigo, "presupuesto");
    } finally { A.sql(`UPDATE presup SET micro = ${antes} WHERE k='t'`); }
  });
}

test("Presupuesto diario por defecto US$ 2 y tope de 60 cotizaciones por día", async () => {
  const d = await A.confirmar();
  const g = (await d("/admin/resumen")).j.gasto;
  assert.equal(g.diario, 2, "presupuesto diario inicial: US$ 2");
  const { c } = await pagada(); const h = diaPrueba("1.2");
  A.sql(`INSERT INTO uso_global (dia, n) VALUES ('${h["x-prueba-dia"]}', 60)`);
  const r = await A.cotizar(c, "taladro", {}, h);
  assert.equal(r.s, 503); assert.equal(r.j.codigo, "tope_dia", "la 61.ª del día no pasa");
  assert.equal(await usadas(c), 0);
});

/* ---------- motor 1.2: velocidad, preliminar y que siga aunque el celular se vaya ---------- */
test("[motor-1.2] Las tres búsquedas van a la vez: con llamadas de 4 s tarda ~12 s (en serie serían 20 s) y mide cada paso", async () => {
  const { c, me } = await pagada(); const h = diaPrueba("1.2");
  const t = Date.now();
  const r = await A.cotizar(c, "LENTO taladro", {}, h);
  const ms = Date.now() - t;
  assert.equal(r.s, 200, JSON.stringify(r.j));
  assert.ok(ms < 16000, "identificar 4 s + 3 búsquedas a la vez 4 s + revisión 4 s: " + ms + " ms");
  const T = JSON.parse(ultima(me.cuenta).tiempos);
  assert.equal(T.m, "1.2");
  for (const k of ["id", "busq", "sint", "total", "pre"]) assert.ok(T[k] > 0, "se midió " + k + ": " + JSON.stringify(T));
  assert.ok(T.pre < T.total, "el preliminar estuvo antes que el final");
  assert.ok(T.c && T.c.id > 0 && T.c.busq > 0 && T.c.sint > 0, "costo por paso: " + JSON.stringify(T.c));
});

test("[motor-1.2] Resultado preliminar mientras investiga: solo con precio exacto del mismo modelo, sin veredicto", async () => {
  const { c } = await pagada(); const h = diaPrueba("1.2");
  const id = "req-pre-" + Date.now();
  const enCurso = c("/cotizar", { m: "POST", b: { request_id: id, images: PAR_FOTOS, params: { notas: "LENTO taladro" } }, h });
  let visto = null, fases = new Set();
  for (let i = 0; i < 40 && !visto; i++) {
    await esperar(500);
    const e = (await c("/cotizar/estado?id=" + id)).j;
    if (e.fase) fases.add(e.fase);
    if (e.estado === "procesando" && e.prelim) visto = e;
  }
  assert.ok(visto, "apareció un preliminar antes del final (fases: " + [...fases].join(", ") + ")");
  assert.ok(visto.prelim.min > 0 && visto.prelim.max >= visto.prelim.min, JSON.stringify(visto.prelim));
  assert.equal(visto.prelim.base, "origen", "sin precio local, el rango sale del precio de origen + traerlo a Bolivia");
  assert.ok(!("veredicto" in visto.prelim), "el preliminar no dice si comprar o no");
  assert.ok(fases.has("identificando") || fases.has("buscando"), [...fases].join(","));
  const r = await enCurso;
  assert.equal(r.s, 200, JSON.stringify(r.j));
  const fin = (await c("/cotizar/estado?id=" + id)).j;
  assert.equal(fin.estado, "completada"); assert.equal(fin.prelim, null, "terminado, ya no se muestra el preliminar");
});

test("[motor-1.2] Sin evidencia exacta no se muestra preliminar", async () => {
  const { c, me } = await pagada(); const h = diaPrueba("1.2");
  const r = await A.cotizar(c, "NADA taladro", {}, h);
  assert.equal(r.s, 200);
  assert.equal(A.sql(`SELECT prelim FROM pedidos WHERE uid='${me.cuenta}' ORDER BY ts DESC LIMIT 1`)[0].prelim, null);
});

test("[motor-1.2] Si el celular se desconecta o cambia de pantalla, la investigación sigue y el resultado se recupera (una sola cotización)", async () => {
  const { c } = await pagada(); const h = diaPrueba("1.2");
  const id = "req-sale-" + Date.now();
  const ctl = new AbortController();
  const corte = fetch("http://127.0.0.1:8788/api/cotizar", { method: "POST", signal: ctl.signal,
    headers: { "content-type": "application/json", origin: "http://127.0.0.1:8788", cookie: c.cookie(), ...h },
    body: JSON.stringify({ request_id: id, images: PAR_FOTOS, params: { notas: "LENTO taladro" } }) }).catch(() => null);
  await esperar(1500); ctl.abort(); await corte;
  let e = null;
  for (let i = 0; i < 40; i++) { await esperar(700); e = (await c("/cotizar/estado?id=" + id)).j; if (e.estado !== "procesando") break; }
  assert.equal(e.estado, "completada", JSON.stringify(e));
  assert.ok(e.resultado && e.resultado.text, "el resultado quedó guardado");
  assert.equal(await usadas(c), 1, "una sola cotización");
});

test("[motor-1.2] Producto conocido (ya en el catálogo): sale en segundos y sin buscar en internet", async () => {
  const a = await pagada(), b = await pagada(); const h = diaPrueba("1.2");
  const q = (x) => x.c("/cotizar", { m: "POST", b: { request_id: "req-" + Date.now() + "-" + Math.random().toString(36).slice(2), images: PAR_FOTOS, params: { tc: 12.5, ciudad: "Sucre" } }, h });
  assert.equal((await q(a)).s, 200);
  const t = Date.now(); const r = await q(b);
  assert.equal(JSON.parse(r.j.text).reutilizado, true);
  assert.ok(Date.now() - t < 3000, "solo identificar + catálogo: " + (Date.now() - t) + " ms");
  assert.equal(ultima(b.me.cuenta).busquedas, 0, "no buscó en internet");
});
