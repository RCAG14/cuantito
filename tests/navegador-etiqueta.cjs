const { cargarDosFotos } = require("./captura-navegador.cjs");
// Pruebas en navegador (celular): aviso de la etiqueta, «¿Quieres mayor precisión?» y «Falta un dato» en /app y /negocio.
// La mejora con la etiqueta es la MISMA cotización: no descuenta otra. Las corre tests/correr.sh. Con CAPTURAS=carpeta guarda capturas.
const { chromium } = require("playwright");
const path = require("path");
const A = process.env.BASE || "http://127.0.0.1:8788";
const SALIDA = process.env.CAPTURAS || "";
let fallas = 0;
const ok = (c, m) => { console.log((c ? "PASA " : "FALLA") + " " + m); if (!c) fallas++; };
const tel = () => String(74000000 + Math.floor(Math.random() * 8999999));
const uniq = () => Math.random().toString(36).slice(2, 9);
const foto = async (p, n, full) => { if (SALIDA) await p.screenshot({ path: path.join(SALIDA, n + ".png"), fullPage: !!full }); };

(async () => {
  const b = await chromium.launch();
  const errs = [];
  const llamar = (p, ruta, data) => p.evaluate(async ([r, d]) => { const o = { method: d ? "POST" : "GET", headers: { "content-type": "application/json", "cf-connecting-ip": "10.7." + Math.floor(Math.random() * 250) + "." + Math.floor(Math.random() * 250) } }; if (d) o.body = JSON.stringify(d); const y = await fetch("/api" + r, o); return { s: y.status, j: await y.json().catch(() => ({})) }; }, [ruta, data]);
  const dctx = await b.newContext(), dp = await dctx.newPage(); await dp.goto(A + "/sw.js");
  const alta = await llamar(dp, "/signup", { tipo: "negocio", negocio: "Dueño", email: "dueno" + uniq() + "@gmail.com", wa: "64047012", pass: "clave-del-dueno-1", codigo: "codigo-de-prueba-local-123" });
  if (alta.s !== 200) await llamar(dp, "/login", { wa: "64047012", pass: "clave-del-dueno-1" });
  await llamar(dp, "/admin/confirmar", { pass: "clave-del-dueno-1" });
  const cuenta = async (tipo, plan) => {
    const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
    const p = await ctx.newPage(); p.on("pageerror", (e) => errs.push(e.message)); p.on("dialog", (d) => d.dismiss());
    await p.goto(A + "/sw.js");
    const r = await llamar(p, "/signup", { tipo, negocio: "Prueba " + uniq(), email: uniq() + "@gmail.com", wa: tel(), pass: "clave-segura-123" });
    if (plan) await llamar(dp, "/admin/usuario", { id: r.j.me.cuenta, plan, dias: 30 });
    return p;
  };
  const usadas = async (p) => (await llamar(p, "/me")).j.me.usadas;

  /* ---------- /app: aviso, foto sin modelo, mejora con el modelo escrito ---------- */
  const p = await cuenta("personal", "personal");
  await p.goto(A + "/app"); await p.waitForSelector("#vCot:not([hidden])");
  const tip = (await p.textContent("#formCot").catch(() => "")) || "";
  ok(/Fotografía el frente/.test(tip), "/app: aviso corto de sacar la etiqueta antes de cotizar");
  await foto(p, "etq1-app-aviso");
  await p.fill("#inNota", "GENERICO lámpara de pared " + uniq());
  await cargarDosFotos(p.locator("#foto"));
  await p.click("#btnCot");
  await p.waitForSelector("#res .rc", { timeout: 30000 }).catch(() => {});
  ok(await p.isVisible("#mejoraBox"), "/app: después del resultado aparece el cuadro de la etiqueta");
  const mb = (await p.textContent("#mejoraBox").catch(() => "")) || "";
  ok(/Saca la foto de la etiqueta/.test(mb) && /Añadir foto de etiqueta/.test(mb), "/app: como no se vio el modelo, pide la foto de la etiqueta");
  ok(/Incluido: no usa otra cotización/.test(mb), "/app: dice que la mejora no usa otra cotización");
  await p.locator("#mejoraBox").scrollIntoViewIfNeeded(); await p.waitForTimeout(600); await foto(p, "etq2-app-pide-etiqueta");
  const u1 = await usadas(p);
  await p.fill("#mejoraBox input:not([type=file])", "Parkside PABS 20-Li E6");
  await p.click("#mejoraBox button:has-text('Usar modelo')");
  await p.waitForSelector("#res .pill-mej", { timeout: 30000 }).catch(() => {});
  ok(await p.isVisible("#res .pill-mej"), "/app: el resultado queda «Mejorada con la etiqueta»");
  ok((await usadas(p)) === u1, "/app: mejorar no descontó otra cotización");
  ok(!(await p.$("#mejoraBox")), "/app: la mejora incluida ya se usó, no se ofrece de nuevo");
  await p.waitForTimeout(1200); await foto(p, "etq3-app-mejorada");

  /* ---------- /app plan Gratis: sin precio → «Falta un dato», sin cobro, completarla consume 1 ---------- */
  const g = await cuenta("personal", null);
  await g.goto(A + "/app"); await g.waitForSelector("#vCot:not([hidden])");
  await g.fill("#inNota", "NADA taladro " + uniq());
  await cargarDosFotos(g.locator("#foto"));
  await g.click("#btnCot");
  await g.waitForSelector("#res h2:has-text('Falta un dato')", { timeout: 30000 }).catch(() => {});
  const fd = (await g.textContent("#res").catch(() => "")) || "";
  ok(/Falta un dato para darte el precio/.test(fd) && /no te doy un número inventado/.test(fd), "/app Gratis: sin precio pide el dato que falta, sin inventar");
  ok(/No se te descontó esta cotización/.test(fd), "/app Gratis: avisa que no hubo cobro");
  ok((await usadas(g)) === 0, "/app Gratis: la falta de evidencia no consume cupo");
  await g.waitForTimeout(500); await foto(g, "etq4-app-gratis-falta-dato");
  await g.fill("#mejoraBox input:not([type=file])", "Parkside PABS 20-Li E6");
  await g.click("#mejoraBox button:has-text('Usar modelo')");
  await g.waitForSelector("#res .pill-mej", { timeout: 30000 }).catch(() => {});
  ok(await g.isVisible("#res .pill-mej"), "/app Gratis: con el modelo sale el precio");
  ok((await usadas(g)) === 1, "/app Gratis: completarla con el modelo consumió un cupo");

  /* ---------- /negocio: cotización rápida con «¿Quieres mayor precisión?» ---------- */
  const q = await cuenta("emprendimiento", "emp");
  const listo = async () => { await q.waitForFunction(() => window.CQ && window.CQ.listo, null, { timeout: 20000 }); await q.waitForTimeout(800); };
  await q.goto(A + "/negocio#inventario"); await listo();
  await q.click("#navMas"); await q.waitForTimeout(500);
  const menu = (await q.textContent("body")) || "";
  ok(/Fotografía el frente y la etiqueta/.test(menu), "/negocio: la cotización rápida avisa lo de la etiqueta");
  await foto(q, "etq5-negocio-menu");
  await q.click("text=Cotización profunda"); await q.waitForTimeout(800);
  if (await q.isVisible("text=Saltar")) { await q.click("text=Saltar"); await q.waitForTimeout(600); }
  await q.evaluate((v) => { const i = document.getElementById("inNotas"); i.value = v; i.dispatchEvent(new Event("input", { bubbles: true })); }, "GENERICO lámpara " + uniq());
  await q.click("#btnCotizar");
  await q.waitForSelector("#mejoraBox", { timeout: 30000 }).catch(() => {});
  const nb = (await q.textContent("#mejoraBox").catch(() => "")) || "";
  ok(/Saca la foto de la etiqueta|¿Quieres mayor precisión\?/.test(nb) && /Incluido: no usa otra cotización/.test(nb), "/negocio: pide la etiqueta dentro de la misma cotización");
  await q.locator("#mejoraBox").scrollIntoViewIfNeeded(); await q.waitForTimeout(600); await foto(q, "etq6-negocio-pide-etiqueta");
  const u2 = await usadas(q);
  await q.fill("#mejoraBox input:not([type=file])", "Parkside PABS 20-Li E6");
  await q.click("#mejoraBox button:has-text('Usar modelo')");
  await q.waitForSelector("#resBox .pill.mej", { timeout: 30000 }).catch(() => {});
  ok(await q.isVisible("#resBox .pill.mej"), "/negocio: el resultado queda «Mejorada con la etiqueta»");
  ok((await usadas(q)) === u2, "/negocio: mejorar no descontó otra cotización");
  await q.waitForTimeout(1200); await foto(q, "etq7-negocio-mejorada");

  /* ---------- /negocio: pantalla «Hola, …» con la barra de abajo visible ---------- */
  const z = await cuenta("negocio", "neg");
  await z.goto(A + "/negocio"); await z.waitForSelector(".cq-home", { timeout: 20000 }).catch(() => {});
  await z.waitForTimeout(800);
  ok(await z.isVisible(".cq-home .cq-cam"), "/negocio: al entrar sale «Hola» con «Tomar foto»");
  const tapa = await z.evaluate(() => { const n = document.getElementById("nav"), r = n.getBoundingClientRect(), x = document.elementFromPoint(r.left + r.width / 4, r.top + r.height / 2); return !!(x && x.closest("#nav")); });
  ok(await z.isVisible("#nav") && tapa, "/negocio: en la pantalla de inicio se ve y se puede tocar la barra de abajo");
  const cam = await z.evaluate(() => { const c = document.querySelector(".cq-cam").getBoundingClientRect(), n = document.getElementById("nav").getBoundingClientRect(); return c.bottom <= n.top; });
  ok(cam, "/negocio: la barra no tapa el botón de la cámara");
  await foto(z, "etq8-negocio-inicio-con-barra");
  await z.click("#nav a[href='#inventario']");
  await z.waitForTimeout(800);
  ok(!(await z.$(".cq-home")) && /inventario/.test(z.url()), "/negocio: tocar «Inventario» en la barra cierra el inicio y abre el inventario");

  ok(errs.length === 0, "Sin errores de JavaScript" + (errs.length ? ": " + errs.join(" | ") : ""));
  await b.close();
  process.exit(fallas ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
