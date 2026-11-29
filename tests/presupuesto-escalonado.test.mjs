// Presupuesto escalonado por cotización y reglas de calidad (IA simulada, no gasta saldo). Se corre con bash tests/correr.sh.
// Cada cotización reserva US$ 0,10. Solo si las fuentes no alcanzan o se contradicen, amplía hasta US$ 0,30 para una segunda vuelta.
import { test } from "node:test";
import assert from "node:assert/strict";
import { servidor } from "./ayuda.mjs";

const A = servidor("http://127.0.0.1:8788", process.env.PERSIST);
let diaN = 0;
const diaPrueba = () => ({ "x-prueba-dia": "2032-02-" + String(++diaN).padStart(2, "0") }); // un día propio por prueba
const micro = (k) => (A.sql(`SELECT micro FROM presup WHERE k='${k}'`)[0] || { micro: 0 }).micro;
const microDia = (h) => micro("d" + h["x-prueba-dia"]);
const usadas = async (c) => (await c("/me")).j.me.usadas;
const ultima = (uid) => A.sql(`SELECT version, busquedas, usd, ok FROM cotizaciones WHERE uid='${uid}' ORDER BY ts DESC LIMIT 1`)[0];
const reservaIntento = (uid) => A.sql(`SELECT res_micro, real_micro, estado FROM intentos WHERE uid='${uid}' ORDER BY ts DESC LIMIT 1`)[0];
async function pagada() { const x = await A.cuenta(); await A.darPlan(x.me.cuenta, "personal"); return x; }
const resultado = (r) => JSON.parse(r.j.text);

test("Con fuentes suficientes NO se amplía: reserva solo US$ 0,10 y se cobra lo real", async () => {
  const { c, me } = await pagada(); const h = diaPrueba();
  const r = await A.cotizar(c, "taladro normal", {}, h);
  assert.equal(r.s, 200, JSON.stringify(r.j));
  const u = ultima(me.cuenta), it = reservaIntento(me.cuenta);
  assert.equal(u.version, "motor-1.1", "sin segunda vuelta");
  assert.equal(it.res_micro, 100000, "solo la reserva base");
  assert.ok(microDia(h) > 0 && microDia(h) < 100000, "queda anotado el costo real, no la reserva: " + microDia(h));
});

test("Con una sola fuente se amplía la investigación y mejora el resultado (sin pasar de US$ 0,30)", async () => {
  const { c, me } = await pagada(); const h = diaPrueba();
  const r = await A.cotizar(c, "POCAS taladro", {}, h);
  assert.equal(r.s, 200, JSON.stringify(r.j));
  const x = resultado(r), u = ultima(me.cuenta), it = reservaIntento(me.cuenta);
  assert.equal(u.version, "motor-1.1+ampliada:si");
  assert.equal(it.res_micro, 300000, "la reserva subió a US$ 0,30 solo para esta cotización");
  assert.ok(it.real_micro <= 300000 && microDia(h) === it.real_micro, "se anota lo real, nunca más de US$ 0,30: " + it.real_micro);
  assert.equal(u.busquedas, 6, "2 búsquedas de la primera vuelta + 4 de la segunda");
  assert.ok(x.fuentes.some((f) => f.url === "https://tienda.com.bo/mismo" && f.tipo === "local"), "trae la fuente local nueva");
  assert.ok(x.fuentes.length >= 3);
  assert.equal(x.nivel, "alta", "modelo seguro + varias fuentes + precio local exacto");
  assert.equal(await usadas(c), 1, "se descuenta una sola cotización");
});

test("Fuentes contradictorias (40 vs 400 EUR del mismo modelo) también amplían", async () => {
  const { c, me } = await pagada(); const h = diaPrueba();
  const r = await A.cotizar(c, "CONTRA taladro", {}, h);
  assert.equal(r.s, 200, JSON.stringify(r.j));
  assert.equal(ultima(me.cuenta).version, "motor-1.1+ampliada:si");
  assert.ok(!resultado(r).fuentes.some((f) => f.precio === 400), "la segunda vuelta resolvió la contradicción");
});

