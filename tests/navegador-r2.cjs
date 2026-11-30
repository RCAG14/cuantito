const { cargarDosFotos } = require("./captura-navegador.cjs");
// Pruebas en navegador de la reauditoría: R2-02 (datos de una cuenta nunca se ven en otra), R2-03 (recuperar una
// cotización al recargar) y R2-05 (anti-robots en los dos caminos de registro). Las corre tests/correr.sh.
const { chromium } = require("playwright");
const A = "http://127.0.0.1:8788", B = "http://127.0.0.1:8787";
let fallas = 0;
const ok = (c, m) => { console.log((c ? "PASA " : "FALLA") + " " + m); if (!c) fallas++; };
const tel = () => String(73000000 + Math.floor(Math.random() * 8999999));
const uniq = () => Math.random().toString(36).slice(2, 9);
const espera = (ms) => new Promise((r) => setTimeout(r, ms));
// Turnstile falso: dibuja la casilla y devuelve un token que el servidor de pruebas acepta
const TS_FALSO = `window.turnstile = { render(sel, o) { const e = document.querySelector(sel); e.textContent = "No soy un robot (prueba)"; e.dataset.accion = o.action; return 1; }, getResponse() { return "ok-signup"; }, reset() {} };`;

(async () => {
  const b = await chromium.launch();
  const errs = [];
  const contexto = async () => { const c = await b.newContext({ viewport: { width: 390, height: 844 } }); c.on("page", (p) => p.on("pageerror", (e) => errs.push(e.message))); return c; };
  // las llamadas se hacen DESDE una página (como el navegador real), así la cookie segura de la sesión se guarda y se manda
  const paginas = new Map();
  const pag = async (ctx, base) => { const k = ctx; if (!paginas.has(k)) { const x = await ctx.newPage(); await x.goto(base + "/sw.js"); paginas.set(k, x); } return paginas.get(k); };
  const llamar = async (ctx, base, ruta, data, m) => { const x = await pag(ctx, base); return x.evaluate(async ([r, d, m]) => { const o = { method: m || (d ? "POST" : "GET"), headers: { "content-type": "application/json", "cf-connecting-ip": "10.5." + Math.floor(Math.random() * 250) + "." + Math.floor(Math.random() * 250) } }; if (d) o.body = JSON.stringify(d); const y = await fetch("/api" + r, o); return { s: y.status, j: await y.json().catch(() => ({})) }; }, [ruta, data, m]); };
  const post = (ctx, base, ruta, data) => llamar(ctx, base, ruta, data || {});
  // dueño (para dar planes) en el servidor A
  const dctx = await b.newContext();
  const alta = await post(dctx, A, "/signup", { tipo: "negocio", negocio: "Dueño", email: "dueno" + uniq() + "@gmail.com", wa: "64047012", pass: "clave-del-dueno-1", codigo: "codigo-de-prueba-local-123" });
  if (alta.s !== 200) await post(dctx, A, "/login", { wa: "64047012", pass: "clave-del-dueno-1" });
  await post(dctx, A, "/admin/confirmar", { pass: "clave-del-dueno-1" });
  const nuevaCuenta = async (ctx) => {
    const wa = tel(), r = await post(ctx, A, "/signup", { tipo: "emprendimiento", negocio: "Tienda " + uniq(), email: uniq() + "@gmail.com", wa, pass: "clave-segura-123" });
    const me = r.j.me;
    await post(dctx, A, "/admin/usuario", { id: me.cuenta, plan: "emp", dias: 30 });
    return { wa, id: me.cuenta };
  };
  // la página puede recargarse sola (eso es lo que se prueba): se lee cuando terminó de cargar, reintentando
  const estable = async (p, fn) => { for (let i = 0; ; i++) { try { await p.waitForLoadState("load"); return await fn(); } catch (e) { if (i >= 6) throw e; await espera(1000); } } };
  const datosLocales = (p) => estable(p, () => p.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("altoque.v2.")).map((k) => localStorage.getItem(k)).join("|")));
  const textoPagina = (p) => estable(p, () => p.textContent("body"));

  /* ---------- R2-02 ---------- */
  const ctx = await contexto(), p = await ctx.newPage();
  const cA = await nuevaCuenta(ctx);
  await p.goto(A + "/negocio"); await p.waitForFunction(() => !document.documentElement.classList.contains("cq-ver"), null, { timeout: 15000 }); await p.waitForTimeout(1500);
  await p.evaluate(() => localStorage.setItem("altoque.v2.inv", JSON.stringify([{ nombre: "SECRETO-DE-A" }])));
  await p.waitForTimeout(4000);
  const stA = (await llamar(ctx, A, "/state")).j;
  ok(JSON.stringify(stA.data || {}).includes("SECRETO-DE-A"), "El inventario de A se guardó en la nube de A");
  // A sale (desde el servidor, sin pasar por el botón) y en el mismo navegador entra B; el servidor no deja leer lo de B
  await post(ctx, A, "/logout", {});
  const cB = await nuevaCuenta(ctx);
  const puts = [];
  await p.route("**/api/state", (r) => { if (r.request().method() === "PUT") puts.push(1); r.fulfill({ status: 500, body: "{}" }); });
  await p.goto(A + "/negocio"); await p.waitForTimeout(6000);
  ok(!(await datosLocales(p)).includes("SECRETO-DE-A"), "Al entrar otra cuenta sin poder leer su nube, lo de A se borró del aparato");
  ok(!(await textoPagina(p)).includes("SECRETO-DE-A"), "Lo de A no aparece en pantalla para B");
  await p.evaluate(() => localStorage.setItem("altoque.v2.inv", JSON.stringify([{ nombre: "DE-B" }]))); await p.waitForTimeout(3000);
  ok(puts.length === 0, "Sin poder leer la nube, no se sube nada (no se pisa lo guardado de B)");
  await p.unroute("**/api/state");
  const stA2 = await (async () => { const c2 = await b.newContext(); await post(c2, A, "/login", { wa: cA.wa, pass: "clave-segura-123" }); const j = (await llamar(c2, A, "/state")).j; await c2.close(); return j; })();
  ok(JSON.stringify(stA2.data || {}).includes("SECRETO-DE-A"), "Los datos de A siguen intactos en su nube");
  // salir en otra pestaña: esta pestaña se recarga y queda sin los datos
  await p.goto(A + "/negocio"); await p.waitForFunction(() => !document.documentElement.classList.contains("cq-ver"), null, { timeout: 15000 }); await p.waitForTimeout(1500);
  await p.evaluate(() => localStorage.setItem("altoque.v2.inv", JSON.stringify([{ nombre: "DE-B-2" }]))); await p.waitForTimeout(3000);
  const p2 = await ctx.newPage(); await p2.goto(A + "/negocio"); await p2.waitForFunction(() => !document.documentElement.classList.contains("cq-ver"), null, { timeout: 15000 }); await p2.waitForTimeout(1000);
  await p2.evaluate(async () => { for (const k of Object.keys(localStorage)) if (k.startsWith("altoque.v2.") || k.startsWith("cq.")) localStorage.removeItem(k); await fetch("/api/logout", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }); });
  await p.waitForTimeout(5000);
  ok(!(await datosLocales(p)).includes("DE-B-2") && !(await textoPagina(p)).includes("DE-B-2"), "Al salir en otra pestaña, esta también queda sin los datos de B");
  let cargas = 0; p.on("load", () => cargas++); await p.waitForTimeout(6000);
  ok(cargas <= 1, "Sin sesión, /negocio no se recarga sin fin (" + cargas + " recargas en 6 s)");
  await ctx.close(); void cB;

  /* ---------- R2-03: recargar a la mitad de una cotización ---------- */
  const c3 = await contexto(), q = await c3.newPage();
  await post(c3, A, "/signup", { tipo: "personal", negocio: "Cliente " + uniq(), email: uniq() + "@gmail.com", wa: tel(), pass: "clave-segura-123" });
  await q.goto(A + "/app"); await q.waitForSelector("#vCot:not([hidden])");
  await q.fill("#inNota", "LENTO taladro " + uniq()); await cargarDosFotos(q.locator("#foto")); await q.click("#btnCot"); await q.waitForTimeout(1500);
  await q.reload(); await q.waitForSelector("#vCot:not([hidden])");
  ok(await q.isVisible("#prog"), "Al recargar, la app sigue esperando la misma cotización");
  await q.waitForSelector("#res .rc", { timeout: 30000 }).catch(() => {});
  ok(await q.isVisible("#res .rc"), "La cotización se recupera sin volver a pedirla");
  await q.waitForTimeout(800);
  ok(/2 de 3/.test(await q.textContent("#cupo")), "Se descontó una sola vez");
  const hist = await q.evaluate(() => Object.keys(localStorage).filter((k) => k.endsWith("hist")).map((k) => JSON.parse(localStorage.getItem(k)).length));
  ok(hist.length === 1 && hist[0] === 1, "Queda una sola vez en el historial");
  await c3.close();

  /* ---------- R2-05: Turnstile en los dos caminos de registro (servidor B) ---------- */
  for (const [nombre, inicio] of [["/app", B + "/app#crear"], ["/negocio", B + "/negocio"]]) {
    const c = await contexto(), r = await c.newPage();
    const altas = [];
    await r.route("https://challenges.cloudflare.com/**", (x) => x.fulfill({ status: 200, contentType: "application/javascript", body: TS_FALSO }));
    r.on("request", (x) => { if (x.url().endsWith("/api/signup")) altas.push(x.postDataJSON()); });
    await r.goto(inicio); await r.waitForTimeout(1500);
    if (nombre === "/negocio") { await r.evaluate(() => window.cloudAbrirReg("emp")); await r.waitForURL(/\/app\?/); }
    await r.waitForSelector("#vAuth:not([hidden])");
    if (!(await r.isVisible("#fCrear2"))) { if (!(await r.isVisible("#tipos .tipo >> nth=0"))) await r.click("#tCrear"); await r.click("#tipos .tipo >> nth=0"); }
    await r.waitForSelector("#rTs:has-text('No soy un robot')");
    ok((await r.getAttribute("#rTs", "data-accion")) === "signup", `${nombre}: la verificación anti-robots aparece (acción «signup»)`);
    await r.fill("#rNom", "Alta " + uniq()); await r.fill("#rMail", uniq() + "@gmail.com"); await r.fill("#rWa", tel()); await r.fill("#rPass", "clave-segura-123");
    await r.click("#fCrear2 button[type=submit]"); await r.waitForTimeout(3000);
    ok(altas.length === 1 && altas[0].turnstile === "ok-signup", `${nombre}: el registro manda el token de verificación`);
    if (nombre === "/negocio") ok(/\/negocio/.test(r.url()), "/negocio: al terminar vuelve a /negocio (" + r.url() + ")");
    else ok(await r.isVisible("#vCot:not([hidden])"), "/app: la cuenta queda creada y entra al cotizador");
    await c.close();
  }
  ok(errs.length === 0, "Sin errores de JavaScript" + (errs.length ? ": " + errs.join(" | ") : ""));
  await b.close(); await dctx.close().catch(() => {});
  process.exit(fallas ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
