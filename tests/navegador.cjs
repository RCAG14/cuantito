const { cargarDosFotos } = require("./captura-navegador.cjs");
// Prueba en navegador (Playwright) de los flujos principales, con IA simulada. Guarda capturas en CAPTURAS (si se indica).
// Uso: con el servidor local corriendo (bash tests/correr.sh lo hace todo), node tests/navegador.cjs
const { chromium } = require("playwright");
const { execFileSync } = require("child_process");
const path = require("path");
const BASE = process.env.BASE || "http://127.0.0.1:8788";
const SALIDA = process.env.CAPTURAS || "";
const PERSIST = process.env.PERSIST;
let fallas = 0;
const ok = (c, m) => { console.log((c ? "PASA " : "FALLA") + " " + m); if (!c) fallas++; };
const foto = async (p, n) => { if (SALIDA) await p.screenshot({ path: path.join(SALIDA, n + ".png"), fullPage: false }); };
const sql = (q) => execFileSync(process.execPath, ["node_modules/wrangler/bin/wrangler.js", "d1", "execute", "cuantito", "--local", "--persist-to", PERSIST, "--command", q], { stdio: "ignore" });
const tel = () => String(71000000 + Math.floor(Math.random() * 8999999));
(async () => {
  const b = await chromium.launch();
  const errs = [];
  const nueva = async (vp) => { const c = await b.newContext({ viewport: vp, deviceScaleFactor: 1 }); const p = await c.newPage(); p.on("pageerror", (e) => errs.push(e.message)); p.on("dialog", (d) => d.dismiss()); return p; };

  // 1. Cliente en celular: crear cuenta, cotizar con foto, ver resultado, historial y cuenta
  const p = await nueva({ width: 390, height: 844 });
  await p.goto(BASE + "/app#crear"); await p.waitForSelector("#vAuth:not([hidden])");
  if (!(await p.isVisible("#tipos .tipo >> nth=0"))) await p.click("#tCrear");
  await p.click("#tipos .tipo >> nth=0"); await p.fill("#rNom", "Cliente de prueba"); await p.fill("#rMail", "prueba" + Date.now() + "@gmail.com");
  await p.fill("#rWa", tel()); await p.fill("#rPass", "clave-segura-123");
  await p.click("#fCrear2 button[type=submit]"); await p.waitForSelector("#vCot:not([hidden])");
  ok(/3 de 3/.test(await p.textContent("#cupo")), "Cuenta nueva con 3 cotizaciones gratis");
  await cargarDosFotos(p.locator("#foto"));
  await p.fill("#inPiden", "120");
  await foto(p, "01-celular-antes-de-cotizar");
  await p.click("#btnCot"); await p.waitForSelector("#res .rc", { timeout: 20000 }); await p.waitForTimeout(1200);
  await foto(p, "02-celular-resultado");
  ok(await p.isVisible("#res .rfoto img"), "El resultado muestra la foto de referencia");
  ok(/Precios consultados/.test(await p.textContent("#res")), "El resultado dice cuándo se consultaron los precios");
  ok(await p.isVisible("text=¿Identificó mal el producto? Avísanos"), "Hay botón para avisar un error");
  ok(/2 de 3/.test(await p.textContent("#cupo")), "El cupo baja a 2 (lo confirma el servidor)");
  await p.click("text=¿Identificó mal el producto? Avísanos"); await p.fill("#ovB input", "prueba"); await p.click("#ovB >> text=Enviar aviso"); await p.waitForTimeout(500);
  ok((await p.textContent("#toast")).includes("Gracias"), "El aviso de error se envía");
  await p.click("text=Ver mi historial"); await p.waitForTimeout(400);
  ok((await p.textContent("#histMas")).includes("Mejorar plan"), "El historial ofrece mejorar plan (sin descargar)");
  await foto(p, "03-celular-historial");
  // cancelar una cotización lenta: no se promete nada, se informa el cupo real
  await p.click("text=Cotizar otro producto").catch(() => {}); await p.evaluate(() => window.scrollTo(0, 0));
  await p.fill("#inNota", "LENTO taladro"); await cargarDosFotos(p.locator("#foto")); await p.click("#btnCot"); await p.waitForTimeout(800); await p.click("#btnCancel");
  await p.waitForTimeout(12000);
  const tt = await p.textContent("#toast");
  ok(/(Cancelada|Te quedan|ya estaba lista)/.test(tt), "Al cancelar se informa el cupo real del servidor: «" + tt.trim() + "»");
  await p.click("#btnCuenta"); await p.waitForTimeout(400);
  const hojaT = await p.textContent("#ovB");
  ok(!hojaT.includes("null") && /Se renuevan el/.test(hojaT), "La hoja de cuenta no tiene «null» y dice cuándo se renuevan");
  await foto(p, "04-celular-cuenta");

  // 2. Dueño: aprobar un pago con número de operación y confirmación de contraseña
  const d = await nueva({ width: 1280, height: 900 });
  const r0 = await d.request.post(BASE + "/api/signup", { headers: { origin: BASE }, data: { tipo: "negocio", negocio: "Dueño de prueba", email: "dueno" + Date.now() + "@gmail.com", wa: "64047012", pass: "clave-del-dueno-1", codigo: "codigo-de-prueba-local-123" } });
  if (r0.status() !== 200) await d.request.post(BASE + "/api/login", { headers: { origin: BASE }, data: { wa: "64047012", pass: "clave-del-dueno-1" } });
  // el cliente sube un comprobante
  await p.keyboard.press("Escape");
  await p.evaluate(async () => { const c = document.createElement("canvas"); c.width = c.height = 240; const bl = await new Promise((r) => c.toBlob(r, "image/png")); const fd = new FormData(); fd.append("plan", "personal"); fd.append("foto", bl, "c.png"); await fetch("/api/pago", { method: "POST", body: fd }); });
  if (PERSIST) sql("DELETE FROM reauth");
  await d.goto(BASE + "/admin"); await d.waitForSelector("text=Presupuesto de IA");
  ok(await d.isVisible("text=Pagos por revisar"), "Panel del dueño abre");
  await foto(d, "05-dueno-panel");
  const card = d.locator(".c", { hasText: "Cliente de prueba" }).first();
  await card.locator("text=Llegó, activar").click(); await d.waitForTimeout(300);
  ok((await d.textContent("#app")).includes("banco"), "Sin los datos del banco no activa");
  await card.locator("select").selectOption("bnb"); await card.locator("input[id^=ref-]").fill("OP" + Date.now());
  await card.locator("input[id^=monto-]").fill("49"); await card.locator("text=Llegó, activar").click(); await d.waitForTimeout(300);
  ok((await d.textContent("#app")).includes("casilla"), "Pide confirmar que vio el dinero en su banco");
  await card.locator("input[type=checkbox]").check(); await card.locator("text=Llegó, activar").click();
  await d.waitForSelector(".ov input[type=password]"); await foto(d, "06-dueno-confirma-clave");
  await d.fill(".ov input[type=password]", "clave-del-dueno-1"); await d.click(".ov >> text=Confirmar");
  await d.waitForTimeout(1500);
  ok((await d.locator(".c", { hasText: "Cliente de prueba" }).count()) === 0, "Tras confirmar la contraseña, el pago queda aprobado");
  await d.click("text=Buscar"); await d.waitForTimeout(600); await foto(d, "07-dueno-catalogo");

  // 3. Página principal y /negocio sin errores
  const l = await nueva({ width: 390, height: 844 });
  await l.goto(BASE + "/"); await l.waitForTimeout(1200); await foto(l, "08-portada-celular");
  const n = await nueva({ width: 390, height: 844 });
  await n.goto(BASE + "/negocio"); await n.waitForTimeout(1500);
  const planes = await n.evaluate(() => (document.querySelector("#plans") || {}).textContent || "");
  ok(!/500 cotizaciones|3 días de uso|Paquete extra/.test(planes) && /Cotizador Pro/.test(planes), "/negocio muestra los planes vigentes (sin textos viejos)");
  ok(errs.length === 0, "Sin errores de JavaScript" + (errs.length ? ": " + errs.join(" | ") : ""));
  await b.close();
  process.exit(fallas ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
