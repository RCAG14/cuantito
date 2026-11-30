/* Cuantito · cotizador (web). Todo pasa por /api; las fotos se achican aquí y no se guardan en el servidor. */
(function () {
  "use strict";
  const $ = (s) => document.querySelector(s);
  const h = (t, a = {}, ...k) => { const e = document.createElement(t); for (const [n, v] of Object.entries(a)) { if (v == null || v === false) continue; if (n.startsWith("on")) e.addEventListener(n.slice(2), v); else if (n === "text") e.textContent = v; else e.setAttribute(n, v === true ? "" : v); } k.flat().forEach((x) => x != null && x !== false && e.append(x)); return e; };
  // Historial y ajustes se guardan aparte por cada cuenta (en un celular compartido, nadie ve lo de otro).
  const PROPIAS = ["hist", "ajustes"];
  const clave = (k) => "cq." + (PROPIAS.includes(k) ? (ME && ME.cuenta ? ME.cuenta : "sin-cuenta") + "." : "") + k;
  const LS = { get(k, d) { try { const v = localStorage.getItem(clave(k)); return v == null ? d : JSON.parse(v); } catch (e) { return d; } }, set(k, v) { try { localStorage.setItem(clave(k), JSON.stringify(v)); } catch (e) {} } };
  // Las versiones anteriores guardaban un historial compartido entre cuentas: se borra para no mostrarlo a otra persona.
  try { localStorage.removeItem("cq.hist"); localStorage.removeItem("cq.ajustes"); } catch (e) {}
  const fmt = (n) => Math.round(n).toLocaleString("es-BO");
  const bs = (n) => "Bs " + fmt(n);
  // Redondeo según el tamaño del precio: un producto de Bs 4 no debe quedar en Bs 0.
  const r10 = (n) => { if (!(n > 0)) return 0; const paso = n < 20 ? 1 : n < 200 ? 5 : 10; return Math.max(paso, Math.round(n / paso) * paso); };
  async function api(ruta, opt = {}) {
    const r = await fetch("/api" + ruta, { credentials: "same-origin", ...opt, headers: opt.body && !(opt.body instanceof FormData) ? { "content-type": "application/json" } : undefined });
    let d = {}; try { d = await r.json(); } catch (e) {}
    if (!r.ok) { const e = new Error((d.error || "No hay conexión. Intenta de nuevo.") + (d.detalle ? " [Detalle para el dueño: " + d.detalle + "]" : "")); e.status = r.status; e.codigo = d.codigo || ""; throw e; }
    return d;
  }
  let tt; function toast(t, ms = 3200) { const el = $("#toast"); el.textContent = t; el.classList.add("on"); clearTimeout(tt); tt = setTimeout(() => el.classList.remove("on"), ms); }

  /* ---------- hoja (modal) ---------- */
  let ultimoFoco = null;
  function hoja(...hijos) { ultimoFoco = document.activeElement; $("#ovB").replaceChildren(...hijos.flat().filter((x) => x != null && x !== false)); $("#ov").hidden = false; const f = $("#ovB").querySelector("button,a,input,select"); (f || $("#ovX")).focus(); }
  function cerrarHoja() { $("#ov").hidden = true; if (ultimoFoco && ultimoFoco.focus) ultimoFoco.focus(); }
  $("#ovX").addEventListener("click", cerrarHoja);
  $("#ov").addEventListener("click", (e) => { if (e.target.id === "ov") cerrarHoja(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("#ov").hidden) cerrarHoja(); });

  /* ---------- datos fijos ---------- */
  const ESTADOS = [["sellado", "Nuevo sellado", 1], ["abierta", "Caja abierta", 0.9], ["comonuevo", "Como nuevo", 0.8], ["muybueno", "Muy bueno", 0.7], ["detalles", "Con detalles", 0.55], ["repuestos", "Para repuestos", 0.25]];
  const DETALLES = [["pieza", "Falta una pieza", 8], ["caja", "Sin caja original", 5], ["rayones", "Rayones o golpes", 10], ["roto", "Roto o quebrado", 30], ["noenciende", "No enciende o sin probar", 35], ["manual", "Sin manual", 2]];
  const TIPOS = [
    { k: "personal", t: "Uso personal", d: "Saber si te están cobrando de más antes de comprar.", p: "Gratis para empezar · Personal 49 Bs" },
    { k: "emprendimiento", t: "Emprendimiento", d: "Vendes en lives, Marketplace o cajas y quieres poner buen precio.", p: "Gratis para empezar · Emprendedor 189 Bs" },
    { k: "negocio", t: "Negocio", d: "Tienda con vendedores, lotes y reportes.", p: "Gratis para empezar · Negocio 369 Bs" },
  ];
  let ME = null, CONF = {};
  const S = { fotos: [], estado: "sellado", det: new Set() };

  /* ---------- arranque ---------- */
  async function arrancar() {
    await api("/config").then((c) => { CONF = c; }).catch(() => {});
    try { const r = await api("/me"); ME = r.me; ME.pend = r.pagoPendiente; } catch (e) { ME = null; }
    $("#cargando").hidden = true;
    if (/[?&]dueno\b/.test(location.search)) { $("#rCodL").hidden = false; $("#fDueno").hidden = false; }
    if (!ME) { verAuth(); return; }
    // al entrar con otra cuenta, los datos del negocio de la cuenta anterior que quedaron en este aparato se borran
    try { const ant = localStorage.getItem("cq.uid"); if (ant && ant !== ME.cuenta && ant !== ME.wa) borrarNegocioLocal(); } catch (e) {}
    const volver = new URLSearchParams(location.search).get("volver");
    if (volver === "negocio" && sessionStorage.getItem("cq.volver")) { sessionStorage.removeItem("cq.volver"); location.href = "/negocio"; return; }
    // Los planes de negocio (Emprendedor, Negocio + Live) y el dueño trabajan en /negocio (inventario y barra de abajo).
    // /app queda para los planes personales. Con ?sencillo se puede abrir igual desde el menú.
    if ((["emp", "neg"].includes(ME.plan) || ME.admin) && !/[?&]sencillo\b/.test(location.search)) { location.replace("/negocio#inventario"); return; }
    verCot();
    recuperarPendiente();
  }
  // Datos del inventario (/negocio) guardados en este aparato: se borran al salir o al cambiar de cuenta.
  function borrarNegocioLocal() {
    try { Object.keys(localStorage).filter((k) => k.startsWith("altoque.v2.") || ["cq.uid", "cq.v", "cq.home"].includes(k) || k.startsWith("cq.respaldo")).forEach((k) => localStorage.removeItem(k)); } catch (e) {}
  }

  /* ---------- entrar / crear cuenta ---------- */
  function tab(cual) {
    $("#tEntrar").setAttribute("aria-selected", String(cual === "e")); $("#tCrear").setAttribute("aria-selected", String(cual === "c"));
    $("#fEntrar").hidden = cual !== "e"; $("#fCrear1").hidden = cual !== "c"; $("#fCrear2").hidden = true;
  }
  let tipoSel = null, tsId = null;
  // Verificación anti-robots (Cloudflare Turnstile): solo aparece si el dueño la activó.
  // Si /config no cargó, se vuelve a pedir; si el desafío falla o vence, se avisa y se puede reintentar.
  async function ponerTurnstile() {
    if (!CONF.planes) await api("/config").then((c) => { CONF = c; }).catch(() => {});
    if (!CONF.turnstile || tsId != null || !$("#rTs")) return;
    const aviso = (t) => { $("#rErr").textContent = t; };
    const pintar = () => {
      try {
        tsId = window.turnstile.render("#rTs", { sitekey: CONF.turnstile, language: "es", action: "signup",
          "error-callback": () => { aviso("No se pudo cargar la verificación «No soy un robot». Revisa tu conexión y toca «Crear mi cuenta» otra vez."); try { window.turnstile.reset(tsId); } catch (e) {} },
          "expired-callback": () => { aviso("La verificación venció: márcala otra vez."); try { window.turnstile.reset(tsId); } catch (e) {} } });
      } catch (e) { aviso("No se pudo cargar la verificación. Recarga la página."); }
    };
    if (window.turnstile) { pintar(); return; }
    const sc = document.createElement("script"); sc.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit"; sc.async = true; sc.onload = pintar;
    sc.onerror = () => aviso("No se pudo cargar la verificación «No soy un robot». Revisa tu conexión y recarga la página."); document.head.append(sc);
  }
  function verAuth() {
    $("#vAuth").hidden = false; $("#vCot").hidden = true; $("#cupo").hidden = true; $("#btnCuenta").hidden = true;
    $("#tipos").replaceChildren(...TIPOS.map((x) => h("button", { class: "tipo", type: "button", onclick: () => { tipoSel = x; $("#fCrear1").hidden = true; $("#fCrear2").hidden = false; $("#paso2").textContent = "Paso 2 de 2 · " + x.t; ponerTurnstile(); $("#rNomL").textContent = x.k === "personal" ? "Tu nombre" : "Nombre de tu negocio"; $("#rNom").focus(); } }, h("b", { text: x.t }), h("span", { text: x.d }), h("em", { text: x.p }))));
    const q = new URLSearchParams(location.search), refUrl = (q.get("ref") || "").replace(/[^\w-]/g, "").slice(0, 20);
    if (refUrl) try { localStorage.setItem("cq.ref", refUrl.toUpperCase()); } catch (e) {}
    $("#rRef").value = refUrl.toUpperCase() || (localStorage.getItem("cq.ref") || "").replace(/"/g, "");
    if (q.get("volver") === "negocio") try { sessionStorage.setItem("cq.volver", "1"); } catch (e) {}
    tab(location.hash === "#crear" ? "c" : "e");
    const pre = TIPOS.find((x) => x.k === q.get("tipo"));
    if (pre && location.hash === "#crear") [...$("#tipos").children][TIPOS.indexOf(pre)].click();
  }
  $("#tEntrar").addEventListener("click", () => tab("e"));
  $("#tCrear").addEventListener("click", () => tab("c"));
  $("#rVolver").addEventListener("click", () => { $("#fCrear2").hidden = true; $("#fCrear1").hidden = false; });
  $("#fEntrar").addEventListener("submit", async (ev) => {
    ev.preventDefault(); const b = ev.submitter || ev.target.querySelector("button"); $("#lErr").textContent = ""; b.disabled = true;
    try { await api("/login", { method: "POST", body: JSON.stringify({ wa: $("#lWa").value, pass: $("#lPass").value, totp: $("#lTotp").value || undefined }) }); $("#lTotp").value = ""; $("#lTotpL").hidden = true; location.hash = ""; await arrancar(); }
    catch (e) { $("#lErr").textContent = e.message; if (e.codigo === "totp") { $("#lTotpL").hidden = false; $("#lTotp").focus(); } } finally { b.disabled = false; }
  });
  $("#fDueno").addEventListener("submit", async (ev) => {
    ev.preventDefault(); const b = ev.target.querySelector("button"); $("#dErr").textContent = ""; b.disabled = true;
    try { await api("/dueno/activar", { method: "POST", body: JSON.stringify({ wa: $("#dWa").value, codigo: $("#dCod").value, pass: $("#dPass").value }) }); location.href = "/admin"; }
    catch (e) { $("#dErr").textContent = e.message; } finally { b.disabled = false; }
  });
  $("#fCrear2").addEventListener("submit", async (ev) => {
    ev.preventDefault(); const b = ev.target.querySelector("button[type=submit]"); $("#rErr").textContent = ""; b.disabled = true;
    const ts = window.turnstile && tsId != null ? window.turnstile.getResponse(tsId) : undefined;
    if (CONF.turnstile && !ts) { $("#rErr").textContent = "Marca la casilla «No soy un robot»."; b.disabled = false; return; }
    try { await api("/signup", { method: "POST", body: JSON.stringify({ tipo: tipoSel.k, negocio: $("#rNom").value, email: $("#rMail").value, wa: $("#rWa").value, pass: $("#rPass").value, ref: $("#rRef").value, codigo: ($("#rCod") || {}).value || undefined, turnstile: ts }) }); location.hash = ""; await arrancar(); toast("¡Listo! Tienes 3 cotizaciones gratis esta semana."); }
    catch (e) { $("#rErr").textContent = e.message; if (window.turnstile && tsId != null) window.turnstile.reset(tsId); else if (e.codigo === "turnstile") { CONF = {}; ponerTurnstile(); } } finally { b.disabled = false; }
  });

  /* ---------- cupo ---------- */
  function pintarCupo() {
    const q = Math.max(0, ME.limite - ME.usadas);
    const c = $("#cupo"); c.hidden = false; c.textContent = `${q} de ${ME.limite} ${ME.periodo === "semana" ? "esta semana" : "este mes"}`; c.classList.toggle("bajo", q <= 1);
    $("#btnCuenta").hidden = false;
  }

  /* ---------- cotizar ---------- */
  function verCot() {
    $("#vAuth").hidden = true; $("#vCot").hidden = false; pintarCupo();
    $("#estados").replaceChildren(...ESTADOS.map(([k, n]) => h("button", { type: "button", role: "radio", "aria-checked": String(S.estado === k), onclick: (e) => { S.estado = k; [...$("#estados").children].forEach((x) => x.setAttribute("aria-checked", String(x === e.currentTarget))); } }, n)));
    $("#detalles").replaceChildren(...DETALLES.map(([k, n]) => h("button", { type: "button", "aria-pressed": String(S.det.has(k)), onclick: (e) => { S.det.has(k) ? S.det.delete(k) : S.det.add(k); e.currentTarget.setAttribute("aria-pressed", String(S.det.has(k))); } }, n)));
    pintarFotos(); pintarHist();
    if (location.hash === "#foto") $("#foto").scrollIntoView({ block: "center" });
  }
  function achicar(file, lado = 1600, q = 0.85) { // también quita los datos EXIF (ubicación, etc.) al redibujar
    return new Promise((res, rej) => {
      const u = URL.createObjectURL(file), im = new Image();
      im.onload = () => { const k = Math.min(1, lado / Math.max(im.width, im.height)); const c = document.createElement("canvas"); c.width = Math.round(im.width * k); c.height = Math.round(im.height * k); c.getContext("2d").drawImage(im, 0, 0, c.width, c.height); URL.revokeObjectURL(u); res(c.toDataURL("image/jpeg", q)); };
      im.onerror = () => { URL.revokeObjectURL(u); rej(new Error("No pude leer esa imagen.")); };
      im.src = u;
    });
  }
  async function agregarFotos(files) {
    for (const f of [...files].slice(0, 3 - S.fotos.length)) { try { S.fotos.push(await achicar(f)); } catch (e) { toast(e.message); } }
    if (files.length > 3) toast("Máximo 3 fotos por producto.");
    pintarFotos();
  }
  function pintarFotos() {
    $("#fotos").replaceChildren(...S.fotos.map((d, i) => h("figure", {}, h("img", { src: d, alt: "Foto " + (i + 1) }), h("button", { type: "button", "aria-label": "Quitar foto " + (i + 1), onclick: () => { S.fotos.splice(i, 1); pintarFotos(); } }, "×"))));
    $("#foto").hidden = S.fotos.length >= 3;
  }
  $("#inCam").addEventListener("change", (e) => { agregarFotos(e.target.files); e.target.value = ""; });
  $("#inGal").addEventListener("change", (e) => { agregarFotos(e.target.files); e.target.value = ""; });

  // Mientras el servidor no dice en qué paso va, el avance se muestra por tiempo (textos generales).
  const PASOS = ["Revisando la foto…", "Buscando precios…", "Comparando…", "Verificando las fuentes…", "Buscando más fuentes para confirmar…"];
  // Pasos reales que informa el servidor (motor 1.2)
  const FASES = { identificando: "Leyendo marca y modelo…", buscando: "Buscando precios en origen, Bolivia y parecidos…", verificando: "Revisando y comparando las fuentes…", ampliando: "Buscando más fuentes para confirmar…" };
  let ctl = null, timer = null, cancelado = false, ocupado = false, ultimo = null, conFase = false, avanceId = null;
  $("#btnCancel").addEventListener("click", cancelar);
  $("#btnCot").addEventListener("click", () => { if (!ocupado) cotizar(); });
  const nuevoId = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 12));
  const espera = (ms) => new Promise((r) => setTimeout(r, ms));
  // La cotización en curso se anota en este aparato ANTES de mandarla: si se recarga la página o se corta la señal, se recupera.
  const pendiente = { get: () => LS.get("pend", null), set: (v) => LS.set("pend", v), quitar: () => { try { localStorage.removeItem(clave("pend")); } catch (e) {} } };
  PROPIAS.push("pend");
  function ocupar(si) { ocupado = si; $("#btnCot").disabled = si; }
  function verProgreso() {
    $("#formCot").hidden = true; $("#res").hidden = true; $("#prog").hidden = false; $("#histBox").hidden = true;
    const t0 = Date.now(); let i = 0; $("#progT").textContent = PASOS[0]; $("#progS").textContent = "0 s"; conFase = false;
    const pre = $("#progPre"); if (pre) pre.remove();
    clearInterval(timer); timer = setInterval(() => { const s = Math.round((Date.now() - t0) / 1000); $("#progS").textContent = s + " s"; if (s % 6 === 0 && !conFase) $("#progT").textContent = PASOS[Math.min(++i, PASOS.length - 1)]; }, 1000);
  }
  function ocultarProgreso() { clearInterval(timer); avanceId = null; const pre = $("#progPre"); if (pre) pre.remove(); $("#prog").hidden = true; $("#formCot").hidden = false; $("#histBox").hidden = !LS.get("hist", []).length; }
  // Mientras investiga: paso real y resultado preliminar. El preliminar sale solo con precio exacto del mismo modelo
  // y NO dice si comprar o no (eso espera al resultado final, que reemplaza a este solo).
  async function seguirAvance(id, extra) {
    avanceId = id;
    await espera(2500);
    while (avanceId === id) {
      let e = null; try { e = await api("/cotizar/estado?id=" + encodeURIComponent(id)); } catch (er) {}
      if (avanceId !== id) return;
      if (e && e.estado === "procesando") pintarAvance(e, extra);
      await espera(2500);
    }
  }
  function pintarAvance(e, extra) {
    if (e.fase && FASES[e.fase]) { conFase = true; $("#progT").textContent = FASES[e.fase]; }
    const p = e.prelim; if (!p || !(p.min > 0)) return;
    const quien = [p.producto, p.marca].filter(Boolean).join(" ");
    const caja = h("div", { class: "pre", id: "progPre", role: "status" },
      h("small", { text: `Resultado preliminar · ${p.s || "…"} s` + (quien ? " · " + quien : "") }),
      h("b", { text: p.min === p.max ? bs(p.min) : `${bs(p.min)} – ${fmt(p.max)}` }),
      h("p", { class: "mut small", text: p.base === "local" ? "Nuevo en Bolivia, con precios del mismo modelo en Bolivia." : p.base === "revision" ? "Nuevo en Bolivia, ya revisado." : "Nuevo en Bolivia, según su precio de origen + traerlo." }),
      extra && extra.piden ? h("p", { class: "small", text: `Te piden ${bs(extra.piden)}` }) : null,
      h("span", { class: "pre-st", text: e.fase === "ampliando" ? "Confirmando con más fuentes…" : "Verificando precios locales…" }),
      h("span", { class: "pre-bar", "aria-hidden": "true" }, h("i", {})),
      h("p", { class: "mut small", text: "Todavía no te digo si comprar o no: espera el resultado final." }));
    const viejo = $("#progPre"); if (viejo) viejo.replaceWith(caja); else $("#progS").after(caja);
  }
  // Pregunta al servidor cómo quedó una cotización (sin cobrarla de nuevo).
  async function recuperar(id, veces = 8) {
    for (let i = 0; i < veces; i++) {
      await espera(i ? 4000 : 1500);
      try { const e = await api("/cotizar/estado?id=" + encodeURIComponent(id)); if (e.me) { ME = Object.assign(ME, e.me); pintarCupo(); } if (e.estado !== "procesando") return e; } catch (er) { if (er.status === 401) return null; }
    }
    return null;
  }
  // Guarda el resultado en el historial UNA sola vez (aunque llegue por la respuesta y por la recuperación).
  async function listo(d, extra) {
    pendiente.quitar();
    if (extra && extra.refina) return listoMejora(d, extra);
    const r = JSON.parse(d.text);
    if (d.noCotizable) { mostrarNoCot(r, d, extra); refrescarMe(); return; }
    const hist = LS.get("hist", []), ya = hist.find((x) => x.id === d.id);
    if (ya) { mostrarRes(ya); refrescarMe(); return; }
    const fotos = extra && extra.fotos || [];
    const item = { id: d.id || String(Date.now()), caso: d.caso || d.id, mejora: d.mejora || null, t: Date.now(), r, estado: extra ? extra.estado : "sellado", det: extra ? extra.det : [], piden: extra ? extra.piden : 0, thumb: fotos[0] ? await miniatura(fotos[0]) : "", foto: fotos[0] ? await miniatura(fotos[0], 420) : "" };
    hist.unshift(item); LS.set("hist", hist.slice(0, 30));
    mostrarRes(item); refrescarMe(); // el cupo lo dice el servidor (no se resta aquí)
  }
  async function cotizar() {
    $("#cErr").textContent = "";
    const nota = $("#inNota").value.trim();
    if (!S.fotos.length && !nota) { $("#cErr").textContent = "Saca una foto o escribe la marca y el modelo."; return; }
    if (ME.usadas >= ME.limite) { sinCupo(); return; }
    const aj = LS.get("ajustes", {});
    const cuerpo = { images: S.fotos.slice(), params: { estado: S.estado, detalles: [...S.det], notas: nota, vistos: ($("#inVistos").value.match(/\d+(?:[.,]\d+)?/g) || []).map((x) => Number(x.replace(",", "."))), ciudad: aj.ciudad || "La Paz", tc: aj.tc || 12.5 } };
    const firma = JSON.stringify(cuerpo);
    // si es exactamente lo mismo que no se pudo confirmar antes (se cortó la señal), se reintenta con el MISMO número: nunca cobra dos veces
    const reqId = ultimo && ultimo.firma === firma ? ultimo.id : nuevoId();
    ultimo = { id: reqId, firma };
    const extra = { fotos: S.fotos.slice(), estado: S.estado, det: [...S.det], piden: Number($("#inPiden").value.replace(",", ".")) || 0 };
    pendiente.set({ id: reqId, t: Date.now(), estado: extra.estado, det: extra.det, piden: extra.piden });
    ocupar(true); ctl = new AbortController(); cancelado = false; verProgreso(); seguirAvance(reqId, extra);
    try {
      const d = await api("/cotizar", { method: "POST", signal: ctl.signal, body: JSON.stringify({ request_id: reqId, ...cuerpo }) });
      ultimo = null; ocultarProgreso(); await listo(d, extra);
    } catch (e) {
      ocultarProgreso();
      if (cancelado) return; // cancelar() ya se encargó
      if (e.status === 409 && e.codigo === "procesando") { $("#cErr").textContent = "Esa cotización todavía se está haciendo. Revisando…"; return seguir(reqId, extra); }
      if (e.status) { pendiente.quitar(); if (e.codigo !== "guardar" && e.codigo !== "reserva") ultimo = null; }
      if (e.status === 429) sinCupo(e.message, e.codigo);
      else if (e.status === 401) { verAuth(); toast("Tu sesión terminó. Entra de nuevo."); }
      else if (e.status === 503 && e.codigo === "ia_apagada") porWhatsApp(nota);
      else if (e.status === 403 && e.codigo === "aprobacion") sinCupo(e.message, e.codigo);
      else if (!e.status || e.name === "AbortError") await seguir(reqId, extra); // se cortó la conexión: la cotización pudo terminar igual
      else $("#cErr").textContent = e.message;
    } finally { ctl = null; ocupar(false); }
  }
  // Sin señal: se pregunta al servidor si esa misma cotización terminó.
  async function seguir(reqId, extra) {
    ocupar(true);
    $("#cErr").textContent = "Se cortó la conexión. Revisando si la cotización terminó…";
    try {
      const est = await recuperar(reqId);
      if (est && est.estado === "completada" && est.resultado && est.resultado.text) { $("#cErr").textContent = ""; await listo(est.resultado, extra); return; }
      if (est && ["fallida", "cancelada", "abandonada"].includes(est.estado)) { pendiente.quitar(); $("#cErr").textContent = (est.resultado && est.resultado.error) || `No se pudo cotizar. No se te descontó nada. Te quedan ${Math.max(0, ME.limite - ME.usadas)} de ${ME.limite}.`; return; }
      $("#cErr").textContent = `No pude confirmar la cotización. Te quedan ${Math.max(0, ME.limite - ME.usadas)} de ${ME.limite}. Toca «Cotizar» cuando tengas señal: si es la misma foto, no se cobra dos veces.`;
    } finally { ocupar(false); }
  }
  // Cancelar de verdad: el servidor la marca cancelada y devuelve el cupo (si ya estaba lista, se muestra).
  async function cancelar() {
    const pd = pendiente.get(); if (!ctl && !pd) return;
    cancelado = true; $("#btnCancel").disabled = true;
    let r = null;
    try { if (pd) r = await api("/cotizar/cancelar", { method: "POST", body: JSON.stringify({ id: pd.id }) }); } catch (e) {}
    if (ctl) ctl.abort();
    ocultarProgreso(); $("#btnCancel").disabled = false; ultimo = null;
    if (r && r.me) { ME = Object.assign(ME, r.me); pintarCupo(); }
    if (r && r.estado === "completada" && r.resultado && r.resultado.text) { toast("La cotización ya estaba lista: aquí está.", 4000); await listo(r.resultado, pd); return; }
    pendiente.quitar();
    toast(r ? `Cancelada. No se te descontó. Te quedan ${Math.max(0, ME.limite - ME.usadas)} de ${ME.limite} cotizaciones.` : "Dejé de esperar, pero no pude avisar al servidor (sin señal). Si la cotización termina, la verás al volver a abrir Cuantito.", 5000);
  }
  // Al abrir la app: si quedó una cotización sin terminar (se recargó la página o se cerró), se recupera.
  async function recuperarPendiente() {
    const pd = pendiente.get();
    if (!pd || !pd.id) return;
    if (Date.now() - pd.t > 30 * 6e4) { pendiente.quitar(); return; }
    ocupar(true); verProgreso(); $("#progT").textContent = "Recuperando tu última cotización…";
    try {
      const est = await recuperar(pd.id, 60);
      ocultarProgreso();
      if (est && est.estado === "completada" && est.resultado && est.resultado.text) { toast("Recuperé tu última cotización.", 4000); await listo(est.resultado, pd); }
      else if (est && est.estado !== "procesando") { pendiente.quitar(); if (est.estado !== "desconocida") toast("Tu última cotización no se completó. No se te descontó.", 5000); }
    } finally { ocupar(false); }
  }
  // El cupo siempre se actualiza con lo que dice el servidor.
  async function refrescarMe() { try { const r = await api("/me"); ME = r.me; ME.pend = r.pagoPendiente; pintarCupo(); } catch (e) {} }
  function miniatura(d, L = 96) { return new Promise((res) => { const im = new Image(); im.onload = () => { const c = document.createElement("canvas"); c.width = c.height = L; const k = Math.max(L / im.width, L / im.height); c.getContext("2d").drawImage(im, (L - im.width * k) / 2, (L - im.height * k) / 2, im.width * k, im.height * k); res(c.toDataURL("image/jpeg", L > 96 ? 0.78 : 0.7)); }; im.onerror = () => res(""); im.src = d; }); }

  /* ---------- la cuenta del valor (manual maestro, sección 7) ---------- */
  const num = (v) => { const n = Number(v); return isFinite(n) && n > 0 ? n : 0; };
  const medio = (x) => !x ? 0 : num(x.tipico) || (num(x.min) && num(x.max) ? (num(x.min) + num(x.max)) / 2 : num(x.min) || num(x.max));
  function valorar(it) {
    const r = it.r;
    const nuevo = medio(r.precio_nuevo_bs), repo = medio(r.puesto_en_bolivia_bs);
    const sim = medio(r.similares_bs);
    const local = medio(r.marketplace_bs);
    const base0 = nuevo && repo ? nuevo * 0.75 + repo * 0.25 : nuevo || repo || sim;
    // Si hay avisos locales del mismo modelo, pesan la mitad: es lo que de verdad se pide en Bolivia.
    const base = base0 && local ? base0 * 0.5 + local * 0.5 : base0 || local;
    const f = (ESTADOS.find((e) => e[0] === it.estado) || ESTADOS[0])[2];
    const desc = Math.min(0.6, it.det.reduce((a, k) => a + ((DETALLES.find((d) => d[0] === k) || [0, 0, 0])[2] / 100), 0));
    const valor = r10(base * f * (1 - desc));
    return { valor, rapida: r10(valor * 0.85), alto: r10(valor * 1.15), nuevo, repo, local, sim, simMin: num((r.similares_bs || {}).min) };
  }
  const NIVEL = { alta: ["Confianza alta", "pill-alta"], media: ["Confianza media", "pill-med"], baja: ["Confianza baja", "pill-baja"] };
  function veredicto(piden, v) {
    if (!piden || !v.valor) return null;
    const ref = v.simMin ? ` Parecidos de otras marcas se consiguen desde ${bs(v.simMin)}.` : "";
    if (piden < v.valor * 0.5) return ["ojo", "Mucho menos de lo que suele costar. Antes de pagar, revisa que funcione, que sea original y pide que te muestren de dónde viene (factura o caja)."];
    if (piden <= v.rapida) return ["ganga", `Está por debajo de lo que vale (${bs(v.valor)}). Buen precio.`];
    if (piden <= v.alto) return ["justo", `Está dentro de un precio justo (vale unos ${bs(v.valor)}).` + ref];
    return ["caro", `Te están cobrando unos ${bs(piden - v.valor)} de más. Regatea hacia ${bs(v.valor)}.` + ref];
  }
  // Marketplace por ciudad: La Paz y El Alto tienen su página; para las demás se usa la búsqueda general (Facebook ubica por el celular).
  const MK_CIUDAD = { "La Paz": "lapaz", "El Alto": "lapaz" };
  const mkUrl = (q) => { const c = MK_CIUDAD[(LS.get("ajustes", {}).ciudad) || "La Paz"]; return `https://www.facebook.com/marketplace/${c ? c + "/" : ""}search?query=${encodeURIComponent(q)}`; };
  function mostrarRes(it) {
    const r = it.r, v = valorar(it), est = (ESTADOS.find((e) => e[0] === it.estado) || ESTADOS[0])[1];
    const nv = NIVEL[r.nivel] || NIVEL.baja, ver = r.nivel === "baja" && it.piden ? ["info", "Con esta información no alcanza para decirte si comprar o no. El valor es solo orientativo: compara con avisos de Marketplace antes de decidir."] : veredicto(it.piden, v);
    const og = r.origen || {};
    const fila = (a, b) => h("div", {}, h("span", { text: a }), h("b", { text: b }));
    const rng = (x) => x && (num(x.min) || num(x.max)) ? (num(x.min) && num(x.max) && Math.round(x.min) !== Math.round(x.max) ? `${bs(x.min)} – ${fmt(x.max)}` : bs(num(x.min) || num(x.max))) : null;
    const fuentes = Array.isArray(r.fuentes) ? r.fuentes : [];
    const cuando = r.consultado ? new Date(r.consultado).toLocaleString("es-BO", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "";
    const resumen = `${r.producto}${r.modelo ? " " + r.modelo : ""} (${est}): valor estimado ${bs(v.valor)}, venta rápida ${bs(v.rapida)}, rango alto ${bs(v.alto)}. Cotizado con Cuantito.`;
    const ETQ = { ganga: "BARATO", justo: "EN SU PRECIO", caro: "CARO", ojo: "DEMASIADO BARATO", info: "FALTA INFORMACIÓN" };
    const benef = (Array.isArray(r.beneficios) ? r.beneficios : []).map((x) => String(x).slice(0, 30)).filter(Boolean).slice(0, 6);
    const masInfo = h("details", { class: "mas" }, h("summary", {}, "Más información"),
      h("div", { class: "cmp" },
        og.min || og.usd_min ? fila(`Internacional${og.pais ? " · " + og.pais : ""}${og.tienda ? " (" + og.tienda + ")" : ""}`, og.usd_min ? `US$ ${fmt(og.usd_min)}${og.usd_max && og.usd_max !== og.usd_min ? "–" + fmt(og.usd_max) : ""}` : `${og.moneda || ""} ${fmt(og.min)}${og.max && og.max !== og.min ? "–" + fmt(og.max) : ""}`) : null,
        rng(r.puesto_en_bolivia_bs) ? fila("Traerlo a Bolivia (compra + flete + impuestos)", rng(r.puesto_en_bolivia_bs)) : null,
        rng(r.precio_nuevo_bs) ? fila("Nuevo en Bolivia", rng(r.precio_nuevo_bs)) : null,
        rng(r.marketplace_bs) ? fila("Mismo modelo en avisos locales", rng(r.marketplace_bs)) : fila("Mismo modelo en avisos locales", "No se encontró"),
        rng(r.similares_bs) ? fila("Parecidos en Bolivia (otras marcas)", rng(r.similares_bs)) : null),
      og.razon ? h("p", { class: "mut small", text: "Por qué ese mercado: " + og.razon }) : null,
      r.alerta ? h("p", { class: "note", text: r.alerta }) : null);
    $("#res").replaceChildren(h("article", { class: "card rc" },
      h("div", { class: "rhead" }, h("div", {}, h("h2", { text: r.producto || "Producto" }), h("p", { class: "sub", text: [r.marca, r.modelo, est].filter(Boolean).join(" · ") }), it.mejorada ? h("span", { class: "pill pill-mej", text: "✓ Mejorada con la etiqueta" }) : null), h("span", { class: "pill " + nv[1], text: nv[0] })),
      h("div", { class: "rhero" + (it.foto || it.thumb ? "" : " sinfoto") },
        h("div", { class: "rinfo" },
          ver ? h("div", { class: "piden " + ver[0] }, h("small", { text: "TE ESTÁN PIDIENDO" }), h("div", { class: "piden-r" }, h("b", { text: bs(it.piden) }), h("span", { class: "etq", text: ETQ[ver[0]] }))) : null,
          v.valor ? h("div", { class: "big" }, h("small", { text: "Valor estimado en Bolivia" }), h("b", { class: "cuenta", "data-n": String(v.valor), text: bs(v.valor) })) : h("p", { class: "note", text: "No hay datos suficientes para dar un valor." })),
        it.foto || it.thumb ? h("figure", { class: "rfoto" }, h("img", { src: it.foto || it.thumb, alt: "Tu foto de " + (r.producto || "el producto") }), h("span", { class: "scan1", "aria-hidden": "true" })) : null),
      ver ? h("p", { class: "verd " + ver[0], text: ver[1] }) : null,
      v.valor ? h("div", { class: "g3" }, h("div", {}, h("small", { text: "Venta rápida" }), h("b", { text: bs(v.rapida) })), h("div", {}, h("small", { text: "Rango alto" }), h("b", { text: bs(v.alto) })), h("div", {}, h("small", { text: "Reponerlo" }), h("b", { text: v.repo ? bs(v.repo) : "—" }))) : null,
      benef.length ? h("div", { class: "benef" }, h("small", { text: r.marca ? `LO BUENO DE ${String(r.marca).toUpperCase()}` : "LO BUENO DE ESTE PRODUCTO" }), h("div", { class: "tags" }, benef.map((b) => h("span", { class: "tag", text: "✓ " + b })))) : null,
      r.comparacion ? h("p", { class: "verd justo", text: r.comparacion }) : null,
      mejoraBox(it),
      masInfo,
      h("div", {}, h("h3", { class: "h2s", style: "margin-top:0", text: "Fuentes" }),
        fuentes.length ? h("ul", { class: "fuentes" }, fuentes.map((f) => h("li", {}, h("a", { href: f.url, target: "_blank", rel: "noopener noreferrer nofollow", text: f.tienda || new URL(f.url).hostname }), h("span", { text: (f.precio ? `${f.moneda || ""} ${fmt(f.precio)}` : "") + (f.tipo === "local" ? " · local" : f.tipo === "parecido" ? " · parecido" : "") + (f.exacto || f.tipo === "parecido" ? "" : " · equivalente") })))) : h("p", { class: "mut small", text: "No se encontraron páginas con el precio de este modelo exacto: los valores son una estimación." }),
        h("p", { class: "mut small", text: `Precios consultados: ${cuando} · Es una estimación con fuentes, no una garantía de venta.` }),
        /^[0-9a-f]{16}$/.test(it.id) ? h("button", { class: "lnk small", type: "button", onclick: () => reportar(it) }, "¿Identificó mal el producto? Avísanos") : null),
      h("div", { class: "acts" },
        h("a", { class: "btn btn-primary", href: mkUrl(r.busqueda || [r.marca, r.producto].filter(Boolean).join(" ")), target: "_blank", rel: "noopener noreferrer" }, "Buscar en Marketplace"),
        h("button", { class: "btn btn-ghost", type: "button", onclick: () => navigator.clipboard.writeText(resumen).then(() => toast("Resumen copiado"), () => toast(resumen, 6000)) }, "Copiar resumen"),
        (["emp", "neg"].includes(ME && ME.plan) || (ME && ME.admin)) ? h("button", { class: "btn btn-ghost", type: "button", onclick: () => pasarAInventario(it) }, "Guardar en mi inventario") : null,
        h("button", { class: "btn btn-ghost", type: "button", onclick: nueva }, "Cotizar otro producto"),
        h("button", { class: "btn btn-ghost", type: "button", onclick: verHistorial }, "Ver mi historial"))));
    $("#formCot").hidden = true; $("#res").hidden = false; $("#histBox").hidden = true;
    contar($("#res .cuenta"));
    $("#res").scrollIntoView({ block: "start" });
  }
  function reportar(it) {
    const motivo = h("input", { maxlength: "200", placeholder: "Ej.: no es ese modelo, es la versión 2" }), e = h("p", { class: "err" });
    hoja(h("h2", { id: "ovT", text: "Avísanos del error" }), h("p", { class: "mut", text: "Lo revisamos y, si estaba mal, corregimos ese producto para todos." }),
      h("label", { class: "lbl", style: "margin:0" }, "¿Qué estuvo mal? (opcional)", motivo), e,
      h("button", { class: "btn btn-primary", type: "button", onclick: async () => { try { await api("/reporte", { method: "POST", body: JSON.stringify({ id: it.id, motivo: motivo.value }) }); cerrarHoja(); toast("Gracias, lo revisamos."); } catch (er) { e.textContent = er.message; } } }, "Enviar aviso"));
  }
  // Sin precio con la primera foto: se muestra lo que se identificó y se pide justo lo que falta, sin empezar de cero.
  let faltaIt = null;
  function mostrarNoCot(r, d, extra) {
    d = d || {}; extra = extra || {};
    faltaIt = { id: d.id, caso: d.caso || d.id, r, mejora: d.mejora || null, cobrada: !!d.cobrada, estado: extra.estado || "sellado", det: extra.det || [], piden: extra.piden || 0, fotos: extra.fotos || [] };
    const quien = [r.producto && r.producto !== "Producto" ? r.producto : "", r.marca].filter(Boolean).join(" · ");
    $("#formCot").hidden = true; $("#res").hidden = false; $("#histBox").hidden = true;
    $("#res").replaceChildren(h("article", { class: "card rc" }, h("h2", { text: "Falta un dato para darte el precio" }),
      h("p", { text: (quien ? `Identifiqué: ${quien}. ` : "") + "Todavía no tengo precios confiables de este producto, así que no te doy un número inventado." }),
      h("p", { class: "mut small", text: faltaIt.cobrada ? "Se contó como una de tus 3 cotizaciones gratis de la semana. Completarla con la etiqueta no cuenta otra." : "No se te descontó esta cotización." }),
      mejoraBox(faltaIt, true),
      h("button", { class: "btn btn-ghost", type: "button", onclick: () => { faltaIt = null; $("#res").hidden = true; $("#formCot").hidden = false; } }, "Empezar de nuevo")));
    $("#res").scrollIntoView({ block: "start" });
  }
  // «¿Quieres mayor precisión?»: foto de la etiqueta o marca y modelo escritos. Es la MISMA cotización.
  function mejoraBox(it, forzar) {
    const m = it && it.mejora;
    if (!m || !(m.quedan > 0) || (m.hasta && Date.now() > m.hasta) || !/^[0-9a-f]{16}$/.test(it.id || "")) return null;
    const pide = forzar || m.pide;
    const inF = h("input", { type: "file", accept: "image/*", capture: "environment", hidden: true, "aria-label": "Foto de la etiqueta" });
    inF.addEventListener("change", (e) => { const f = e.target.files && e.target.files[0]; e.target.value = ""; if (f) refinar(it, f, ""); });
    const mod = h("input", { maxlength: "120", placeholder: "Ej: Philips 929002", "aria-label": "Marca y modelo" });
    const porTexto = () => { const t = mod.value.trim(); if (t.length < 3) { toast("Escribe la marca y el modelo."); mod.focus(); return; } refinar(it, null, t); };
    mod.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); porTexto(); } });
    return h("div", { class: "mejora" + (pide ? " pide" : ""), id: "mejoraBox" },
      h("h3", {}, pide ? "Saca la foto de la etiqueta" : "¿Quieres mayor precisión?"),
      h("p", { text: forzar ? "Con la foto de la etiqueta, o la marca y el modelo escritos, vuelvo a buscar el precio." : pide ? "No pude confirmar la marca y el modelo. Con la etiqueta te doy un precio más seguro." : "Añade una foto de la etiqueta para identificar el modelo exacto y mejorar el precio estimado." }),
      h("label", { class: "mej-cam" }, h("span", { "aria-hidden": "true", text: "📷" }), h("span", { text: "Añadir foto de etiqueta" }), inF),
      h("div", { class: "mej-mod" }, mod, h("button", { class: "btn btn-ghost btn-sm", type: "button", onclick: porTexto }, "Usar modelo")),
      h("p", { class: "mej-ok", text: m.gratis ? "✓ Incluido: no usa otra cotización." : "Si encuentro el precio, cuenta como 1 cotización." }));
  }
  // Mejorar: mismo número de caso; el servidor decide si descuenta (nunca dos veces por el mismo producto).
  async function refinar(it, file, nota) {
    if (ocupado) return;
    let fotos = [];
    if (file) { try { fotos = [await achicar(file)]; } catch (e) { toast(e.message); return; } }
    const aj = LS.get("ajustes", {}), reqId = nuevoId();
    const extra = { refina: it.id, gratis: !!(it.mejora && it.mejora.gratis), estado: it.estado || "sellado", det: it.det || [], piden: it.piden || 0, fotos: it.fotos || [] };
    pendiente.set({ id: reqId, t: Date.now(), refina: it.id, gratis: extra.gratis, estado: extra.estado, det: extra.det, piden: extra.piden });
    const volver = () => { if (faltaIt && faltaIt.id === it.id) mostrarNoCot(faltaIt.r, { id: faltaIt.id, caso: faltaIt.caso, mejora: faltaIt.mejora, cobrada: faltaIt.cobrada }, faltaIt); else mostrarRes(it); };
    ocupar(true); ctl = new AbortController(); cancelado = false; verProgreso(); $("#progT").textContent = file ? "Leyendo la etiqueta…" : "Buscando ese modelo…"; seguirAvance(reqId, extra);
    try {
      const d = await api("/cotizar", { method: "POST", signal: ctl.signal, body: JSON.stringify({ request_id: reqId, refina: it.id, images: fotos,
        params: { estado: extra.estado, detalles: extra.det, notas: nota || "", vistos: [], ciudad: aj.ciudad || "La Paz", tc: aj.tc || 12.5 } }) });
      ocultarProgreso(); await listo(d, extra);
    } catch (e) {
      ocultarProgreso(); pendiente.quitar();
      if (cancelado) return;
      if (e.status === 401) { verAuth(); toast("Tu sesión terminó. Entra de nuevo."); return; }
      volver();
      if (e.codigo === "otro_producto") {
        hoja(h("h2", { id: "ovT", text: "Es otro producto" }), h("p", { text: e.message }),
          fotos.length ? h("button", { class: "btn btn-primary", type: "button", onclick: () => { cerrarHoja(); faltaIt = null; nueva(); S.fotos = fotos.slice(); pintarFotos(); cotizar(); } }, "Cotizarlo como producto nuevo (usa 1 cotización)") : null,
          h("button", { class: "btn btn-ghost", type: "button", onclick: cerrarHoja }, "Volver a mi cotización"));
        return;
      }
      toast(e.message || "No pude mejorarla esta vez. Tu resultado anterior sigue igual.", 5200);
    } finally { ctl = null; ocupar(false); }
  }
  async function listoMejora(d, extra) {
    const hist = LS.get("hist", []), i = hist.findIndex((x) => x.id === extra.refina);
    const viejo = i >= 0 ? hist[i] : faltaIt && faltaIt.id === extra.refina ? faltaIt : null;
    if (d.sinCambio) {
      if (i >= 0) { hist[i] = Object.assign({}, hist[i], { id: d.id, mejora: d.mejora || null }); LS.set("hist", hist); mostrarRes(hist[i]); }
      toast(d.aviso || "No encontré nada mejor: te dejo el resultado anterior.", 5200); refrescarMe(); return;
    }
    const r = JSON.parse(d.text);
    if (d.noCotizable) { mostrarNoCot(r, d, viejo || extra); toast("Con ese dato todavía no encontré precios. Prueba con una foto más nítida de la etiqueta.", 5200); refrescarMe(); return; }
    const base = viejo || extra, antes = viejo && viejo.r && viejo.r.nivel !== "no_cotizable" && i >= 0 ? valorar(viejo).valor : 0;
    const item = { id: d.id, caso: d.caso || d.id, mejora: d.mejora || null, mejorada: true, t: Date.now(), r, estado: base.estado || "sellado", det: base.det || [], piden: base.piden || 0, thumb: base.thumb || "", foto: base.foto || "" };
    const f0 = base.fotos && base.fotos[0];
    if (!item.thumb && f0) { item.thumb = await miniatura(f0); item.foto = await miniatura(f0, 420); }
    if (i >= 0) hist.splice(i, 1);
    hist.unshift(item); LS.set("hist", hist.slice(0, 30)); faltaIt = null;
    mostrarRes(item); refrescarMe();
    const ahora = valorar(item).valor;
    toast((antes && ahora && antes !== ahora ? `Cotización actualizada: antes ${bs(antes)}, ahora ${bs(ahora)}.` : "Cotización actualizada con la etiqueta.") + (extra.gratis ? " No usó otra cotización." : ""), 5200);
  }
  // Otro producto: se limpia todo lo de este (fotos, estado, detalles, notas, precio pedido y precios vistos). Los ajustes se quedan.
  function nueva() { S.fotos = []; S.det.clear(); S.estado = "sellado"; for (const id of ["inNota", "inPiden", "inVistos"]) { const e = $("#" + id); if (e) e.value = ""; } $("#cErr").textContent = ""; $("#res").hidden = true; $("#formCot").hidden = false; verCot(); window.scrollTo(0, 0); }
  // Al salir de la cuenta no debe quedar nada de la persona anterior en pantalla.
  function limpiarPantalla() {
    S.fotos = []; S.det.clear(); S.estado = "sellado";
    for (const id of ["inNota", "inPiden", "inVistos"]) { const e = $("#" + id); if (e) e.value = ""; }
    $("#res").replaceChildren(); $("#res").hidden = true; $("#hist").replaceChildren(); $("#histBox").hidden = true; $("#formCot").hidden = false;
  }
  // El número grande sube desde 0 (efecto de impacto al mostrar el valor).
  function contar(el) {
    if (!el || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const fin = Number(el.dataset.n) || 0, t0 = performance.now(), dur = 900;
    const paso = (t) => { const k = Math.min(1, (t - t0) / dur), e = 1 - Math.pow(1 - k, 3); el.textContent = bs(Math.round(fin * e)); if (k < 1) requestAnimationFrame(paso); else { el.textContent = bs(fin); el.classList.add("golpe"); } };
    requestAnimationFrame(paso);
  }
  const ETQH = { ganga: "Barato", justo: "En su precio", caro: "Caro", ojo: "Demasiado barato", info: "Falta información" };
  // Historial de lo buscado: se puede ver y volver a abrir. Descargar o pasar a inventario es de los planes de negocio.
  function pintarHist() {
    const hist = LS.get("hist", []);
    $("#histBox").hidden = !hist.length || !$("#res").hidden;
    const negocio = ["emp", "neg"].includes(ME && ME.plan) || (ME && ME.admin);
    $("#histN").textContent = hist.length ? `${hist.length} producto${hist.length === 1 ? "" : "s"}` : "";
    $("#hist").replaceChildren(...hist.map((it, i) => { const v = valorar(it), ver = it.r && it.r.nivel === "baja" && it.piden ? ["info"] : veredicto(it.piden, v);
      return h("li", { style: `--i:${Math.min(i, 12)}` }, h("button", { type: "button", onclick: () => mostrarRes(it) },
        it.thumb ? h("img", { src: it.thumb, alt: "" }) : h("span", { class: "sinimg", "aria-hidden": "true" }, "?"),
        h("span", { class: "grow" }, h("b", { text: it.r.producto || "Producto" }), h("span", { class: "mut small", text: new Date(it.t).toLocaleDateString("es-BO", { day: "numeric", month: "short" }) + (it.piden ? ` · te pedían ${bs(it.piden)}` : "") })),
        h("span", { class: "hv" }, h("b", { text: v.valor ? bs(v.valor) : "—" }), ver ? h("span", { class: "hchip " + ver[0], text: ETQH[ver[0]] }) : null))); }));
    $("#histMas").replaceChildren(negocio
      ? h("a", { class: "btn btn-ghost", href: "/negocio#inventario" }, "Abrir mi inventario y catálogo")
      : h("div", { class: "lock" }, h("span", { class: "lock-ic", "aria-hidden": "true", text: "🔒" }),
          h("div", {}, h("b", { text: "Inventario, catálogo y reporte en Excel" }), h("span", { class: "mut small", text: "Disponible en los planes Emprendedor y Negocio." })),
          h("button", { class: "btn btn-primary btn-sm", type: "button", onclick: planes }, "Mejorar plan")));
  }
  // Pasa esta cotización al inventario de /negocio (la guarda allá como producto, con su foto y su estado)
  function pasarAInventario(it) {
    try { localStorage.setItem("cq.pasar", JSON.stringify({ t: Date.now(), cuenta: ME && ME.cuenta, r: it.r, foto: it.foto || it.thumb || "", estado: it.estado })); }
    catch (e) { toast("No hay espacio en este celular para pasar la foto. Borra fotos viejas e intenta de nuevo."); return; }
    location.href = "/negocio#inventario";
  }
  function verHistorial() { $("#res").hidden = true; $("#formCot").hidden = false; pintarHist(); $("#histBox").hidden = false; $("#histBox").scrollIntoView({ block: "start", behavior: "smooth" }); }

  /* ---------- mientras la IA no está activada: cotización por WhatsApp ---------- */
  function porWhatsApp(nota) {
    const est = (ESTADOS.find((e) => e[0] === S.estado) || ESTADOS[0])[1];
    const txt = `Hola Cuantito, quiero cotizar: ${nota || "(te mando la foto)"} · Estado: ${est}` + ($("#inPiden").value ? ` · Me piden Bs ${$("#inPiden").value}` : "");
    hoja(h("h2", { id: "ovT", text: "Te cotizamos por WhatsApp" }),
      h("p", { text: "Estamos en lanzamiento: por ahora la cotización la hace nuestro equipo. Manda la foto por WhatsApp y te respondemos con el valor y sus fuentes." }),
      h("p", { class: "mut small", text: "No se te descontó ninguna cotización." }),
      h("a", { class: "btn btn-primary", href: `https://wa.me/${(CONF.wa ? "591" + String(CONF.wa).replace(/\D/g, "") : "59164047012")}?text=${encodeURIComponent(txt)}`, target: "_blank", rel: "noopener" }, "Abrir WhatsApp y mandar la foto"));
  }

  /* ---------- planes, pago y cuenta ---------- */
  function sinCupo(msg, codigo) {
    if (codigo === "aprobacion") { hoja(h("h2", { id: "ovT", text: "Tu cuenta está en revisión" }), h("p", { text: msg })); return; }
    if (codigo && codigo !== "sin_cupo") { hoja(h("h2", { id: "ovT", text: "Espera un momento" }), h("p", { text: msg || "Intenta de nuevo en unos minutos." })); return; }
    hoja(h("h2", { id: "ovT", text: "Se acabaron tus cotizaciones" }), h("p", { text: msg || (ME.periodo === "semana" ? "Tus 3 cotizaciones gratis se renuevan el lunes." : "Llegaste al límite de tu plan.") }), h("button", { class: "btn btn-primary", type: "button", onclick: planes }, "Ver planes"));
  }
  function planes() {
    const P = CONF.planes || {};
    hoja(h("h2", { id: "ovT", text: "Elige tu plan" }), h("p", { class: "mut", text: "Pagas con el QR desde tu banco. Se activa cuando confirmamos el pago." }),
      ...Object.entries(P).filter(([, p]) => p.precio > 0).map(([k, p]) => h("button", { class: "tipo", type: "button", onclick: () => pagar(k) }, h("b", { text: `${p.n} · ${p.precio} Bs/mes` }), h("span", { text: `${p.lim} cotizaciones cada 30 días` + (ME.plan === k ? " · tu plan" : "") }))));
  }
  function pagar(k) {
    const p = (CONF.planes || {})[k]; if (!p) return;
    if (ME.pend) { hoja(h("h2", { id: "ovT", text: "Pago en revisión" }), h("p", { text: "Ya recibimos tu comprobante. Te avisamos cuando se active." })); return; }
    const foto = h("input", { type: "file", accept: "image/jpeg,image/png,image/webp" }), e = h("p", { class: "err" }), go = h("button", { class: "btn btn-primary", type: "submit" }, "Enviar comprobante");
    hoja(h("h2", { id: "ovT", text: `Pagar ${p.n}` }), h("p", { class: "big" }, h("b", { text: `${p.precio} Bs` })),
      CONF.qr ? h("img", { class: "qr", src: "/api/qr", alt: "QR para pagar" }) : h("p", { text: `Pide el QR por WhatsApp al ${CONF.wa || "64047012"}.` }),
      h("p", { class: "small", text: "1. Escanea el QR con la app de tu banco. 2. Saca captura del comprobante. 3. Súbela aquí." }),
      h("form", { class: "form", style: "padding:0", onsubmit: async (ev) => {
        ev.preventDefault(); e.textContent = "";
        if (!foto.files[0]) { e.textContent = "Sube la captura del comprobante."; return; }
        go.disabled = true; go.textContent = "Enviando…";
        const fd = new FormData(); fd.append("plan", k); fd.append("foto", foto.files[0]);
        try { await api("/pago", { method: "POST", body: fd }); ME.pend = { plan: k }; cerrarHoja(); toast("Comprobante enviado. Te avisamos al activar tu plan.", 5000); }
        catch (er) { e.textContent = er.message; go.disabled = false; go.textContent = "Enviar comprobante"; }
      } }, h("label", {}, "Captura del comprobante", foto), e, go));
  }
  function ajustes() {
    const aj = LS.get("ajustes", {});
    const ciudad = h("select", {}, ["La Paz", "El Alto", "Cochabamba", "Santa Cruz", "Oruro", "Sucre", "Potosí", "Tarija"].map((c) => h("option", { value: c, text: c, selected: (aj.ciudad || "La Paz") === c })));
    const tc = h("input", { inputmode: "decimal", value: String(aj.tc || 12.5), maxlength: "6" });
    hoja(h("h2", { id: "ovT", text: "Ajustes" }), h("label", { class: "lbl", style: "margin:0" }, "Tu ciudad", ciudad),
      h("label", { class: "lbl" }, "Dólar a cuánto lo calculas (Bs)", tc), h("p", { class: "mut small", text: "Es tu supuesto, no la tasa oficial. Se usa para pasar precios de afuera a bolivianos." }),
      h("button", { class: "btn btn-primary", type: "button", onclick: () => { const v = Number(tc.value.replace(",", ".")); LS.set("ajustes", { ciudad: ciudad.value, tc: v >= 5 && v <= 30 ? v : 12.5 }); cerrarHoja(); toast("Ajustes guardados"); } }, "Guardar"));
  }
  $("#btnCuenta").addEventListener("click", () => {
    const fecha = (t) => new Date(t).toLocaleDateString("es-BO", { weekday: "long", day: "numeric", month: "long", year: new Date(t).getFullYear() !== new Date().getFullYear() ? "numeric" : undefined });
    hoja(h("h2", { id: "ovT", text: ME.negocio }), h("p", { class: "mut", text: `WhatsApp ${ME.wa}${ME.email ? " · " + ME.email : ""}` }),
      h("p", {}, h("b", { text: `Plan ${ME.planNombre}` }), ` · ${ME.usadas} de ${ME.limite} cotizaciones ${ME.periodo === "semana" ? "esta semana" : "en este periodo"}. ` +
        (ME.plan === "gratis" ? `Se renuevan el ${fecha(ME.renueva)}.` : `Tu plan vence el ${fecha(ME.vence)}.` + (ME.renueva && ME.vence && ME.renueva < ME.vence - 864e5 ? ` Tus cotizaciones se renuevan el ${fecha(ME.renueva)}.` : ""))),
      ME.vencido ? h("p", { class: "note", text: "Tu plan pagado venció: volviste al plan Gratis. Tu historial sigue aquí." }) : null,
      ME.pend ? h("p", { class: "note", text: "Tienes un pago en revisión." }) : null,
      h("button", { class: "btn btn-primary", type: "button", onclick: planes }, ME.plan === "gratis" ? "Elegir plan y pagar" : "Renovar o cambiar plan"),
      ["emp", "neg"].includes(ME.plan) || ME.admin ? h("a", { class: "btn btn-ghost", href: "/negocio#inventario" }, "Inventario, catálogo y live") : null,
      h("button", { class: "btn btn-ghost", type: "button", onclick: ajustes }, "Ajustes (ciudad y dólar)"),
      ME.admin ? h("a", { class: "btn btn-ghost", href: "/admin" }, "Panel del dueño") : null,
      h("button", { class: "btn btn-ghost", type: "button", onclick: cambiarClave }, "Cambiar mi contraseña"),
      h("button", { class: "btn btn-ghost", type: "button", onclick: () => salir(false) }, "Salir de mi cuenta"),
      h("button", { class: "lnk small", type: "button", onclick: () => salir(true) }, "Salir en todos mis aparatos"));
  });
  // Al salir se limpia la pantalla aunque no haya señal; si el servidor no respondió, se avisa con honestidad.
  async function salir(todas) {
    let ok = true; await api("/logout", { method: "POST", body: JSON.stringify({ todas }) }).catch(() => { ok = false; });
    ME = null; borrarNegocioLocal(); limpiarPantalla(); cerrarHoja(); verAuth();
    if (!ok) toast("Saliste en este aparato. No pude avisar al servidor: vuelve a tocar «Salir» cuando tengas señal.", 6000);
  }
  // Cambiar la contraseña: se cierran las sesiones en los demás aparatos (y el lector del live).
  function cambiarClave() {
    const act = h("input", { type: "password", autocomplete: "current-password", maxlength: "128" }), nue = h("input", { type: "password", autocomplete: "new-password", maxlength: "128", minlength: ME.admin ? "12" : "8" });
    const tot = h("input", { inputmode: "numeric", autocomplete: "one-time-code", maxlength: "12" }), totL = h("label", { class: "lbl", hidden: true }, "Código de tu app de autenticación", tot), e = h("p", { class: "err" });
    hoja(h("h2", { id: "ovT", text: "Cambiar mi contraseña" }), h("label", { class: "lbl", style: "margin:0" }, "Contraseña actual", act), h("label", { class: "lbl" }, `Contraseña nueva (mínimo ${ME.admin ? 12 : 8})`, nue), totL, e,
      h("p", { class: "mut small", text: "Al cambiarla se cierra tu sesión en los demás aparatos." }),
      h("button", { class: "btn btn-primary", type: "button", onclick: async () => { e.textContent = ""; try { await api("/cuenta/clave", { method: "POST", body: JSON.stringify({ actual: act.value, nueva: nue.value, totp: tot.value || undefined }) }); cerrarHoja(); toast("Listo: contraseña cambiada. Se cerró tu sesión en los demás aparatos.", 5000); } catch (er) { e.textContent = er.message; if (er.codigo === "totp") totL.hidden = false; } } }, "Guardar contraseña nueva"));
  }

  // Efecto gota al tocar botones y opciones
  document.addEventListener("pointerdown", (ev) => {
    const t = ev.target.closest(".btn,.tipo,.chips button,.hist li button,.tabs button"); if (!t) return;
    const r = t.getBoundingClientRect(), s = Math.max(r.width, r.height) * 2, d = document.createElement("span");
    d.className = "rip"; d.style.cssText = `width:${s}px;height:${s}px;left:${ev.clientX - r.left - s / 2}px;top:${ev.clientY - r.top - s / 2}px`;
    t.appendChild(d); setTimeout(() => d.remove(), 650);
  });
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
  arrancar();
})();
