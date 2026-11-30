const { cargarDosFotos } = require("./captura-navegador.cjs");
// Pruebas en navegador (celular) del botón «+» (cotización rápida y profunda), de «Lo último que guardaste», de pasar
// una cotización del cotizador rápido (/app) al inventario, del menú ☰ y de la barra del plan arriba que se va sola.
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

(async () => {
  const b = await chromium.launch();
  const errs = [];
  const llamar = (p, ruta, data) => p.evaluate(async ([r, d]) => { const o = { method: d ? "POST" : "GET", headers: { "content-type": "application/json", "cf-connecting-ip": "10.7." + Math.floor(Math.random() * 250) + "." + Math.floor(Math.random() * 250) } }; if (d) o.body = JSON.stringify(d); const y = await fetch("/api" + r, o); return { s: y.status, j: await y.json().catch(() => ({})) }; }, [ruta, data]);
  // dueño, para dar el plan Emprendedor a la cuenta de prueba
  const dctx = await b.newContext(), dp = await dctx.newPage(); await dp.goto(A + "/sw.js");
  const alta = await llamar(dp, "/signup", { tipo: "negocio", negocio: "Dueño", email: "dueno" + uniq() + "@gmail.com", wa: "64047012", pass: "clave-del-dueno-1", codigo: "codigo-de-prueba-local-123" });
  if (alta.s !== 200) await llamar(dp, "/login", { wa: "64047012", pass: "clave-del-dueno-1" });
  await llamar(dp, "/admin/confirmar", { pass: "clave-del-dueno-1" });

  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  const p = await ctx.newPage(); p.on("pageerror", (e) => errs.push(e.message)); p.on("dialog", (d) => d.dismiss());
  await p.goto(A + "/sw.js");
  const r = await llamar(p, "/signup", { tipo: "emprendimiento", negocio: "Tienda " + uniq(), email: uniq() + "@gmail.com", wa: tel(), pass: "clave-segura-123" });
  await llamar(dp, "/admin/usuario", { id: r.j.me.cuenta, plan: "emp", dias: 30 });
  const listo = async () => { await p.waitForFunction(() => window.CQ && window.CQ.listo, null, { timeout: 20000 }); await p.waitForTimeout(800); };
  await p.goto(A + "/negocio#inventario"); await listo();
  await p.goto(A + "/negocio#inventario"); await listo(); // la primera vez puede recargarse sola al traer el plan

  /* ---------- barra del plan: arriba al centro y se va sola ---------- */
  const bar = await p.locator(".cq-bar").boundingBox();
  ok(bar && bar.y < 80 && Math.abs(bar.x + bar.width / 2 - 195) < 12, "La barra del plan está arriba al centro (y=" + (bar && Math.round(bar.y)) + ")");
  await foto(p, "m1-barra-arriba");
  await p.waitForTimeout(5600);
  ok(await p.evaluate(() => { const x = document.querySelector(".cq-bar"); return x && x.classList.contains("cq-fuera") && getComputedStyle(x).pointerEvents === "none" && getComputedStyle(x).opacity === "0"; }), "Si no se toca, la barra se va sola a los 5 segundos");
  // al guardar algo, la barra se vuelve a pintar: no debe volver a aparecer
  await p.evaluate(() => localStorage.setItem("altoque.v2.notaPrueba", String(Date.now()))); await p.waitForTimeout(3500);
  ok(await p.evaluate(() => { const x = document.querySelector(".cq-bar"); return !x || getComputedStyle(x).opacity === "0"; }), "Después de guardar algo, la barra no vuelve a aparecer");

  /* ---------- menú ☰: cuenta, inventario e historial ---------- */
  ok(await p.isVisible(".cq-menu"), "Hay un botón de menú ☰ arriba");
  await p.click(".cq-menu"); await p.waitForTimeout(500);
  const menu = await p.textContent("body");
  ok(/Historial de cotizaciones/.test(menu) && /Inventario/.test(menu) && /Mi cuenta/.test(menu), "El menú tiene Inventario, Historial y Mi cuenta");
  await foto(p, "m2-menu");
  await p.reload(); await listo();

  /* ---------- botón «+» al centro ---------- */
  const nav = await p.evaluate(() => { const k = [...document.querySelector(".nav-in").children].filter((x) => !x.classList.contains("nav-pill") && x.style.display !== "none"); return { n: k.length, i: k.findIndex((x) => x.id === "navMas") }; });
  ok(nav.i === Math.floor(nav.n / 2) && nav.n % 2 === 1 && nav.n >= 3, `El «+» está al centro de la barra de abajo (${nav.i + 1} de ${nav.n})`);
  ok(await p.isVisible("#navHist"), "Con 3 pestañas se agrega «Historial» abajo, así el «+» queda justo al centro");
  await p.click("#navMas"); await p.waitForTimeout(500);
  ok(await p.isVisible("text=Cotización rápida") && await p.isVisible("text=Cotización profunda"), "Al tocar «+» salen «Cotización rápida» y «Cotización profunda»");
  await foto(p, "m3-mas-opciones");
  let apertura = false;
  p.once("filechooser", () => { apertura = true; });
  await p.click("text=Cotización rápida");
  const guia = p.locator("#modal .cq-guia");
  await cargarDosFotos(guia);
  ok(!apertura, "Cotización rápida muestra guía sin abrir la cámara automáticamente");
  await guia.getByRole("button", { name: "Buscar precio" }).click();
  await p.waitForSelector("#resTag", { timeout: 25000 }).catch(() => {});
  ok(await p.isVisible("#resTag"), "Las dos fotos confirmadas producen el resultado");
  ok(!/object Object/.test(await p.textContent("#resBox")), "La comparativa dice en qué tiendas buscó (no «[object Object]»)");
  await p.waitForTimeout(1200); await foto(p, "m4-rapida-precio");
  // guardar y verlo arriba en el inventario
  await p.click("button:has-text('Guardar en inventario')"); await p.waitForTimeout(1200);
  ok(await p.isVisible("button:has-text('Ver mi inventario')"), "Después de guardar hay un botón «Ver mi inventario»");
  await p.click("button:has-text('Ver mi inventario')"); await p.waitForTimeout(1200);
  const nuevos = await p.textContent("#invNuevos");
  ok(/Lo último que guardaste/.test(nuevos) && (await p.locator("#invNuevos .hitem").count()) === 1, "En Inventario, lo guardado aparece arriba en «Lo último que guardaste»");
  await foto(p, "m5-inventario-ultimo");
  // historial desde el inventario
  await p.click("#invNuevos button:has-text('Historial')"); await p.waitForTimeout(1200);
  ok(p.url().endsWith("#cotizar") && await p.isVisible("#histBox"), "El botón Historial lleva a las cotizaciones anteriores");
  // profunda: el flujo de siempre (estado, cuánto piden), sin abrir la cámara sola
  await p.click("#navMas"); await p.waitForTimeout(400);
  let abrioCamara = false; p.once("filechooser", () => { abrioCamara = true; });
  await p.click("text=Cotización profunda"); await p.waitForTimeout(1200);
  ok(!abrioCamara && p.url().endsWith("#cotizar") && await p.isVisible("#btnCotizar"), "Cotización profunda abre el formulario completo, sin cámara automática");

  /* ---------- del cotizador rápido (/app) al inventario ---------- */
  // un plan de negocio que entra a /app va directo a /negocio#inventario; el cotizador sencillo se abre con ?sencillo
  await p.goto(A + "/app"); await p.waitForURL(/\/negocio#inventario/, { timeout: 15000 }).catch(() => {});
  ok(/\/negocio#inventario$/.test(p.url()), "Al ingresar con un plan de negocio, entra a /negocio#inventario (" + p.url() + ")");
  await p.goto(A + "/app?sencillo"); await p.waitForSelector("#vCot:not([hidden])");
  await cargarDosFotos(p.locator("#foto"));
  await p.click("#btnCot"); await p.waitForSelector("#res .rc", { timeout: 25000 });
  const titulo = (await p.textContent("#res .rc h2, #res .rc h3").catch(() => "")) || "";
  ok(await p.isVisible("button:has-text('Guardar en mi inventario')"), "/app: hay un botón «Guardar en mi inventario»");
  await p.click("button:has-text('Guardar en mi inventario')");
  await p.waitForURL(/\/negocio/); await listo();
  await p.waitForFunction(() => document.querySelectorAll("#invNuevos .hitem").length >= 2, null, { timeout: 20000 }).catch(() => {});
  const n2 = await p.locator("#invNuevos .hitem").count();
  ok(n2 === 2 && p.url().endsWith("#inventario"), "/app: la cotización llega al inventario y aparece arriba (" + n2 + " productos)" + (titulo ? " · " + titulo.trim().slice(0, 30) : ""));
  ok(await p.evaluate(() => !localStorage.getItem("cq.pasar")), "Lo que se pasó no queda repetido para la próxima vez");
  await foto(p, "m6-desde-app");
  await p.waitForTimeout(4000);
  const st = (await llamar(p, "/state")).j;
  const enNube = JSON.parse((st.data || {})["altoque.v2.inv"] || "[]").filter((i) => !i.ej).length;
  ok(enNube === 2, "Los dos productos quedaron guardados en la nube (" + enNube + ")");
  await p.reload(); await listo(); await p.waitForTimeout(800);
  ok((await p.locator("#invNuevos .hitem").count()) === 2, "Al recargar, no se duplica nada");

  ok(errs.length === 0, "Sin errores de JavaScript" + (errs.length ? ": " + errs.join(" | ") : ""));
  await b.close();
  process.exit(fallas ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
