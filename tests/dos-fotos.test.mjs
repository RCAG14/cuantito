import assert from "node:assert/strict";
import { test } from "node:test";
import { PAR_FOTOS, servidor, uniq } from "./ayuda.mjs";
import { semanaKey, proximoLunes } from "../functions/api/[[path]].js";

const A = servidor("http://127.0.0.1:8788", process.env.PERSIST);
const cuerpo = (notas, extra = {}) => ({ request_id: "rq-pair-" + uniq(), modalidad: "rapida", images: PAR_FOTOS, params: { notas }, ...extra });
const post = (c, b, motor = "1.2") => c("/cotizar", { m: "POST", b, h: { "x-prueba-dia": "2037-04-21", "x-prueba-motor": motor } });
const me = async (c) => (await c("/me")).j.me;

test("Rápida: valida ambas imágenes y modalidad antes de reservar", async () => {
  const { c } = await A.cuenta();
  const mala = "data:image/jpeg;base64,/9j/AAAA";
  for (const [images, codigo] of [[[], "foto"], [[PAR_FOTOS[0]], "foto"], [[...PAR_FOTOS, mala], "foto"], [[PAR_FOTOS[0], mala], "foto"], [[PAR_FOTOS[0], PAR_FOTOS[0]], "foto_duplicada"]]) {
    const r = await post(c, cuerpo("taladro", { images }));
    assert.equal(r.s, 400, JSON.stringify(r.j));
    assert.equal(r.j.codigo, codigo);
  }
  assert.equal((await post(c, cuerpo("taladro", { modalidad: "profunda" }))).s, 403);
  assert.equal((await post(c, cuerpo("taladro", { modalidad: undefined, images: [PAR_FOTOS[0]] }))).s, 400);
  assert.equal((await me(c)).usadas, 0);
});

test("Gratis: tres errores de imagen consumen tres cupos y la repetición es terminal", async () => {
  const { c } = await A.cuenta();
  const b = cuerpo("FOTOILEGIBLE");
  const a = await post(c, b, "1.1");
  assert.equal(a.s, 200, JSON.stringify(a.j));
  assert.deepEqual([a.j.causa, a.j.cobrada, a.j.erroresImagen, a.j.saldo], ["imagen_ilegible", true, 1, 2]);
  assert.deepEqual((await post(c, b)).j, a.j);
  const recuperada = (await c("/cotizar/estado?id=" + b.request_id)).j;
  assert.equal(recuperada.estado, "completada");
  assert.deepEqual(recuperada.resultado, a.j);
  for (const i of [2, 3]) {
    const r = await post(c, cuerpo("FOTAINCOMPATIBLE"));
    assert.equal(r.s, 200, JSON.stringify(r.j));
    assert.deepEqual([r.j.causa, r.j.cobrada, r.j.erroresImagen, r.j.saldo], ["imagen_incompatible", true, i, 3 - i]);
  }
  assert.equal((await post(c, cuerpo("taladro"))).j.codigo, "sin_cupo");
});

test("Pagado: dos exenciones semanales incluso con errores concurrentes", async () => {
  const { c, me: cuenta } = await A.cuenta();
  await A.darPlan(cuenta.cuenta, "personal");
  const primero = await post(c, cuerpo("FOTOILEGIBLE"));
  assert.deepEqual([primero.j.cobrada, primero.j.erroresImagen, primero.j.sinDescuentoRestantes], [false, 1, 1]);
  const rs = await Promise.all([post(c, cuerpo("FOTOILEGIBLE")), post(c, cuerpo("FOTAINCOMPATIBLE"))]);
  rs.sort((a, b) => a.j.erroresImagen - b.j.erroresImagen);
  assert.deepEqual(rs.map((r) => [r.s, r.j.cobrada, r.j.erroresImagen, r.j.sinDescuentoRestantes]), [[200, false, 2, 0], [200, true, 3, 0]]);
  const cuarto = await post(c, cuerpo("FOTOILEGIBLE"));
  assert.equal(cuarto.j.cobrada, true);
  assert.equal((await me(c)).usadas, 2);

  A.sql(`UPDATE errores_imagen SET semana='s2000-01-03' WHERE uid='${cuenta.cuenta}'`);
  const reiniciado = await me(c);
  assert.equal(reiniciado.erroresImagen, 0);
  assert.equal(reiniciado.sinDescuentoRestantes, 2);
  assert.equal(reiniciado.usadas, 2, "el periodo comercial sigue vigente");
});

test("El lunes comienza a las 00:00 de La Paz", () => {
  const frontera = Date.parse("2026-11-30T04:00:00Z");
  assert.equal(semanaKey(frontera - 1), "s2026-11-23");
  assert.equal(semanaKey(frontera), "s2026-11-30");
  assert.equal(proximoLunes(frontera - 1), frontera);
  assert.equal(proximoLunes(frontera), Date.parse("2026-12-07T04:00:00Z"));
});

test("Sin evidencia o proveedor caído no cuentan; éxito y error de imagen sí", async () => {
  const { c } = await A.cuenta();
  const sin = await post(c, cuerpo("NADA taladro"));
  assert.deepEqual([sin.j.causa, sin.j.cobrada, sin.j.erroresImagen], ["sin_evidencia", false, 0]);
  const tecnico = await post(c, cuerpo("ERROR500"));
  assert.deepEqual([tecnico.s, tecnico.j.causa, tecnico.j.cobrada, tecnico.j.saldo], [502, "proveedor", false, 3]);
  assert.equal((await post(c, cuerpo("taladro"))).j.cobrada, true);
  assert.equal((await post(c, cuerpo("FOTOILEGIBLE"))).j.cobrada, true);
  assert.deepEqual([(await me(c)).usadas, (await me(c)).erroresImagen], [2, 1]);
});
