// Pasos del ensayo de migración (ver ensayo-migracion.sh). Los datos se pasan entre pasos en un archivo temporal.
import fs from "node:fs";
const B = "http://127.0.0.1:8788/api", ORIGEN = "http://127.0.0.1:8788", F = "/tmp/cuantito-ensayo.json";
const paso = process.argv[2];
let fallas = 0; const ok = (c, m) => { console.log((c ? "PASA " : "FALLA") + " " + m); if (!c) fallas++; };
function cli() { let ck = ""; return async (p, o = {}) => { const h = { origin: ORIGEN }; let body = o.raw; if (o.b) { h["content-type"] = "application/json"; body = JSON.stringify(o.b); } if (ck) h.cookie = ck; const r = await fetch(B + p, { method: o.m || "GET", headers: h, body }); const sc = r.headers.get("set-cookie"); if (sc) ck = sc.split(";")[0]; let j = {}; try { j = await r.json(); } catch (e) {} return { s: r.status, j }; }; }
import { PAR_FOTOS, PNG_BYTES as PNG } from "./ayuda.mjs";
const pagar = (c, plan) => { const fd = new FormData(); fd.append("plan", plan); fd.append("foto", new Blob([PNG], { type: "image/png" }), "c.png"); return c("/pago", { m: "POST", raw: fd }); };
const nuevoTel = () => String(72000000 + Math.floor(Math.random() * 999999));
(async () => {
  const D = paso === "1" ? { dueno: { wa: "64047012", pass: "clave-del-dueno-1" }, cli: { wa: nuevoTel(), pass: "clave-cliente-1", email: "c" + Date.now() + "@gmail.com" }, otro: { wa: nuevoTel(), pass: "clave-otro-1" } } : JSON.parse(fs.readFileSync(F, "utf8"));
  const dueno = cli(), c = cli();
  if (paso === "1") {
    ok((await dueno("/signup", { m: "POST", b: { tipo: "negocio", negocio: "Dueño", email: "d" + Date.now() + "@gmail.com", wa: D.dueno.wa, pass: D.dueno.pass, codigo: "codigo-de-prueba-local-123" } })).s === 200, "dueño creado con la versión anterior");
    ok((await c("/signup", { m: "POST", b: { tipo: "personal", negocio: "Cliente", email: D.cli.email, wa: D.cli.wa, pass: D.cli.pass } })).s === 200, "cliente creado");
    ok((await cli()("/signup", { m: "POST", b: { tipo: "personal", negocio: "Otro", email: "o" + Date.now() + "@gmail.com", wa: D.otro.wa, pass: D.otro.pass } })).s === 200, "otro cliente creado");
    const p = await pagar(c, "personal"); ok(p.s === 200, "comprobante subido"); D.pago = p.j.id;
    ok((await c("/cotizar", { m: "POST", b: { images: [], params: { notas: "taladro" } } })).s === 200, "cotización hecha");
  } else {
    ok((await dueno("/login", { m: "POST", b: { wa: D.dueno.wa, pass: D.dueno.pass } })).s === 200, "el dueño entra");
    ok((await c("/login", { m: "POST", b: { wa: D.cli.wa, pass: D.cli.pass } })).s === 200, "el cliente entra con su contraseña de antes");
    const res = await dueno("/admin/resumen");
    ok(res.s === 200 && res.j.usuarios.length >= 2, "el panel del dueño abre y ve las cuentas");
    if (paso === "2") {
      // la base vieja trae datos repetidos (ver ensayo-migracion.sh): la actualización NO se aplica y no se borra nada
      const mf = res.j.migracionesFallidas || [];
      ok(mf.length > 0 && /repetidos/.test(JSON.stringify(mf)), "con datos repetidos la actualización se detiene y lo dice: " + JSON.stringify(mf).slice(0, 160));
      ok(res.j.pagos.some((x) => x.id === "duplicado1" && x.estado === "pendiente") && res.j.pagos.some((x) => x.id === D.pago), "no se borró ningún pago");
      const n = cli(), alta = await n("/signup", { m: "POST", b: { tipo: "personal", negocio: "N", email: "m" + Date.now() + "@gmail.com", wa: nuevoTel(), pass: "clave-nueva-1" } });
      ok(alta.s === 503 && alta.j.codigo === "mantenimiento", "en mantenimiento no se crean cuentas (503)");
      const cot = await c("/cotizar", { m: "POST", b: { request_id: "ensayo-m-" + Date.now(), modalidad: "rapida", images: PAR_FOTOS, params: { notas: "taladro" } } });
      ok(cot.s === 503 && cot.j.codigo === "mantenimiento", "en mantenimiento no se cotiza (503)");
      ok((await pagar(c, "pro")).s === 503, "en mantenimiento no se reciben pagos");
      await dueno("/admin/confirmar", { m: "POST", b: { pass: D.dueno.pass } });
      ok((await dueno("/admin/pago", { m: "POST", b: { id: D.pago, accion: "aprobar", banco: "bnb", ref: "ENSAYO1", monto: 49, fecha: new Date().toISOString().slice(0, 10) } })).s === 503, "en mantenimiento no se aprueban pagos");
      // el dueño resuelve a mano: rechaza el pago repetido y quita el correo repetido de la otra cuenta
      ok((await dueno("/admin/pago", { m: "POST", b: { id: "duplicado1", accion: "rechazar", nota: "repetido" } })).s === 200, "el dueño rechaza el pago repetido");
      const otro = res.j.usuarios.find((u) => u.wa === D.otro.wa);
      ok((await dueno("/admin/usuario", { m: "POST", b: { id: otro.id, quitarEmail: true } })).s === 200, "el dueño quita el correo repetido");
      const mg = await dueno("/admin/migrar", { m: "POST" });
      ok(mg.s === 200 && mg.j.ok === true, "al reintentar, la actualización se aplica: " + JSON.stringify(mg.j).slice(0, 160));
      ok(!((await dueno("/admin/resumen")).j.migracionesFallidas || []).length, "todas las migraciones se aplicaron");
      ok((await dueno("/admin/resumen")).j.pagos.some((x) => x.id === D.pago && x.estado === "pendiente"), "el pago pendiente de antes sigue ahí");
      const a = await dueno("/admin/pago", { m: "POST", b: { id: D.pago, accion: "aprobar", banco: "bnb", ref: "ENSAYO1", monto: 49, fecha: new Date(Date.now() - 4 * 36e5).toISOString().slice(0, 10) } });
      ok(a.s === 200, "se aprueba con la versión nueva");
      ok((await c("/me")).j.me.plan === "personal", "el cliente tiene su plan");
      const rapida = (notas) => c("/cotizar", { m: "POST", b: { request_id: "ensayo-" + crypto.randomUUID(), modalidad: "rapida", images: PAR_FOTOS, params: { notas } } });
      ok((await rapida("taladro")).s === 200, "cotiza con dos fotos en la versión nueva");
      const img = await rapida("FOTOILEGIBLE");
      ok(img.s === 200 && img.j.erroresImagen === 1 && img.j.cobrada === false, "la base migrada registra una exención semanal");
    } else {
      ok((await c("/me")).j.me.plan === "personal", "el plan activado sigue (versión anterior)");
      const nc = cli();
      ok((await nc("/signup", { m: "POST", b: { tipo: "personal", negocio: "Nuevo", email: "n" + Date.now() + "@gmail.com", wa: nuevoTel(), pass: "clave-nueva-1" } })).s === 200, "la versión anterior crea cuentas nuevas en la base migrada");
      const p2 = await pagar(nc, "personal"); ok(p2.s === 200, "la versión anterior guarda comprobantes");
      ok((await dueno("/admin/pago", { m: "POST", b: { id: p2.j.id, accion: "aprobar" } })).s === 200, "la versión anterior aprueba pagos");
      ok((await nc("/cotizar", { m: "POST", b: { images: [], params: { notas: "taladro" } } })).s === 200, "la versión anterior cotiza");
    }
  }
  fs.writeFileSync(F, JSON.stringify(D));
  process.exit(fallas ? 1 : 0);
})();
