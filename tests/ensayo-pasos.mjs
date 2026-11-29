// Pasos del ensayo de migración (ver ensayo-migracion.sh). Los datos se pasan entre pasos en un archivo temporal.
import fs from "node:fs";
const B = "http://127.0.0.1:8788/api", ORIGEN = "http://127.0.0.1:8788", F = "/tmp/cuantito-ensayo.json";
const paso = process.argv[2];
let fallas = 0; const ok = (c, m) => { console.log((c ? "PASA " : "FALLA") + " " + m); if (!c) fallas++; };
function cli() { let ck = ""; return async (p, o = {}) => { const h = { origin: ORIGEN }; let body = o.raw; if (o.b) { h["content-type"] = "application/json"; body = JSON.stringify(o.b); } if (ck) h.cookie = ck; const r = await fetch(B + p, { method: o.m || "GET", headers: h, body }); const sc = r.headers.get("set-cookie"); if (sc) ck = sc.split(";")[0]; let j = {}; try { j = await r.json(); } catch (e) {} return { s: r.status, j }; }; }
const PNG = Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), Buffer.alloc(40, 1)]);
const pagar = (c, plan) => { const fd = new FormData(); fd.append("plan", plan); fd.append("foto", new Blob([PNG], { type: "image/png" }), "c.png"); return c("/pago", { m: "POST", raw: fd }); };
const nuevoTel = () => String(72000000 + Math.floor(Math.random() * 999999));
(async () => {
  const D = paso === "1" ? { dueno: { wa: "64047012", pass: "clave-del-dueno-1" }, cli: { wa: nuevoTel(), pass: "clave-cliente-1" } } : JSON.parse(fs.readFileSync(F, "utf8"));
  const dueno = cli(), c = cli();
  if (paso === "1") {
    ok((await dueno("/signup", { m: "POST", b: { tipo: "negocio", negocio: "Dueño", email: "d" + Date.now() + "@gmail.com", wa: D.dueno.wa, pass: D.dueno.pass, codigo: "codigo-de-prueba-local-123" } })).s === 200, "dueño creado con la versión anterior");
    ok((await c("/signup", { m: "POST", b: { tipo: "personal", negocio: "Cliente", email: "c" + Date.now() + "@gmail.com", wa: D.cli.wa, pass: D.cli.pass } })).s === 200, "cliente creado");
    const p = await pagar(c, "personal"); ok(p.s === 200, "comprobante subido"); D.pago = p.j.id;
    ok((await c("/cotizar", { m: "POST", b: { images: [], params: { notas: "taladro" } } })).s === 200, "cotización hecha");
  } else {
    ok((await dueno("/login", { m: "POST", b: { wa: D.dueno.wa, pass: D.dueno.pass } })).s === 200, "el dueño entra");
    ok((await c("/login", { m: "POST", b: { wa: D.cli.wa, pass: D.cli.pass } })).s === 200, "el cliente entra con su contraseña de antes");
    const res = await dueno("/admin/resumen");
    ok(res.s === 200 && res.j.usuarios.length >= 2, "el panel del dueño abre y ve las cuentas");
    if (paso === "2") {
      ok(!(res.j.migracionesFallidas || []).length, "todas las migraciones se aplicaron");
      ok(res.j.pagos.some((x) => x.id === D.pago && x.estado === "pendiente"), "el pago pendiente de antes sigue ahí");
      const a = await dueno("/admin/pago", { m: "POST", b: { id: D.pago, accion: "aprobar", ref: "ENSAYO1" } });
      ok(a.s === 200, "se aprueba con la versión nueva");
      ok((await c("/me")).j.me.plan === "personal", "el cliente tiene su plan");
      ok((await c("/cotizar", { m: "POST", b: { request_id: "ensayo-" + Date.now(), images: [], params: { notas: "taladro" } } })).s === 200, "cotiza con la versión nueva");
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
