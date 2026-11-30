const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium } = require("playwright");
const { cargarDosFotos, FRENTE, ETIQUETA, GALERIA } = require("./captura-navegador.cjs");
const BASE = process.env.BASE || "http://127.0.0.1:8788";
const uniq = () => Math.random().toString(36).slice(2, 10);

(async () => {
  const browser = await chromium.launch();
  try {
    for (const ruta of ["app", "negocio"]) {
      const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true, serviceWorkers: "block" });
      const page = await context.newPage();
      const errores = [];
      page.on("pageerror", (e) => errores.push(e.message));
      const capturar = async (nombre) => {
        if (process.env.CAPTURAS) await page.screenshot({ path: path.join(process.env.CAPTURAS, ruta + "-" + nombre + ".png"), animations: "disabled" });
      };
      const alta = await context.request.post(BASE + "/api/signup", { headers: { origin: BASE, "cf-connecting-ip": "10.11." + Math.floor(Math.random() * 250) + "." + Math.floor(Math.random() * 250) }, data: {
        tipo: "personal", negocio: "Cuenta de prueba", email: uniq() + "@gmail.com", wa: String(71000000 + Math.floor(Math.random() * 7999999)), pass: "clave-segura-123",
      } });
      assert.equal(alta.status(), 200, await alta.text());
      const peticiones = [];
      let escenario = "FOTOILEGIBLE";
      await page.route("**/api/cotizar", async (route) => {
        const b = route.request().postDataJSON();
        peticiones.push(b);
        await route.continue({ postData: JSON.stringify({ ...b, params: { ...b.params, notas: escenario } }) });
      });
      await page.goto(BASE + "/" + ruta + (ruta === "negocio" ? "#cotizar" : ""));
      const abrir = async () => {
        if (ruta === "app") {
          await page.waitForSelector("#vCot:not([hidden])");
          return page.locator("#foto");
        }
        await page.waitForFunction(() => window.CQ?.listo);
        await page.locator("#navMas").click();
        await page.getByRole("button", { name: /Cotización rápida/ }).click();
        return page.locator("#modal .cq-guia");
      };
      let guia = await abrir();
      const frente = guia.getByRole("heading", { name: "Fotografía el frente" });
      await frente.waitFor();
      if (ruta === "negocio") await page.locator("#mdClose").waitFor();
      const accionBuscar = () => ruta === "app" ? page.locator("#btnCot") : guia.getByRole("button", { name: "Buscar precio" });
      assert.equal(ruta === "app" ? await accionBuscar().isEnabled() : await accionBuscar().count(), ruta === "app" ? false : 0);
      const [selector] = await Promise.all([page.waitForEvent("filechooser", { timeout: 8000 }), guia.getByRole("button", { name: "Tomar foto", exact: true }).tap()]);
      assert.equal(await selector.element().getAttribute("capture"), "environment");
      await selector.setFiles(FRENTE);
      await guia.getByRole("button", { name: "Usar esta foto" }).click();
      assert.equal(peticiones.length, 0);
      await guia.getByRole("button", { name: "Cancelar captura" }).click();
      if (ruta === "negocio") await page.locator("#modal").waitFor({ state: "hidden" });
      assert.equal(peticiones.length, 0);
      guia = await abrir();
      await guia.scrollIntoViewIfNeeded();
      await cargarDosFotos(guia, capturar);
      const f0 = await guia.locator("figure img").first().getAttribute("src");
      await guia.getByRole("button", { name: "Repetir Etiqueta / información" }).click();
      await guia.locator(GALERIA).setInputFiles(FRENTE);
      await guia.getByRole("alert").getByText("Usa una foto distinta").waitFor();
      await guia.locator(GALERIA).setInputFiles(ETIQUETA);
      await guia.getByRole("button", { name: "Usar esta foto" }).click();
      assert.equal(await guia.locator("figure img").first().getAttribute("src"), f0);
      assert.equal(peticiones.length, 0);
      await accionBuscar().evaluate((b) => { b.click(); b.click(); });
      await page.getByText("Se descontó 1 de tus 3 cotizaciones semanales.", { exact: false }).waitFor();
      assert.equal(peticiones.length, 1);
      assert.equal(peticiones[0].modalidad, "rapida");
      assert.equal(peticiones[0].images.length, 2);
      assert.notEqual(peticiones[0].images[0], peticiones[0].images[1]);
      await capturar("06-aviso-error");
      await page.emulateMedia({ reducedMotion: "reduce" });
      if (ruta === "app") await page.getByRole("button", { name: "Empezar de nuevo" }).click();
      guia = await abrir();
      escenario = "GENERICO";
      await cargarDosFotos(guia, async (paso) => {
        if (paso === "03-giro") {
          assert.equal(await guia.locator(".cq-guia-caja").evaluate((e) => getComputedStyle(e).animationName), "none");
          await capturar("07-giro-sin-movimiento");
        }
      });
      await accionBuscar().click();
      await page.getByText("Producto genérico", { exact: true }).waitFor();
      await capturar("08-resultado-generico");
      assert.equal(peticiones.length, 2);
      assert.deepEqual(errores, []);
      console.log("PASA " + ruta + ": guía, galería, cámara, cancelar, edición, doble pulsación, movimiento reducido, error y genérico (390 px)");
      await context.close();
    }
  } finally {
    await browser.close();
  }
})().catch((e) => { console.error(e); process.exitCode = 1; });
