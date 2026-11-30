// Mejorar una cotización con la foto de la etiqueta (o el modelo escrito) dentro de la MISMA cotización.
// IA simulada, no gasta saldo. Se corre con bash tests/correr.sh.
//  - Si la foto no deja leer marca ni modelo, no se gasta en una segunda vuelta: se pide la etiqueta.
//  - La primera mejora (24 h) no descuenta otra cotización.
//  - En el plan Gratis cada intento cuenta (también los errores); en los pagados los errores no cuentan.
import { test } from "node:test";
import assert from "node:assert/strict";
import { servidor, uniq } from "./ayuda.mjs";

const A = servidor("http://127.0.0.1:8788", process.env.PERSIST);
let diaN = 0;
const dia = () => ({ "x-prueba-dia": "2033-03-" + String(++diaN).padStart(2, "0"), "x-prueba-motor": "1.2" });
const usadas = async (c) => (await c("/me")).j.me.usadas;
const filas = (uid) => A.sql(`SELECT id, caso, version, busquedas, usd, ok, cobro FROM cotizaciones WHERE uid='${uid}' ORDER BY ts`);
const reserva = (uid) => A.sql(`SELECT res_micro, cupo FROM intentos WHERE uid='${uid}' ORDER BY ts DESC LIMIT 1`)[0];
async function pagada() { const x = await A.cuenta(); await A.darPlan(x.me.cuenta, "personal"); return x; }
const mejorar = (c, caso, notas, h, extra = {}) => A.cotizar(c, notas, { refina: caso, ...extra }, h);

test("Foto sin marca ni modelo: no hace segunda vuelta, entrega lo que hay y pide la etiqueta", async () => {
  const { c, me } = await pagada(); const h = dia();
  const r = await A.cotizar(c, "GENERICO lámpara", {}, h);
  assert.equal(r.s, 200, JSON.stringify(r.j));
  const f = filas(me.cuenta).at(-1);
  assert.equal(f.version, "motor-1.2+ampliada:pide_etiqueta", "no gastó en ampliar");
  assert.ok(f.busquedas <= 3, "primera vuelta corta (origen 1 + Bolivia 1 + parecidos 1): " + f.busquedas);
  assert.ok(f.usd < 0.06, "costo bajo: " + f.usd);
  assert.equal(reserva(me.cuenta).res_micro, 100000, "no subió la reserva");
  assert.ok(r.j.mejora && r.j.mejora.pide, "pide la etiqueta: " + JSON.stringify(r.j.mejora));
  assert.equal(r.j.mejora.quedan, 1);
  assert.equal(r.j.mejora.gratis, true, "la mejora no descuenta otra");
  assert.equal(r.j.caso, r.j.id);
  assert.equal(await usadas(c), 1);
});

test("Mejora con la etiqueta: misma cotización, no descuenta otra y queda marcada como mejorada", async () => {
  const { c, me } = await pagada(); const h = dia();
  const r = await A.cotizar(c, "GENERICO lámpara", {}, h);
  assert.equal(r.s, 200, JSON.stringify(r.j));
  const m = await mejorar(c, r.j.caso, "etiqueta: taladro", h);
  assert.equal(m.s, 200, JSON.stringify(m.j));
  assert.equal(m.j.mejorada, true);
  assert.equal(m.j.caso, r.j.caso, "sigue siendo la misma cotización");
  assert.notEqual(m.j.id, r.j.id);
  assert.equal(await usadas(c), 1, "la mejora no descuenta otra cotización");
  const fs = filas(me.cuenta);
  assert.equal(fs.length, 2);
  assert.equal(fs[1].caso, r.j.caso);
  assert.match(fs[1].version, /\+mejora/);
  assert.equal(fs[1].cobro, 0);
  assert.equal(reserva(me.cuenta).cupo, 0, "el intento de la mejora no tocó el cupo");
  assert.ok(fs[1].busquedas <= 3, "la mejora busca poco: " + fs[1].busquedas);
  assert.ok(fs.reduce((s, x) => s + x.usd, 0) <= 0.30, "el caso completo no pasa de US$ 0,30");
  // solo una mejora incluida
  const m2 = await mejorar(c, r.j.caso, "etiqueta: taladro", h);
  assert.equal(m2.s, 429); assert.equal(m2.j.codigo, "sin_mejoras");
  assert.equal(await usadas(c), 1);
});

