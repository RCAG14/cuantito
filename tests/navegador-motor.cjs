const { cargarDosFotos } = require("./captura-navegador.cjs");
// Pruebas en navegador (celular) del motor 1.2: resultado preliminar mientras investiga (sin veredicto) y resultado final
// que lo reemplaza solo, en /app (cotizador sencillo) y en /negocio (cotización profunda). La IA simulada tarda 4 s por llamada (LENTO).
// Las corre tests/correr.sh. Con CAPTURAS=carpeta guarda capturas.
const { chromium } = require("playwright");
const path = require("path");
const A = process.env.BASE || "http://127.0.0.1:8788";
const SALIDA = process.env.CAPTURAS || "";
let fallas = 0;
const ok = (c, m) => { console.log((c ? "PASA " : "FALLA") + " " + m); if (!c) fallas++; };
const tel = () => String(74000000 + Math.floor(Math.random() * 8999999));
const uniq = () => Math.random().toString(36).slice(2, 9);
const foto = async (p, n) => { if (SALIDA) await p.screenshot({ path: path.join(SALIDA, n + ".png") }); };
const VEREDICTO = /BARATO|EN SU PRECIO|\bCARO\b|DEMASIADO BARATO|Ganga|Precio justo/;

(async () => {
  const b = await chromium.launch();
  const errs = [];
  const llamar = (p, ruta, data) => p.evaluate(async ([r, d]) => { const o = { method: d ? "POST" : "GET", headers: { "content-type": "application/json", "cf-connecting-ip": "10.8." + Math.floor(Math.random() * 250) + "." + Math.floor(Math.random() * 250) } }; if (d) o.body = JSON.stringify(d); const y = await fetch("/api" + r, o); return { s: y.status, j: await y.json().catch(() => ({})) }; }, [ruta, data]);
  const dctx = await b.newContext(), dp = await dctx.newPage(); await dp.goto(A + "/sw.js");
  const alta = await llamar(dp, "/signup", { tipo: "negocio", negocio: "Dueño", email: "dueno" + uniq() + "@gmail.com", wa: "64047012", pass: "clave-del-dueno-1", codigo: "codigo-de-prueba-local-123" });
  if (alta.s !== 200) await llamar(dp, "/login", { wa: "64047012", pass: "clave-del-dueno-1" });
  await llamar(dp, "/admin/confirmar", { pass: "clave-del-dueno-1" });
  const cuenta = async (tipo, plan) => {
    const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
    const p = await ctx.newPage(); p.on("pageerror", (e) => errs.push(e.message)); p.on("dialog", (d) => d.dismiss());
    await p.goto(A + "/sw.js");
    const r = await llamar(p, "/signup", { tipo, negocio: "Prueba " + uniq(), email: uniq() + "@gmail.com", wa: tel(), pass: "clave-segura-123" });
    await llamar(dp, "/admin/usuario", { id: r.j.me.cuenta, plan, dias: 30 });
    return p;
  };

  /* ---------- /app: preliminar y final ---------- */
  const p = await cuenta("personal", "personal");
  await p.goto(A + "/app"); await p.waitForSelector("#vCot:not([hidden])");
  await p.fill("#inNota", "LENTO taladro parkside " + uniq()); await p.fill("#inPiden", "320");
  const t0 = Date.now();
  await cargarDosFotos(p.locator("#foto"));
  await p.click("#btnCot");
  await p.waitForSelector("#progPre", { timeout: 20000 }).catch(() => {});
  const tPre = Date.now() - t0;
  const pre = (await p.textContent("#prog").catch(() => "")) || "";
  ok(/Resultado preliminar/.test(pre) && /Bs\s?\d/.test(pre), `/app: sale un resultado preliminar mientras investiga (${(tPre / 1000).toFixed(1)} s)`);
  ok(/Te piden Bs 320/.test(pre), "/app: el preliminar muestra lo que te piden");
  ok(!VEREDICTO.test(pre) && /no te digo si comprar/.test(pre), "/app: el preliminar NO dice si comprar o no");
  ok(/Buscando precios en origen|Revisando y comparando|Verificando/.test(pre), "/app: dice el paso real en el que va");
  await foto(p, "motor1-app-preliminar");
  await p.waitForSelector("#res .rc", { timeout: 40000 }).catch(() => {});
  const tFin = Date.now() - t0;
  ok(await p.isVisible("#res .rc") && !(await p.$("#progPre")), `/app: el resultado final reemplaza solo al preliminar (${(tFin / 1000).toFixed(1)} s)`);
  ok(tPre < tFin, "/app: el preliminar llegó antes que el final");
  await p.waitForTimeout(1200); await foto(p, "motor2-app-final");

  /* ---------- /negocio: cotización profunda ---------- */
  const q = await cuenta("emprendimiento", "emp");
  const listo = async () => { await q.waitForFunction(() => window.CQ && window.CQ.listo, null, { timeout: 20000 }); await q.waitForTimeout(800); };
  await q.goto(A + "/negocio#inventario"); await listo();
  await q.goto(A + "/negocio#inventario"); await listo();
  await q.click("#navMas"); await q.waitForTimeout(400);
  await q.click("text=Cotización profunda"); await q.waitForTimeout(800);
  if (await q.isVisible("text=Saltar")) { await q.click("text=Saltar"); await q.waitForTimeout(600); } // las 4 preguntas de la primera vez
  const notas = (t) => q.evaluate((v) => { const i = document.getElementById("inNotas"); i.value = v; i.dispatchEvent(new Event("input", { bubbles: true })); }, t); // el campo está dentro de «más opciones»
  await notas("LENTO taladro parkside " + uniq());
  await q.click("#btnCotizar");
  await q.waitForSelector("#resBox .scan-pre", { timeout: 20000 }).catch(() => {});
  const preN = (await q.textContent("#resBox").catch(() => "")) || "";
  ok(/Resultado preliminar/.test(preN) && /Bs\s?\d/.test(preN), "/negocio: sale un resultado preliminar mientras investiga");
  ok(!VEREDICTO.test(preN), "/negocio: el preliminar NO dice si comprar o no");
  await foto(q, "motor3-negocio-preliminar");
  await q.waitForSelector("#resTag", { timeout: 40000 }).catch(() => {});
  ok(await q.isVisible("#resTag") && !(await q.$("#resBox .scan-pre")), "/negocio: el resultado final reemplaza solo al preliminar");
  await q.waitForTimeout(1000); await foto(q, "motor4-negocio-final");

  /* ---------- /negocio: «Detener» cancela de verdad (no se cobra) ---------- */
  const antes = (await llamar(q, "/me")).j.me.usadas;
  await q.click("#navMas"); await q.waitForTimeout(400); await q.click("text=Cotización profunda"); await q.waitForTimeout(600);
  await notas("LENTO licuadora " + uniq()); await q.click("#btnCotizar"); await q.waitForTimeout(1500);
  await q.click("#resBox button:has-text('Detener')").catch(() => {}); await q.waitForTimeout(2500);
  ok((await llamar(q, "/me")).j.me.usadas === antes, "/negocio: «Detener» cancela en el servidor y no descuenta la cotización");

  ok(errs.length === 0, "Sin errores de JavaScript" + (errs.length ? ": " + errs.join(" | ") : ""));
  await b.close();
  process.exit(fallas ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