test("Sin ninguna fuente verificable no se inventa precio: no cotizable y no se descuenta", async () => {
  const { c, me } = await pagada(); const h = diaPrueba();
  const r = await A.cotizar(c, "NADA taladro", {}, h);
  assert.equal(r.s, 200); assert.equal(r.j.noCotizable, true);
  const x = resultado(r);
  assert.equal(x.nivel, "no_cotizable"); assert.match(x.alerta, /no te doy un precio inventado/);
  assert.equal(ultima(me.cuenta).version, "motor-1.1+ampliada:si", "antes de rendirse buscó una segunda vez");
  assert.equal(await usadas(c), 0, "al cliente no se le descuenta");
});

test("Ampliar nunca usa el último 15 % del día: con poco margen se entrega la primera vuelta", async () => {
  const { c, me } = await pagada(); const h = diaPrueba();
  A.sql(`INSERT INTO presup (k, micro) VALUES ('d${h["x-prueba-dia"]}', 1650000)`); // US$ 1,65 de 2 ya usados
  const r = await A.cotizar(c, "POCAS taladro", {}, h);
  assert.equal(r.s, 200, JSON.stringify(r.j));
  assert.equal(ultima(me.cuenta).version, "motor-1.1+ampliada:sin_presupuesto");
  assert.equal(reservaIntento(me.cuenta).res_micro, 100000, "no se amplió la reserva");
  assert.ok(microDia(h) < 1750000, "solo la primera vuelta: " + microDia(h));
  assert.equal(resultado(r).fuentes.length, 1, "se entrega lo que hay, con su confianza");
  assert.notEqual(resultado(r).nivel, "alta");
});

test("Los gratis también pueden ampliar, pero dentro de su propio cupo del día", async () => {
  const g = await A.cuenta(); const h = diaPrueba(), d = h["x-prueba-dia"];
  const r = await A.cotizar(g.c, "POCAS taladro", {}, h);
  assert.equal(r.s, 200, JSON.stringify(r.j));
  assert.equal(ultima(g.me.cuenta).version, "motor-1.1+ampliada:si");
  assert.equal(micro("dg" + d), microDia(h), "se cuenta en el cupo de los gratis");
  // con el cupo de los gratis casi lleno (US$ 1,2 = 60 % del día), ya no amplía
  const g2 = await A.cuenta();
  A.sql(`UPDATE presup SET micro = 950000 WHERE k='dg${d}'`);
  const r2 = await A.cotizar(g2.c, "POCAS taladro", {}, h);
  assert.equal(r2.s, 200, JSON.stringify(r2.j));
  assert.equal(ultima(g2.me.cuenta).version, "motor-1.1+ampliada:sin_presupuesto");
});

test("Presupuesto diario por defecto US$ 2 y tope de 60 cotizaciones por día", async () => {
  const d = await A.confirmar();
  const g = (await d("/admin/resumen")).j.gasto;
  assert.equal(g.diario, 2, "presupuesto diario inicial: US$ 2");
  const { c } = await pagada(); const h = diaPrueba();
  A.sql(`INSERT INTO uso_global (dia, n) VALUES ('${h["x-prueba-dia"]}', 60)`);
  const r = await A.cotizar(c, "taladro", {}, h);
  assert.equal(r.s, 503); assert.equal(r.j.codigo, "tope_dia", "la 61.ª del día no pasa");
  assert.equal(await usadas(c), 0);
});

test("El saldo total manda: aunque el día tenga margen, sin saldo no se cotiza ni se amplía", async () => {
  const d = await A.confirmar();
  const total = (await d("/admin/resumen")).j.gasto.totalMax;
  const antes = micro("t");
  try {
    // deja el saldo a US$ 0,15 del total: alcanza para una cotización (0,10) pero no para ampliar (0,30)
    A.sql(`UPDATE presup SET micro = ${Math.round(total * 1e6) - 150000} WHERE k='t'`);
    const { c, me } = await pagada(); const h = diaPrueba();
    const r = await A.cotizar(c, "POCAS taladro", {}, h);
    assert.equal(r.s, 200, JSON.stringify(r.j));
    assert.equal(ultima(me.cuenta).version, "motor-1.1+ampliada:sin_presupuesto");
    A.sql(`UPDATE presup SET micro = ${Math.round(total * 1e6) - 50000} WHERE k='t'`);
    const r2 = await A.cotizar(c, "taladro", {}, h);
    assert.equal(r2.s, 503); assert.equal(r2.j.codigo, "presupuesto");
  } finally { A.sql(`UPDATE presup SET micro = ${antes} WHERE k='t'`); }
});
