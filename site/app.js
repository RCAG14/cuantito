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
    { k: "personal", t: "Uso personal", d: "Saber si te están cobrando de más antes de comprar.", p: "Gratis para empezar · Personal 40 Bs" },
    { k: "emprendimiento", t: "Emprendimiento", d: "Vendes en lives, Marketplace o cajas y quieres poner buen precio.", p: "Gratis para empezar · Emprendedor 140 Bs" },
    { k: "negocio", t: "Negocio", d: "Tienda con vendedores, lotes y reportes.", p: "Gratis para empezar · Negocio 290 Bs" },
  ];
  let ME = null, CONF = {};
  const S = { fotos: [], estado: "sellado", det: new Set() };

  /* ---------- arranque ---------- */
  async function arrancar() {
    await api("/config").then((c) => { CONF = c; }).catch(() => {});
    try { const r = await api("/me"); ME = r.me; ME.pend = r.pagoPendiente; } catch (e) { ME = null; }
    $("#cargando").hidden = true;
    if (/[?&]dueno\b/.test(location.search)) $("#rCodL").hidden = false;
    if (!ME) { verAuth(); return; }
    verCot();
  }

  /* ---------- entrar / crear cuenta ---------- */
  function tab(cual) {
    $("#tEntrar").setAttribute("aria-selected", String(cual === "e")); $("#tCrear").setAttribute("aria-selected", String(cual === "c"));
    $("#fEntrar").hidden = cual !== "e"; $("#fCrear1").hidden = cual !== "c"; $("#fCrear2").hidden = true;
  }
  let tipoSel = null, tsId = null;
  // Verificación anti-robots (Cloudflare Turnstile): solo aparece si el dueño la activó.
  function ponerTurnstile() {
    if (!CONF.turnstile || tsId != null || !$("#rTs")) return;
    const pintar = () => { try { tsId = window.turnstile.render("#rTs", { sitekey: CONF.turnstile, language: "es" }); } catch (e) {} };
    if (window.turnstile) { pintar(); return; }
    const sc = document.createElement("script"); sc.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit"; sc.async = true; sc.onload = pintar; document.head.append(sc);
  }
  function verAuth() {
    $("#vAuth").hidden = false; $("#vCot").hidden = true; $("#cupo").hidden = true; $("#btnCuenta").hidden = true;
    $("#tipos").replaceChildren(...TIPOS.map((x) => h("button", { class: "tipo", type: "button", onclick: () => { tipoSel = x; $("#fCrear1").hidden = true; $("#fCrear2").hidden = false; $("#paso2").textContent = "Paso 2 de 2 · " + x.t; ponerTurnstile(); $("#rNomL").textContent = x.k === "personal" ? "Tu nombre" : "Nombre de tu negocio"; $("#rNom").focus(); } }, h("b", { text: x.t }), h("span", { text: x.d }), h("em", { text: x.p }))));
    $("#rRef").value = LS.get("ref", "") || (localStorage.getItem("cq.ref") || "").replace(/"/g, "");
    tab(location.hash === "#crear" ? "c" : "e");
  }
  $("#tEntrar").addEventListener("click", () => tab("e"));
  $("#tCrear").addEventListener("click", () => tab("c"));
  $("#rVolver").addEventListener("click", () => { $("#fCrear2").hidden = true; $("#fCrear1").hidden = false; });
  $("#fEntrar").addEventListener("submit", async (ev) => {
    ev.preventDefault(); const b = ev.submitter || ev.target.querySelector("button"); $("#lErr").textContent = ""; b.disabled = true;
    try { await api("/login", { method: "POST", body: JSON.stringify({ wa: $("#lWa").value, pass: $("#lPass").value }) }); location.hash = ""; await arrancar(); }
    catch (e) { $("#lErr").textContent = e.message; } finally { b.disabled = false; }
  });
  $("#fCrear2").addEventListener("submit", async (ev) => {
    ev.preventDefault(); const b = ev.target.querySelector("button[type=submit]"); $("#rErr").textContent = ""; b.disabled = true;
    const ts = window.turnstile && tsId != null ? window.turnstile.getResponse(tsId) : undefined;
    if (CONF.turnstile && !ts) { $("#rErr").textContent = "Marca la casilla «No soy un robot»."; b.disabled = false; return; }
    try { await api("/signup", { method: "POST", body: JSON.stringify({ tipo: tipoSel.k, negocio: $("#rNom").value, email: $("#rMail").value, wa: $("#rWa").value, pass: $("#rPass").value, ref: $("#rRef").value, codigo: ($("#rCod") || {}).value || undefined, turnstile: ts }) }); location.hash = ""; await arrancar(); toast("¡Listo! Tienes 3 cotizaciones gratis esta semana."); }
    catch (e) { $("#rErr").textContent = e.message; if (window.turnstile && tsId != null) window.turnstile.reset(tsId); } finally { b.disabled = false; }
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

  // El avance se muestra por tiempo (no son pasos confirmados por el servidor), por eso los textos son generales.
  const PASOS = ["Revisando la foto…", "Buscando precios…", "Comparando…", "Casi listo…"];
  let ctl = null, timer = null, cancelado = false;
  $("#btnCancel").addEventListener("click", () => { if (ctl) { cancelado = true; ctl.abort(); } });
  $("#btnCot").addEventListener("click", cotizar);
  const nuevoId = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 12));
  const espera = (ms) => new Promise((r) => setTimeout(r, ms));
  // Si se cortó la conexión, se pregunta al servidor cómo quedó esa misma cotización (sin cobrarla de nuevo).
  async function recuperar(id, veces = 8) {
    for (let i = 0; i < veces; i++) {
      await espera(i ? 4000 : 1500);
      try { const e = await api("/cotizar/estado?id=" + encodeURIComponent(id)); if (e.me) { ME = Object.assign(ME, e.me); pintarCupo(); } if (e.estado !== "procesando") return e; } catch (er) { if (er.status === 401) return null; }
    }
    return null;
  }
  async function cotizar() {
    $("#cErr").textContent = "";
    const nota = $("#inNota").value.trim();
    if (!S.fotos.length && !nota) { $("#cErr").textContent = "Saca una foto o escribe la marca y el modelo."; return; }
    if (ME.usadas >= ME.limite) { sinCupo(); return; }
    ctl = new AbortController(); cancelado = false;
    const reqId = nuevoId();
    $("#formCot").hidden = true; $("#res").hidden = true; $("#prog").hidden = false; $("#histBox").hidden = true;
    const t0 = Date.now(); let i = 0; $("#progT").textContent = PASOS[0];
    timer = setInterval(() => { const s = Math.round((Date.now() - t0) / 1000); $("#progS").textContent = s + " s"; if (s % 6 === 0) $("#progT").textContent = PASOS[Math.min(++i, PASOS.length - 1)]; }, 1000);
    const aj = LS.get("ajustes", {});
    const fotosUsadas = S.fotos.slice();
    const listo = async (d) => {
      const r = JSON.parse(d.text);
      if (d.noCotizable) { mostrarNoCot(r); refrescarMe(); return; }
      ME.usadas++; pintarCupo();
      const item = { id: d.id || String(Date.now()), t: Date.now(), r, estado: S.estado, det: [...S.det], piden: Number($("#inPiden").value.replace(",", ".")) || 0, thumb: fotosUsadas[0] ? await miniatura(fotosUsadas[0]) : "", foto: fotosUsadas[0] ? await miniatura(fotosUsadas[0], 420) : "" };
      const hist = LS.get("hist", []); hist.unshift(item); LS.set("hist", hist.slice(0, 30));
      mostrarRes(item); refrescarMe();
    };
    try {
      const d = await api("/cotizar", { method: "POST", signal: ctl.signal, body: JSON.stringify({ request_id: reqId, images: S.fotos, params: { estado: S.estado, detalles: [...S.det], notas: nota, vistos: ($("#inVistos").value.match(/\d+(?:[.,]\d+)?/g) || []).map((x) => Number(x.replace(",", "."))), ciudad: aj.ciudad || "La Paz", tc: aj.tc || 12.5 } }) });
      await listo(d);
    } catch (e) {
      $("#formCot").hidden = false; $("#histBox").hidden = !LS.get("hist", []).length;
      if (e.name === "AbortError" && cancelado) {
        // No se promete nada: se pregunta al servidor qué pasó y se muestra el cupo real.
        toast("Cancelaste la espera. Revisando con el servidor si se llegó a contar…", 4000);
        const est = await recuperar(reqId, 3);
        if (est && est.estado === "completada" && est.resultado && est.resultado.text) { toast("La cotización ya estaba lista: aquí está.", 4000); await listo(est.resultado); }
        else toast(`Cancelada. Te quedan ${Math.max(0, ME.limite - ME.usadas)} de ${ME.limite} cotizaciones.`, 4500);
      } else if (e.status === 429) sinCupo(e.message, e.codigo);
      else if (e.status === 401) { verAuth(); toast("Tu sesión terminó. Entra de nuevo."); }
      else if (e.status === 503 && e.codigo === "ia_apagada") porWhatsApp(nota);
      else if (!e.status || e.name === "AbortError") { // se cortó la conexión: la cotización pudo terminar igual
        $("#cErr").textContent = "Se cortó la conexión. Revisando si la cotización terminó…";
        const est = await recuperar(reqId);
        if (est && est.estado === "completada" && est.resultado && est.resultado.text) { $("#cErr").textContent = ""; await listo(est.resultado); }
        else if (est && est.estado === "completada" && est.resultado) $("#cErr").textContent = est.resultado.error || "No se pudo cotizar.";
        else $("#cErr").textContent = `No pude confirmar la cotización. Te quedan ${Math.max(0, ME.limite - ME.usadas)} de ${ME.limite}. Intenta de nuevo cuando tengas señal.`;
      }
      else $("#cErr").textContent = e.message;
    } finally { clearInterval(timer); $("#prog").hidden = true; ctl = null; }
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
    const nv = NIVEL[r.nivel] || NIVEL.baja, ver = veredicto(it.piden, v);
    const og = r.origen || {};
    const fila = (a, b) => h("div", {}, h("span", { text: a }), h("b", { text: b }));
    const rng = (x) => x && (num(x.min) || num(x.max)) ? (num(x.min) && num(x.max) && Math.round(x.min) !== Math.round(x.max) ? `${bs(x.min)} – ${fmt(x.max)}` : bs(num(x.min) || num(x.max))) : null;
    const fuentes = Array.isArray(r.fuentes) ? r.fuentes : [];
    const cuando = r.consultado ? new Date(r.consultado).toLocaleString("es-BO", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "";
    const resumen = `${r.producto}${r.modelo ? " " + r.modelo : ""} (${est}): valor estimado ${bs(v.valor)}, venta rápida ${bs(v.rapida)}, rango alto ${bs(v.alto)}. Cotizado con Cuantito.`;
    const ETQ = { ganga: "BARATO", justo: "EN SU PRECIO", caro: "CARO", ojo: "DEMASIADO BARATO" };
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
      h("div", { class: "rhead" }, h("div", {}, h("h2", { text: r.producto || "Producto" }), h("p", { class: "sub", text: [r.marca, r.modelo, est].filter(Boolean).join(" · ") })), h("span", { class: "pill " + nv[1], text: nv[0] })),
      h("div", { class: "rhero" + (it.foto || it.thumb ? "" : " sinfoto") },
        h("div", { class: "rinfo" },
          ver ? h("div", { class: "piden " + ver[0] }, h("small", { text: "TE ESTÁN PIDIENDO" }), h("div", { class: "piden-r" }, h("b", { text: bs(it.piden) }), h("span", { class: "etq", text: ETQ[ver[0]] }))) : null,
          v.valor ? h("div", { class: "big" }, h("small", { text: "Valor estimado en Bolivia" }), h("b", { class: "cuenta", "data-n": String(v.valor), text: bs(v.valor) })) : h("p", { class: "note", text: "No hay datos suficientes para dar un valor." })),
        it.foto || it.thumb ? h("figure", { class: "rfoto" }, h("img", { src: it.foto || it.thumb, alt: "Tu foto de " + (r.producto || "el producto") }), h("span", { class: "scan1", "aria-hidden": "true" })) : null),
      ver ? h("p", { class: "verd " + ver[0], text: ver[1] }) : null,
      v.valor ? h("div", { class: "g3" }, h("div", {}, h("small", { text: "Venta rápida" }), h("b", { text: bs(v.rapida) })), h("div", {}, h("small", { text: "Rango alto" }), h("b", { text: bs(v.alto) })), h("div", {}, h("small", { text: "Reponerlo" }), h("b", { text: v.repo ? bs(v.repo) : "—" }))) : null,
      benef.length ? h("div", { class: "benef" }, h("small", { text: r.marca ? `LO BUENO DE ${String(r.marca).toUpperCase()}` : "LO BUENO DE ESTE PRODUCTO" }), h("div", { class: "tags" }, benef.map((b) => h("span", { class: "tag", text: "✓ " + b })))) : null,
      r.comparacion ? h("p", { class: "verd justo", text: r.comparacion }) : null,
      masInfo,
      h("div", {}, h("h3", { class: "h2s", style: "margin-top:0", text: "Fuentes" }),
        fuentes.length ? h("ul", { class: "fuentes" }, fuentes.map((f) => h("li", {}, h("a", { href: f.url, target: "_blank", rel: "noopener noreferrer nofollow", text: f.tienda || new URL(f.url).hostname }), h("span", { text: (f.precio ? `${f.moneda || ""} ${fmt(f.precio)}` : "") + (f.tipo === "local" ? " · local" : f.tipo === "parecido" ? " · parecido" : "") + (f.exacto || f.tipo === "parecido" ? "" : " · equivalente") })))) : h("p", { class: "mut small", text: "No se encontraron páginas con el precio de este modelo exacto: los valores son una estimación." }),
        h("p", { class: "mut small", text: `Precios consultados: ${cuando} · Es una estimación con fuentes, no una garantía de venta.` }),
        /^[0-9a-f]{16}$/.test(it.id) ? h("button", { class: "lnk small", type: "button", onclick: () => reportar(it) }, "¿Identificó mal el producto? Avísanos") : null),
      h("div", { class: "acts" },
        h("a", { class: "btn btn-primary", href: mkUrl(r.busqueda || [r.marca, r.producto].filter(Boolean).join(" ")), target: "_blank", rel: "noopener noreferrer" }, "Buscar en Marketplace"),
        h("button", { class: "btn btn-ghost", type: "button", onclick: () => navigator.clipboard.writeText(resumen).then(() => toast("Resumen copiado"), () => toast(resumen, 6000)) }, "Copiar resumen"),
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
  function mostrarNoCot(r) {
    $("#formCot").hidden = true; $("#res").hidden = false;
    $("#res").replaceChildren(h("article", { class: "card rc" }, h("h2", { text: "No pude identificar bien este producto" }),
      h("p", { text: r.alerta || "Prueba con una foto de la etiqueta donde se vea la marca y el modelo, o escríbelos." }),
      h("p", { class: "mut small", text: "No se te descontó esta cotización." }),
      h("button", { class: "btn btn-primary", type: "button", onclick: () => { $("#res").hidden = true; $("#formCot").hidden = false; } }, "Intentar de nuevo")));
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
  const ETQH = { ganga: "Barato", justo: "En su precio", caro: "Caro", ojo: "Demasiado barato" };
  // Historial de lo buscado: se puede ver y volver a abrir. Descargar o pasar a inventario es de los planes de negocio.
  function pintarHist() {
    const hist = LS.get("hist", []);
    $("#histBox").hidden = !hist.length || !$("#res").hidden;
    const negocio = ["emp", "neg"].includes(ME && ME.plan) || (ME && ME.admin);
    $("#histN").textContent = hist.length ? `${hist.length} producto${hist.length === 1 ? "" : "s"}` : "";
    $("#hist").replaceChildren(...hist.map((it, i) => { const v = valorar(it), ver = veredicto(it.piden, v);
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
      /[?&]dueno\b/.test(location.search) && !ME.admin ? h("button", { class: "btn btn-ghost", type: "button", onclick: activarDueno }, "Activar cuenta de dueño") : null,
      h("button", { class: "btn btn-ghost", type: "button", onclick: () => salir(false) }, "Salir de mi cuenta"),
      h("button", { class: "lnk small", type: "button", onclick: () => salir(true) }, "Salir en todos mis aparatos"));
  });
  // Al salir se limpia la pantalla aunque no haya señal; si el servidor no respondió, se avisa con honestidad.
  async function salir(todas) {
    let ok = true; await api("/logout", { method: "POST", body: JSON.stringify({ todas }) }).catch(() => { ok = false; });
    ME = null; limpiarPantalla(); cerrarHoja(); verAuth();
    if (!ok) toast("Saliste en este aparato. No pude avisar al servidor: vuelve a tocar «Salir» cuando tengas señal.", 6000);
  }
  function activarDueno() {
    const cod = h("input", { type: "password", autocomplete: "off", maxlength: "200" }), e = h("p", { class: "err" });
    hoja(h("h2", { id: "ovT", text: "Activar cuenta de dueño" }), h("label", { class: "lbl", style: "margin:0" }, "Código de dueño", cod), e,
      h("button", { class: "btn btn-primary", type: "button", onclick: async () => { try { await api("/dueno/activar", { method: "POST", body: JSON.stringify({ codigo: cod.value }) }); location.href = "/admin"; } catch (er) { e.textContent = er.message; } } }, "Activar"));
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