test("Plan pagado: un «no cotizable» no descuenta; si la etiqueta lo resuelve, descuenta una sola vez", async () => {
  const { c } = await pagada(); const h = dia();
  const r = await A.cotizar(c, "NADA taladro", {}, h);
  assert.equal(r.s, 200); assert.equal(r.j.noCotizable, true);
  assert.equal(r.j.cobrada, false);
  assert.equal(await usadas(c), 0, "el error no cuenta en el plan pagado");
  assert.ok(r.j.mejora && r.j.mejora.pide, "pide la etiqueta en vez de quedarse en la falla");
  const m = await mejorar(c, r.j.caso, "etiqueta: taladro", h);
  assert.equal(m.s, 200, JSON.stringify(m.j));
  assert.ok(!m.j.noCotizable);
  assert.equal(await usadas(c), 1, "ahora sí hay precio: se descuenta una");
});

test("Plan Gratis: falta de evidencia sin cobro; una mejora útil sí consume cupo", async () => {
  const { c } = await A.cuenta(); const h = dia();
  const r = await A.cotizar(c, "NADA taladro", {}, h);
  assert.equal(r.s, 200); assert.equal(r.j.noCotizable, true);
  assert.equal(r.j.cobrada, false);
  assert.equal(await usadas(c), 0, "en el Gratis solo cuentan errores de imagen y resultados útiles");
  const m = await mejorar(c, r.j.caso, "etiqueta: taladro", h);
  assert.equal(m.s, 200, JSON.stringify(m.j));
  assert.equal(await usadas(c), 1, "la mejora es parte de la misma cotización");
});

test("Etiqueta de otro producto: avisa y no descuenta", async () => {
  const { c } = await pagada(); const h = dia();
  const r = await A.cotizar(c, "taladro", {}, h);
  assert.equal(r.s, 200, JSON.stringify(r.j));
  const m = await mejorar(c, r.j.caso, "OTROPROD etiqueta", h);
  assert.equal(m.s, 409, JSON.stringify(m.j)); assert.equal(m.j.codigo, "otro_producto");
  assert.match(m.j.error, /Bosch/);
  assert.equal(await usadas(c), 1);
  // como no se usó, la mejora sigue disponible
  const m2 = await mejorar(c, r.j.caso, "etiqueta: taladro", h);
  assert.equal(m2.s, 200, JSON.stringify(m2.j));
});

test("Mejora: otra persona no puede usar tu cotización; código inválido o vencido se rechaza", async () => {
  const a = await pagada(), b = await pagada(); const h = dia();
  const r = await A.cotizar(a.c, "taladro", {}, h);
  assert.equal(r.s, 200);
  assert.equal((await mejorar(b.c, r.j.caso, "taladro", h)).j.codigo, "sin_caso");
  assert.equal((await mejorar(a.c, "no-es-un-codigo", "taladro", h)).s, 404);
  A.sql(`UPDATE cotizaciones SET ts = ts - 90000000 WHERE id='${r.j.caso}'`);
  const v = await mejorar(a.c, r.j.caso, "taladro", h);
  assert.equal(v.s, 410); assert.equal(v.j.codigo, "caso_vencido");
  assert.equal(await usadas(b.c), 0);
});

test("Mejora: tope de US$ 0,30 por cotización completa", async () => {
  const { c } = await pagada(); const h = dia();
  const r = await A.cotizar(c, "taladro", {}, h);
  A.sql(`UPDATE cotizaciones SET usd = 0.25 WHERE id='${r.j.caso}'`);
  const m = await mejorar(c, r.j.caso, "etiqueta: taladro", h);
  assert.equal(m.s, 429); assert.equal(m.j.codigo, "caso_tope");
});

test("Mejora: dos a la vez de la misma cotización, la segunda espera (409 mejorando)", async () => {
  const { c } = await pagada(); const h = dia();
  const r = await A.cotizar(c, "GENERICO lámpara", {}, h);
  const [m1, m2] = await Promise.all([mejorar(c, r.j.caso, "LENTO etiqueta", h), (async () => { await new Promise((ok) => setTimeout(ok, 800)); return mejorar(c, r.j.caso, "LENTO etiqueta " + uniq(), h); })()]);
  assert.deepEqual([m1.s, m2.s].sort(), [200, 409], JSON.stringify([m1.j, m2.j]));
  assert.equal([m1, m2].find((x) => x.s === 409).j.codigo, "mejorando");
  assert.equal(await usadas(c), 1);
});
