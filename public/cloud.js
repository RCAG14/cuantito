/* Cuantito en la web: cuentas reales, guardado en el servidor, cobro por QR, lector del live y app instalable.
   Se carga antes que la app. La app guarda todo en localStorage con el prefijo "altoque.v2."; aquí se sincroniza. */
(function () {
  "use strict";
  const PFX = "altoque.v2.";
  const LS = window.localStorage;
  // Hasta confirmar con el servidor de quién es la sesión, no se muestra nada del inventario guardado en este aparato
  // (así, si entró otra cuenta, nunca ve los datos de la anterior). Si no hay señal, se muestra lo de la última cuenta de este aparato.
  const verificando = document.createElement("style"); verificando.textContent = "html.cq-ver body>*:not(.cq-ov):not(.cq-bar){visibility:hidden}";
  document.documentElement.classList.add("cq-ver"); (document.head || document.documentElement).append(verificando);
  const mostrar = () => document.documentElement.classList.remove("cq-ver");
  const quitarK = Storage.prototype.removeItem; // el original (sin avisar a la subida)
  // Datos del negocio de este aparato: se borran al salir y al cambiar de cuenta (aunque no haya señal).
  const borrarLocal = () => Object.keys(LS).filter((k) => k.startsWith(PFX) || ["cq.uid", "cq.v", "cq.home", "cq.aviso"].includes(k) || k.startsWith("cq.respaldo")).forEach((k) => quitarK.call(LS, k));
  const api = async (ruta, opt = {}) => {
    const r = await fetch("/api" + ruta, { credentials: "same-origin", ...opt, headers: opt.body && !(opt.body instanceof FormData) ? { "content-type": "application/json", ...(opt.headers || {}) } : opt.headers });
    let d = null; try { d = await r.json(); } catch (e) { d = {}; }
    if (!r.ok) { const e = new Error(d.error || "Error " + r.status); e.status = r.status; e.codigo = d.codigo || ""; e.datos = d; throw e; }
    return d;
  };
  const C = window.CQ = { me: null, conf: null, listo: false };
  const confP = fetch("/api/config").then((r) => r.json()).catch(() => ({}));
  const claveCot = "cq.pendCot";
  const estadoCot = (id) => api("/cotizar/estado?id=" + encodeURIComponent(id));
  const olvidaCot = (id) => {
    try { if (JSON.parse(LS.getItem(claveCot))?.id === id) removeItem.call(LS, claveCot); } catch {}
  };

  /* ---------- IA y descargas (reemplaza las herramientas de Claude) ---------- */
  const aData = (b) => new Promise((res, rej) => { const f = new FileReader(); f.onload = () => res(f.result); f.onerror = rej; f.readAsDataURL(b); });
  window.claude = {
    async use(cap) {
      if (cap === "downloads") return { async save({ filename, data }) { const u = URL.createObjectURL(data); const a = document.createElement("a"); a.href = u; a.download = filename; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 4000); } };
      if (cap !== "sample") return null;
      const conf = await confP; if (!conf.ia) return null;
      const fn = async (prompt, opts = {}) => {
        const images = opts.fotosRapidas || (opts.images ? await Promise.all(opts.images.map(aData)) : []);
        // cada cotización lleva su número: si se corta la señal, se pregunta por ese mismo número y nunca se cobra dos veces
        const id = crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 12);
        // se anota en este aparato: si se recarga o se cierra la página, la cotización se recupera al volver (sigue en el servidor)
        setItem.call(LS, claveCot, JSON.stringify({ id, cuenta: C.me?.cuenta, t: Date.now() }));
        // mientras investiga, se pregunta cómo va: paso en curso y resultado preliminar (si ya hay evidencia exacta)
        let sigue = true;
        const avance = async () => {
          await new Promise((ok) => setTimeout(ok, 2500));
          while (sigue) {
            const st = await estadoCot(id).catch(() => null);
            if (sigue && st && st.estado === "procesando" && typeof opts.onAvance === "function") { try { opts.onAvance(st); } catch (e) {} }
            await new Promise((ok) => setTimeout(ok, 2500));
          }
        };
        avance();
        C.ultima = null; // lo último que respondió el servidor (número de cotización, si se puede mejorar con la etiqueta, etc.)
        // «refina»: mejorar con la etiqueta una cotización que ya está en pantalla (es la misma cotización, no una nueva)
        const cuerpo = { request_id: id, images, modalidad: opts.modalidad, params: opts.params || {}, ...(opts.refina ? { refina: opts.refina } : {}) };
        const terminada = (d) => { olvidaCot(id); C.ultima = d; return d; };
        const cancelar = async () => {
          sigue = false;
          const r = await api("/cotizar/cancelar", { method: "POST", body: JSON.stringify({ id }) }).catch(() => null);
          if (r?.estado === "completada" && r.resultado?.text) return terminada(r.resultado);
          if (r && r.estado !== "desconocida") olvidaCot(id);
          throw new DOMException("Cotización detenida", "AbortError");
        };
        try { return terminada(await api("/cotizar", { method: "POST", body: JSON.stringify(cuerpo), signal: opts.signal })); }
        catch (e) {
          if (e.name === "AbortError") return await cancelar();
          if (e.status && !(e.status === 409 && e.codigo === "procesando")) { olvidaCot(id); throw e; }
          for (let i = 0; i < 70; i++) {
            await new Promise((ok) => setTimeout(ok, 3000));
            if (opts.signal?.aborted) return await cancelar();
            const st = await estadoCot(id).catch(() => null);
            if (st?.estado === "completada" && st.resultado?.text) return terminada(st.resultado);
            if (st && (["fallida", "cancelada", "abandonada"].includes(st.estado) || i >= 2 && st.estado === "desconocida")) {
              olvidaCot(id);
              throw new Error(st.resultado?.error || "No pudimos completar la búsqueda. No se descontó ninguna cotización.");
            }
          }
          throw e;
        } finally { sigue = false; api("/me").then((x) => { C.me = x.me; pintarBarra(); }).catch(() => {}); }
      };
      fn.limits = async () => ({ images: { maxCount: 3 } }); // el servidor analiza como máximo 3 fotos
      return fn;
    },
  };

  // Si se cerró o recargó la página mientras cotizaba, la investigación siguió en el servidor: aquí se recupera el resultado.
  async function recuperarCot() {
    let pd = null; try { pd = JSON.parse(LS.getItem(claveCot)); } catch (e) {}
    if (!pd || !pd.id) return;
    if (Date.now() - pd.t > 30 * 6e4 || pd.cuenta && pd.cuenta !== C.me?.cuenta) { olvidaCot(pd.id); return; }
    for (let i = 0; i < 40; i++) {
      const st = await estadoCot(pd.id).catch(() => null);
      if (st?.estado === "completada" && st.resultado?.text) { olvidaCot(pd.id); window.cqRecuperada?.(st.resultado); return; }
      if (st && st.estado !== "procesando") {
        olvidaCot(pd.id);
        if (st.resultado?.error) aviso(st.resultado.error);
        return;
      }
      await new Promise((ok) => setTimeout(ok, 3000));
    }
  }

  /* ---------- guardar en el servidor ---------- */
  // Una sola subida a la vez (si hay cambios mientras sube, se vuelve a subir al terminar). Cada subida dice de qué cuenta son
  // los datos y desde qué versión parte: el servidor no deja pisar cambios más nuevos ni mezclar cuentas.
  let sube = null, pausa = true, subiendo = false, otraVez = false;
  const setItem = Storage.prototype.setItem, removeItem = Storage.prototype.removeItem;
  function marcar(k) { if (pausa || this !== LS || !String(k).startsWith(PFX)) return; clearTimeout(sube); sube = setTimeout(subir, 2500); }
  Storage.prototype.setItem = function (k, v) { setItem.call(this, k, v); marcar.call(this, k); };
  Storage.prototype.removeItem = function (k) { removeItem.call(this, k); marcar.call(this, k); };
  // Solo los planes Emprendedor y Negocio guardan en la nube (el servidor también lo revisa).
  const guardaNube = (me) => !!me && (me.admin || me.plan === "emp" || me.plan === "neg");
  const datosLocales = () => { const data = {}; for (let i = 0; i < LS.length; i++) { const k = LS.key(i); if (k.startsWith(PFX) && k !== PFX + "cuenta") data[k] = LS.getItem(k); } return data; };
  async function subir() {
    if (!C.me || pausa || !guardaNube(C.me)) return;
    if (subiendo) { otraVez = true; return; }
    const cuenta = C.me.cuenta;
    if (LS.getItem("cq.uid") !== cuenta) { location.reload(); return; } // en otra pestaña se salió o entró otra cuenta
    subiendo = true; otraVez = false;
    const data = datosLocales(), base = Number(LS.getItem("cq.v") || 0);
    try { const r = await api("/state", { method: "PUT", body: JSON.stringify({ cuenta, base, data }) }); setItem.call(LS, "cq.v", String(r.v)); estadoGuardado("ok"); }
    catch (e) {
      if (e.status === 409 && e.codigo === "otra_cuenta") { borrarLocal(); location.reload(); return; }
      if (e.status === 409) { subiendo = false; conflicto(data); return; }
      if (e.status === 403) { pausa = true; estadoGuardado("plan"); }
      else { estadoGuardado("error"); clearTimeout(sube); sube = setTimeout(subir, 15000); }
    } finally { subiendo = false; }
    if (otraVez && !pausa) subir();
  }
  const claveRespaldo = () => "cq.respaldo." + (C.me ? C.me.cuenta : "x");
  // Otro aparato guardó algo más nuevo: no se pisa. Lo de este aparato queda como copia (se puede descargar o restaurar)
  // y se cargan los datos más nuevos del servidor.
  async function conflicto(mios) {
    pausa = true;
    try { setItem.call(LS, claveRespaldo(), JSON.stringify({ t: Date.now(), data: mios })); } catch (e) {}
    try {
      const st = await api("/state");
      Object.keys(LS).filter((k) => k.startsWith(PFX) && k !== PFX + "cuenta").forEach((k) => removeItem.call(LS, k));
      Object.entries(st.data || {}).forEach(([k, v]) => { if (k.startsWith(PFX)) setItem.call(LS, k, v); });
      setItem.call(LS, "cq.v", String(st.v || 0)); setItem.call(LS, "cq.aviso", "conflicto");
      location.reload();
    } catch (e) { estadoGuardado("error"); }
  }
  function leerRespaldo() { try { return JSON.parse(LS.getItem(claveRespaldo())); } catch (e) { return null; } }
  function bajarRespaldo() {
    const r = leerRespaldo(); if (!r) return;
    const u = URL.createObjectURL(new Blob([JSON.stringify(r, null, 1)], { type: "application/json" }));
    const a = document.createElement("a"); a.href = u; a.download = "cuantito-copia-" + new Date(r.t).toISOString().slice(0, 16).replace(/[:T]/g, "-") + ".json"; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 4000);
  }
  // Restaurar la copia: lo decide la persona. Reemplaza lo guardado en la nube por la copia de este aparato.
  async function restaurarRespaldo() {
    const r = leerRespaldo(); if (!r || !r.data) return;
    if (!confirm("¿Reemplazar lo guardado en la nube por la copia de este aparato del " + new Date(r.t).toLocaleString("es-BO") + "?")) return;
    try {
      const st = await api("/state");
      const res = await api("/state", { method: "PUT", body: JSON.stringify({ cuenta: C.me.cuenta, base: st.v || 0, data: r.data }) });
      pausa = true;
      Object.keys(LS).filter((k) => k.startsWith(PFX) && k !== PFX + "cuenta").forEach((k) => removeItem.call(LS, k));
      Object.entries(r.data).forEach(([k, v]) => { if (k.startsWith(PFX)) setItem.call(LS, k, v); });
      setItem.call(LS, "cq.v", String(res.v)); removeItem.call(LS, claveRespaldo()); location.reload();
    } catch (e) { aviso(e.message); }
  }
  window.addEventListener("pagehide", () => { if (sube) { clearTimeout(sube); subir(); } });
  // Si en otra pestaña se sale o se entra con otra cuenta, esta pestaña se recarga (y no sube nada de la cuenta anterior).
  window.addEventListener("storage", (e) => { if (e.key === "cq.uid" && C.me && e.newValue !== C.me.cuenta) { pausa = true; location.reload(); } if (e.key === null) location.reload(); });

  function cuentaDesdeMe(me) {
    const prev = (() => { try { return JSON.parse(LS.getItem(PFX + "cuenta")); } catch (e) { return null; } })() || {};
    const d = new Date();
    // el plan, el límite y la fecha de renovación salen del servidor (una sola fuente de planes)
    return { ...prev, negocio: me.negocio, wa: me.wa, plan: me.admin ? "neg" : ({ emp: "emp", neg: "neg" })[me.plan] || "cot", planNombre: me.planNombre, lim: me.limite, renueva: me.renueva, desde: me.desde, usadas: me.usadas || 0, mes: d.getFullYear() + "-" + (d.getMonth() + 1) };
  }

  async function arrancar() {
    let r;
    // sin respuesta en 8 s (sin señal): se muestra lo de la última cuenta que usó este aparato, sin subir nada
    const tiempo = setTimeout(() => { if (LS.getItem("cq.uid")) mostrar(); }, 8000);
    try { r = await api("/me"); }
    catch (e) {
      clearTimeout(tiempo);
      // salió o venció la sesión: limpiar los datos del negocio y recargar UNA vez (la página de ejemplo vuelve a poner sus datos
      // de muestra al cargar; sin esta marca se recargaría sin fin). El historial del cotizador rápido está aparte y no se toca.
      if (e.status === 401 && !sessionStorage.getItem("cq.limpio") && (LS.getItem("cq.uid") || Object.keys(LS).some((k) => k.startsWith(PFX)))) {
        sessionStorage.setItem("cq.limpio", "1"); borrarLocal(); location.reload(); return;
      }
      if (e.status === 401) borrarLocal();
      mostrar(); C.listo = true; pintarBarra(); return;
    }
    clearTimeout(tiempo); sessionStorage.removeItem("cq.limpio");
    C.me = r.me; C.pend = r.pagoPendiente;
    const antes = LS.getItem("cq.uid");
    const mismaCuenta = antes === r.me.cuenta || (antes && antes === r.me.wa); // las versiones anteriores guardaban el WhatsApp
    // Otra cuenta (o sin dueño conocido): se borra TODO lo del negocio de este aparato ANTES de pedir los datos al servidor.
    if (!mismaCuenta) { borrarLocal(); setItem.call(LS, "cq.uid", r.me.cuenta); }
    else if (antes !== r.me.cuenta) setItem.call(LS, "cq.uid", r.me.cuenta);
    // Si no se pudo leer lo guardado, NO se asume que está vacío (eso borraría tus datos al subir): se espera a recargar.
    const st0 = await api("/state").catch(() => null), fallo = !st0, st = st0 || { v: 0, data: {} };
    const local = Number(LS.getItem("cq.v") || 0);
    let recargar = !mismaCuenta;
    if (!fallo && (!mismaCuenta || (st.v && st.v > local))) {
      Object.keys(LS).filter((k) => k.startsWith(PFX)).forEach((k) => removeItem.call(LS, k));
      Object.entries(st.data || {}).forEach(([k, v]) => { if (k.startsWith(PFX)) setItem.call(LS, k, v); });
      setItem.call(LS, "cq.v", String(st.v || 0)); recargar = true;
    }
    if (fallo && !mismaCuenta) { // cuenta nueva en este aparato y no se pudo leer: queda vacío y sin subir nada
      setItem.call(LS, "cq.v", "0"); pausa = true;
    }
    const cu = JSON.stringify(cuentaDesdeMe(r.me));
    if (LS.getItem(PFX + "cuenta") !== cu) {
      const viejo = (() => { try { return JSON.parse(LS.getItem(PFX + "cuenta")); } catch (e) { return null; } })();
      setItem.call(LS, PFX + "cuenta", cu);
      if (!viejo || viejo.plan !== JSON.parse(cu).plan) recargar = true;
      if (!viejo) { // primera vez en este aparato: el negocio y WhatsApp de la cuenta van a la app
        let cf = {}; try { cf = JSON.parse(LS.getItem(PFX + "conf")) || {}; } catch (e) {}
        cf.negocio = r.me.negocio; cf.wa = r.me.wa; setItem.call(LS, PFX + "conf", JSON.stringify(cf));
      }
    }
    if (recargar && !sessionStorage.getItem("cq.recargado")) { sessionStorage.setItem("cq.recargado", "1"); location.reload(); return; }
    sessionStorage.removeItem("cq.recargado");
    mostrar();
    pausa = fallo; C.listo = true; if (fallo) estadoGuardado("error"); else pintarBarra();
    if (!document.querySelector(".cq-menu")) { document.body.append(el("button", { class: "cq-menu", type: "button", "aria-label": "Abrir menú", onclick: abrirMenu }, ico("menu"))); document.body.classList.add("cq-con-menu"); }
    if (LS.getItem("cq.aviso") === "conflicto") { removeItem.call(LS, "cq.aviso"); avisoConflicto(); }
    else if (!r.me.email) pedirCorreo();
    recuperarCot();
    const h0 = location.hash.slice(1);
    if (!h0 || h0 === "cotizar" || h0 === "inicio" || LS.getItem("cq.home")) { removeItem.call(LS, "cq.home"); abrirInicio(); }
    if (!fallo && !st.v && guardaNube(r.me)) subir();
    setInterval(leerLive, 1500);
  }
  function avisoConflicto() {
    modal(el("h2", { text: "Había cambios más nuevos" }), el("p", { text: "Desde otro aparato se guardaron cambios más nuevos, así que cargamos esos. Lo que tenías en este aparato quedó guardado como copia: no se perdió." }),
      el("button", { class: "cq-b", type: "button", onclick: bajarRespaldo }, "Descargar mi copia"),
      el("button", { class: "cq-b sec", type: "button", onclick: restaurarRespaldo }, "Usar mi copia en vez de los cambios nuevos"),
      el("p", { class: "cq-mut", text: "Si no sabes cuál elegir, descarga tu copia y sigue con los cambios nuevos." }));
  }

  /* ---------- registro y entrada ---------- */
  const css = `
  .cq-ov{position:fixed;inset:0;background:rgba(10,20,15,.55);display:flex;align-items:flex-end;justify-content:center;z-index:9999;font-family:Figtree,system-ui,sans-serif}
  @media(min-width:640px){.cq-ov{align-items:center}}
  .cq-box{background:#fff;color:#14231b;width:100%;max-width:420px;border-radius:20px 20px 0 0;padding:22px 18px 26px;max-height:92vh;overflow:auto}
  @media(min-width:640px){.cq-box{border-radius:20px}}
  .cq-box h2{margin:0 0 6px;font-size:22px}.cq-box p{margin:6px 0;color:#41524a;font-size:15px;line-height:1.4}
  .cq-box label{display:block;font-weight:700;font-size:14px;margin:12px 0 4px}
  .cq-box input,.cq-box select{width:100%;box-sizing:border-box;font:inherit;font-size:17px;padding:12px;border:1.5px solid #c9d6cf;border-radius:12px;background:#fff;color:#14231b}
  .cq-b{display:block;width:100%;margin-top:14px;padding:14px;border:0;border-radius:14px;font:inherit;font-weight:800;font-size:17px;background:#0f7a43;color:#fff;cursor:pointer}
  .cq-b.sec{background:#eef4f0;color:#14231b}.cq-err{color:#b3261e;font-weight:700;min-height:1.2em}
  .cq-x{float:right;border:0;background:none;font-size:26px;line-height:1;cursor:pointer;color:#41524a}
  .cq-bar{position:fixed;left:50%;transform:translateX(-50%);bottom:calc(76px + env(safe-area-inset-bottom));z-index:9000;display:flex;gap:8px;align-items:center;background:#14231b;color:#fff;padding:8px 8px 8px 14px;border-radius:999px;font:600 14px Figtree,system-ui,sans-serif;box-shadow:0 6px 20px rgba(0,0,0,.25);max-width:calc(100vw - 24px)}
  .cq-bar button{border:0;border-radius:999px;padding:8px 12px;font:inherit;font-weight:800;background:#2fd27a;color:#0b2416;cursor:pointer;white-space:nowrap}
  .cq-bar .g{background:#2a3b33;color:#fff}.cq-bar span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .cq-qr{display:block;width:100%;max-width:280px;margin:10px auto;border-radius:12px;border:1px solid #dde6e1}
  .cq-code{font:700 15px "JetBrains Mono",monospace;background:#eef4f0;padding:12px;border-radius:10px;word-break:break-all;user-select:all}
  .cq-ok{color:#0f7a43;font-weight:800}
  .cq-mut{font-size:13px!important;color:#5a6b62!important}
  .cq-tipos{display:grid;gap:10px;margin:12px 0}
  .cq-tipo{display:grid;gap:3px;text-align:left;border:2px solid #dbe5df;background:#fff;border-radius:16px;padding:14px;font:inherit;color:#14231b;cursor:pointer}
  .cq-tipo b{font-size:18px}.cq-tipo span{color:#41524a;font-size:14px;line-height:1.35}.cq-tipo em{font-style:normal;font-weight:800;color:#07784f;font-size:14px}
  .cq-tipo.on,.cq-tipo:focus-visible{border-color:#2fb27d;background:#e8f3ee;outline:none}
  .cq-home{position:fixed;inset:0;z-index:8500;color:#fff;font-family:Figtree,system-ui,sans-serif;display:flex;flex-direction:column;
    background:radial-gradient(120% 70% at 50% 100%,rgba(47,178,125,.28),transparent 60%),radial-gradient(80% 50% at 0% 0%,rgba(47,210,122,.12),transparent 60%),#05130d}
  .cq-home-top{display:flex;align-items:center;gap:12px;padding:calc(14px + env(safe-area-inset-top)) 16px 8px}
  .cq-ic{width:48px;height:48px;border-radius:14px;border:1px solid rgba(255,255,255,.14);background:rgba(255,255,255,.06);color:#fff;display:grid;place-items:center;cursor:pointer}
  .cq-logo{font:900 26px "Big Shoulders Display",Figtree,sans-serif;letter-spacing:.02em}
  .cq-home-mid{flex:1;display:flex;flex-direction:column;justify-content:center;padding:0 24px;gap:10px}
  .cq-home-mid h1{margin:0;font:900 44px/1 "Big Shoulders Display",Figtree,sans-serif;text-transform:uppercase}
  .cq-home-mid p{margin:0;color:#c6d0e0;font-size:17px;line-height:1.4}
  .cq-chip{align-self:flex-start;margin-top:6px;padding:6px 12px;border-radius:999px;background:rgba(255,255,255,.08);font-weight:700;font-size:14px;color:#e6ecf5}
  .cq-home-bot{display:flex;flex-direction:column;align-items:center;gap:12px;padding:0 16px calc(28px + env(safe-area-inset-bottom))}
  .cq-cam{width:92px;height:92px;border-radius:50%;border:0;background:#2fb27d;color:#fff;display:grid;place-items:center;cursor:pointer;box-shadow:0 0 0 8px rgba(47,178,125,.22),0 12px 30px rgba(0,0,0,.4)}
  .cq-cam:active{transform:scale(.96)}
  .cq-home-bot b{font-size:17px}.cq-gal{border:0;background:none;color:#c6d0e0;font:inherit;font-weight:700;text-decoration:underline;cursor:pointer;padding:8px}
  .cq-dr{position:fixed;inset:0;z-index:8600;background:rgba(0,0,0,.5);display:flex}
  .cq-dr nav{width:min(300px,82vw);height:100%;background:#fff;color:#14231b;padding:calc(18px + env(safe-area-inset-top)) 12px 18px;display:flex;flex-direction:column;gap:4px;overflow:auto;box-shadow:8px 0 30px rgba(0,0,0,.3);font-family:Figtree,system-ui,sans-serif}
  .cq-dr nav h3{margin:4px 10px 2px;font-size:20px}.cq-dr nav small{margin:0 10px 12px;color:#5a6b62}
  .cq-dr nav button{display:flex;align-items:center;gap:12px;border:0;background:none;text-align:left;padding:13px 10px;border-radius:12px;font:600 17px Figtree,system-ui,sans-serif;color:#14231b;cursor:pointer}
  .cq-dr nav button:hover,.cq-dr nav button:focus-visible{background:#f1f4f2;outline:none}
  .cq-dr nav hr{border:0;border-top:1px solid #e3e9e5;margin:8px 0}
  body.cq-en-home .cq-bar{display:none}
  .cq-bar{transition:opacity .5s,transform .5s}
  .cq-bar.cq-fuera{opacity:0!important;pointer-events:none}
  @media(max-width:979px){.cq-bar{top:calc(10px + env(safe-area-inset-top));bottom:auto}.cq-bar.cq-fuera{transform:translate(-50%,-14px)}}
  .cq-menu{position:fixed;z-index:40;top:calc(12px + env(safe-area-inset-top));left:10px;width:44px;height:44px;border-radius:14px;border:1px solid rgba(127,127,127,.25);background:rgba(18,28,24,.72);color:#fff;display:grid;place-items:center;cursor:pointer;-webkit-backdrop-filter:blur(10px);backdrop-filter:blur(10px)}
  body.cq-con-menu header.top{padding-left:62px}
  body.cq-en-home .cq-menu{display:none}
  body.cq-en-home #nav{z-index:8550}
  body.cq-en-home .cq-home-bot{padding-bottom:calc(100px + env(safe-area-inset-bottom))}
  @media (min-width:980px){body.cq-en-home .cq-home{left:100px}body.cq-en-home .cq-home-bot{padding-bottom:calc(28px + env(safe-area-inset-bottom))}}`;
  const st = document.createElement("style"); st.textContent = css;
  document.addEventListener("DOMContentLoaded", () => document.head.append(st));
  const el = (t, a = {}, ...k) => { const e = document.createElement(t); for (const [n, v] of Object.entries(a)) { if (n.startsWith("on")) e.addEventListener(n.slice(2), v); else if (n === "text") e.textContent = v; else e.setAttribute(n, v); } k.flat().forEach((x) => x != null && e.append(x)); return e; };
  function modal(...hijos) {
    const box = el("div", { class: "cq-box", role: "dialog", "aria-modal": "true" }, el("button", { class: "cq-x", type: "button", "aria-label": "Cerrar", onclick: () => ov.remove() }, "×"), ...hijos);
    const ov = el("div", { class: "cq-ov", onclick: (e) => { if (e.target === ov) ov.remove(); } }, box);
    document.body.append(ov); return ov;
  }
  const refGuardado = (() => { const m = location.search.match(/[?&]ref=([\w-]{3,20})/); if (m) try { setItem.call(LS, "cq.ref", m[1].toUpperCase()); } catch (e) {} return LS.getItem("cq.ref") || ""; })();

  /* ---------- tipos de uso y planes ---------- */
  const TIPOS = [
    { k: "personal", plan: "personal", t: "Uso personal", d: "Para saber si te están cobrando de más antes de comprar. Foto, valor y fuentes.", p: "49 Bs al mes · 20 cotizaciones (Pro: 99 Bs · 50)" },
    { k: "emprendimiento", plan: "emp", t: "Emprendimiento", d: "Vendes en lives, Marketplace o cajas: cotizar, inventario, catálogo y Excel.", p: "189 Bs al mes · 90 cotizaciones" },
    { k: "negocio", plan: "neg", t: "Negocio", d: "Tienda con vendedores: todo lo anterior más lector del live y reportes (equipo en prueba).", p: "369 Bs al mes · 180 cotizaciones" },
  ];
  const tipoDe = (plan) => TIPOS.find((x) => x.plan === plan);
  function tarjetasTipo(sel, alElegir, actual) {
    return el("div", { class: "cq-tipos" }, TIPOS.map((x) => el("button", { type: "button", class: "cq-tipo" + (x.k === sel ? " on" : ""), onclick: () => alElegir(x) },
      el("b", { text: x.t }), el("span", { text: x.d }), el("em", { text: x.p + (actual === x.plan ? " · tu plan" : "") }))));
  }

  // La app llama a esto al tocar «Crear cuenta» o un plan en la página de inicio.
  window.cloudAbrirReg = function (plan) { if (C.me) { abrirPlanes(); return; } abrirRegistro({ tipo: (tipoDe(plan) || {}).k }); };
  window.cloudReg = function () { if (C.me) return true; abrirRegistro({}); return false; };
  // Las cuentas se crean siempre en /app, que tiene la verificación anti-robots; al terminar se vuelve aquí.
  function abrirRegistro(pre = {}) {
    const q = new URLSearchParams({ volver: "negocio" }); if (pre.tipo) q.set("tipo", pre.tipo); if (refGuardado) q.set("ref", refGuardado);
    location.href = "/app?" + q.toString() + "#crear";
  }
  function abrirPlanes() {
    const me = C.me, actual = me.plan === "gratis" ? null : me.plan;
    const ov = modal(el("h2", { text: "Cambiar de plan" }),
      el("p", { text: me.plan === "gratis" ? `Estás en el plan Gratis (${me.usadas} de ${me.limite} esta semana). Elige cómo seguir:` : `Tu plan ahora: ${me.planNombre}. Tus datos, inventario y ventas se quedan igual al cambiar.` }),
      tarjetasTipo(me.tipo, async (x) => {
        ov.remove();
        try { const r = await api("/perfil", { method: "POST", body: JSON.stringify({ tipo: me.plan === "gratis" ? x.k : undefined, pedido: x.plan }) }); C.me = r.me; } catch (e) {}
        if (x.plan === "neg") { const conf = await confP; modal(el("h2", { text: "Plan Negocio + Live" }), el("p", { text: "369 Bs al mes, 180 cotizaciones. Lo activamos contigo para configurar tu equipo y el lector del live." }), el("a", { class: "cq-b", href: `https://wa.me/591${conf.wa}?text=${encodeURIComponent("Hola, quiero el plan Negocio de Cuantito para " + me.negocio)}`, target: "_blank", rel: "noopener", style: "text-align:center;text-decoration:none" }, "Escribir por WhatsApp")); return; }
        abrirPago(x.plan);
      }, actual));
  }
  function pedirCorreo() {
    const e = el("p", { class: "cq-err" });
    const m = el("input", { type: "email", inputmode: "email", maxlength: "254", autocomplete: "email", placeholder: "tunombre@gmail.com" });
    const go = el("button", { class: "cq-b", type: "submit" }, "Guardar");
    const ov = modal(el("h2", { text: "Falta tu correo" }), el("p", { text: "Lo usamos para que puedas recuperar tu cuenta. No te mandamos publicidad." }),
      el("form", { onsubmit: async (ev) => { ev.preventDefault(); go.disabled = true; try { const r = await api("/perfil", { method: "POST", body: JSON.stringify({ email: m.value }) }); C.me = r.me; ov.remove(); aviso("Correo guardado"); } catch (er) { e.textContent = er.message; go.disabled = false; } } },
        el("label", { text: "Tu correo (Gmail)" }), m, e, go));
  }
  function abrirLogin(wa0 = "") {
    const e = el("p", { class: "cq-err" });
    const w = el("input", { maxlength: "254", value: wa0, autocomplete: "username", placeholder: "70000000 o tunombre@gmail.com" });
    const p = el("input", { type: "password", autocomplete: "current-password", maxlength: "128" });
    const t = el("input", { inputmode: "numeric", autocomplete: "one-time-code", maxlength: "12" }), tl = el("label", { text: "Código de tu app de autenticación", style: "display:none" });
    const go = el("button", { class: "cq-b", type: "submit" }, "Entrar");
    modal(el("h2", { text: "Entrar a Cuantito" }), el("form", { onsubmit: async (ev) => {
      ev.preventDefault(); e.textContent = ""; go.disabled = true;
      try { await api("/login", { method: "POST", body: JSON.stringify({ wa: w.value, pass: p.value, totp: t.value || undefined }) }); borrarLocal(); setItem.call(LS, "cq.home", "1"); location.hash = ""; location.reload(); }
      catch (er) { e.textContent = er.message; go.disabled = false; if (er.codigo === "totp") { tl.style.display = "block"; t.style.display = "block"; t.focus(); } }
    } }, el("label", { text: "Tu WhatsApp o tu correo" }), w, el("label", { text: "Contraseña" }), p, tl, (t.style.display = "none", t), e, go),
      el("p", { text: "¿Olvidaste tu contraseña? Escríbenos por WhatsApp desde el número de tu cuenta. Para protegerte te pediremos tu correo y, si pagaste, el número de operación; después te damos una clave temporal que cambias en «Mi cuenta»." }),
      el("button", { class: "cq-b sec", type: "button", onclick: (ev) => { ev.target.closest(".cq-ov").remove(); abrirRegistro({}); } }, "Crear cuenta nueva"));
  }

  /* ---------- pagar por QR ---------- */
  async function abrirPago(planIni) {
    const conf = await confP, P = conf.planes || {};
    const pagables = Object.entries(P).filter(([, v]) => v.precio > 0);
    const sel = el("select", {}, pagables.map(([k, v]) => el("option", { value: k, text: `${v.n} · ${v.precio} Bs al mes` })));
    sel.value = planIni && P[planIni] && P[planIni].precio ? planIni : (C.me && C.me.planPedido && P[C.me.planPedido] && P[C.me.planPedido].precio ? C.me.planPedido : "personal");
    const monto = el("p", { class: "cq-ok" }); const pint = () => { monto.textContent = `Paga ${P[sel.value].precio} Bs con el QR`; }; sel.addEventListener("change", pint); pint();
    const foto = el("input", { type: "file", accept: "image/*" });
    const e = el("p", { class: "cq-err" });
    const go = el("button", { class: "cq-b", type: "submit" }, "Enviar comprobante");
    modal(el("h2", { text: "Pagar tu plan" }),
      el("label", { text: "Plan" }), sel, monto,
      conf.qr ? el("img", { class: "cq-qr", src: "/api/qr", alt: "QR para pagar" }) : el("p", { text: `Pide el QR por WhatsApp al ${conf.wa}.` }),
      el("p", { text: "1. Escanea el QR desde la app de tu banco. 2. Saca captura del comprobante. 3. Súbela aquí. Tu plan se activa cuando veamos el dinero en el banco (lo revisamos a mano en horario de atención)." }),
      el("form", { onsubmit: async (ev) => {
        ev.preventDefault(); e.textContent = "";
        if (!foto.files[0]) { e.textContent = "Sube la captura del comprobante."; return; }
        go.disabled = true; go.textContent = "Enviando…";
        const fd = new FormData(); fd.append("plan", sel.value); fd.append("foto", foto.files[0]);
        try { await api("/pago", { method: "POST", body: fd }); ev.target.closest(".cq-ov").remove(); C.pend = { plan: sel.value }; pintarBarra(); aviso("Comprobante enviado. Te avisamos al activar tu plan."); }
        catch (er) { e.textContent = er.message; go.disabled = false; go.textContent = "Enviar comprobante"; }
      } }, el("label", { text: "Captura del comprobante" }), foto, e, go));
  }
  function aviso(t) { const a = el("div", { class: "cq-bar", style: "bottom:auto;top:16px" }, el("span", { text: t })); document.body.append(a); setTimeout(() => a.remove(), 4200); }

  /* ---------- menú de cuenta ---------- */
  let promptInstalar = null;
  window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); promptInstalar = e; pintarBarra(); });
  function abrirCuenta() {
    const me = C.me;
    const hijos = [el("h2", { text: me.negocio }), el("p", { text: `WhatsApp ${me.wa}${me.email ? " · " + me.email : ""} · Plan ${me.planNombre}` }),
      el("p", { text: (me.plan === "gratis" ? "Plan Gratis" : `Activo por ${me.dias} día${me.dias === 1 ? "" : "s"} más`) + ` · ${me.usadas} de ${me.limite} cotizaciones este${me.periodo === "semana" ? "a semana" : " periodo"}` + (me.vencido ? " · tu plan pagado venció" : "") })];
    hijos.push(el("button", { class: "cq-b", type: "button", onclick: (ev) => { ev.target.closest(".cq-ov").remove(); abrirPlanes(); } }, me.plan === "gratis" ? "Elegir plan y pagar" : "Cambiar de plan"));
    if (me.plan === "neg") hijos.push(el("button", { class: "cq-b sec", type: "button", onclick: (ev) => { ev.target.closest(".cq-ov").remove(); abrirLector(); } }, "Conectar lector del live"));
    hijos.push(el("button", { class: "cq-b sec", type: "button", onclick: instalar }, "Instalar en este celular"));
    if (me.admin) hijos.push(el("button", { class: "cq-b sec", type: "button", onclick: () => { location.href = "/admin"; } }, "Panel del dueño"));
    if (leerRespaldo()) hijos.push(el("button", { class: "cq-b sec", type: "button", onclick: bajarRespaldo }, "Descargar mi copia guardada"));
    hijos.push(el("button", { class: "cq-b sec", type: "button", onclick: () => { location.href = "/app"; } }, "Cambiar mi contraseña (en el cotizador › Cuenta)"));
    // al salir, los datos del negocio se borran de este aparato al instante, aunque no haya señal
    hijos.push(el("button", { class: "cq-b sec", type: "button", onclick: async () => { pausa = true; borrarLocal(); await api("/logout", { method: "POST" }).catch(() => {}); location.reload(); } }, "Salir de mi cuenta"));
    modal(...hijos);
  }
  async function instalar() {
    if (promptInstalar) { promptInstalar.prompt(); promptInstalar = null; return; }
    const ios = /iphone|ipad/i.test(navigator.userAgent);
    modal(el("h2", { text: "Instalar Cuantito" }), el("p", { text: ios ? "En Safari toca el botón Compartir (el cuadrito con flecha) y luego «Agregar a inicio»." : "En Chrome toca los 3 puntitos de arriba a la derecha y luego «Instalar app» o «Agregar a la pantalla principal»." }),
      el("p", { text: "Queda con su ícono como cualquier app y se abre sin la barra del navegador." }));
  }
  async function abrirLector() {
    let t; try { t = (await api("/live/token", { method: "POST" })).token; } catch (e) { aviso(e.message); return; }
    const codigo = location.origin + "#" + t;
    modal(el("h2", { text: "Lector del live de TikTok" }),
      el("p", { text: "1. En tu compu, instala la extensión «Cuantito Live» en Brave o Chrome." }),
      el("p", { text: "2. Toca el ícono de la extensión y pega este código:" }), el("div", { class: "cq-code", text: codigo }),
      el("button", { class: "cq-b sec", type: "button", onclick: () => navigator.clipboard.writeText(codigo).then(() => aviso("Código copiado")) }, "Copiar código"),
      el("p", { text: "3. Abre tu live en tiktok.com con la cuenta que va a mirar. Los «mío» aparecen en Live › TikTok LIVE para que los apartes con un toque." }),
      el("p", { text: "Si generas un código nuevo, el anterior deja de funcionar." }));
  }
  let barra = null, guardado = "", barraTxt = "", barraHasta = 0;
  function estadoGuardado(s) { guardado = s; pintarBarra(); }
  function pintarBarra() {
    if (!document.body) { document.addEventListener("DOMContentLoaded", pintarBarra, { once: true }); return; }
    if (barra) barra.remove(); barra = null;
    const me = C.me;
    if (!me) {
      if (!C.listo) return;
      barra = el("div", { class: "cq-bar" }, el("span", { text: "¿Ya tienes cuenta?" }), el("button", { type: "button", onclick: () => abrirLogin() }, "Entrar"));
    } else {
      let txt = me.plan === "gratis" ? `Gratis: ${Math.max(0, me.limite - me.usadas)} de ${me.limite} esta semana` : `${me.planNombre} · ${me.dias} días`;
      if (C.pend) txt = "Pago en revisión";
      if (guardado === "error") txt = "Sin conexión: tus cambios no se guardaron en la nube todavía";
      if (guardado === "plan") txt = "Tu plan no guarda en la nube";
      const pagar = !C.pend && (me.plan === "gratis" || me.dias <= 3);
      barra = el("div", { class: "cq-bar" }, el("span", { text: txt }),
        pagar ? el("button", { type: "button", onclick: () => abrirPlanes() }, "Pagar") : null,
        el("button", { class: "g", type: "button", onclick: abrirCuenta }, "Cuenta"));
      // se ve 5 segundos y se va sola (si no la tocas); tu plan y tu cuenta siguen en el menú ☰. Los avisos de error se quedan.
      // Al volver a pintarla (cada vez que se guarda algo) no vuelve a aparecer: solo si cambia lo que dice.
      if (guardado !== "error") {
        if (txt !== barraTxt) { barraTxt = txt; barraHasta = Date.now() + 5000; }
        const bb = barra, quedan = barraHasta - Date.now();
        if (quedan <= 0) bb.classList.add("cq-fuera");
        else { let t = setTimeout(() => bb.classList.add("cq-fuera"), quedan); bb.addEventListener("pointerdown", () => { clearTimeout(t); barraHasta = Date.now() + 8000; t = setTimeout(() => bb.classList.add("cq-fuera"), 8000); }); }
      } else barraTxt = "";
      if (!pagar && !promptInstalar && me.activo && guardado !== "error") barra.style.opacity = ".92";
    }
    document.body.append(barra);
  }


  /* ---------- inicio simple: fondo, menú a la izquierda y cámara abajo ---------- */
  const SVG = {
    menu: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M4 7h16M4 12h16M4 17h16"/></svg>',
    cam: '<svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 8h3l2-3h6l2 3h3a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z"/><circle cx="12" cy="13" r="3.6"/></svg>',
  };
  const ico = (k) => { const s = document.createElement("span"); s.innerHTML = SVG[k]; s.style.display = "grid"; return s; };
  let home = null;
  function cerrarInicio() { if (home) home.remove(); home = null; document.body.classList.remove("cq-en-home"); pintarBarra(); }
  function irA(v) { cerrarInicio(); if (location.hash.slice(1) === v) window.dispatchEvent(new HashChangeEvent("hashchange")); else location.hash = v; window.scrollTo(0, 0); }
  function secciones() {
    const me = C.me, plan = me.plan;
    const oculta = { neg: [], emp: ["live", "equipo"] }[plan] || ["inventario", "live", "equipo"]; // módulos según plan (manual: Business y Live solo en planes altos)
    return [["cotizar", "Cotizar"], ["inventario", "Mi inventario y catálogo"], ["live", "Vender en live"], ["equipo", "Mi equipo"]].filter(([k]) => !oculta.includes(k));
  }
  function abrirMenu() {
    const me = C.me;
    const it = (t, fn) => el("button", { type: "button", onclick: () => { dr.remove(); fn(); } }, t);
    const nav = el("nav", { "aria-label": "Menú" }, el("h3", { text: me.negocio }), el("small", { text: `${me.planNombre}${me.plan === "gratis" ? ` · ${Math.max(0, me.limite - me.usadas)} de ${me.limite} esta semana` : ` · ${me.dias} día${me.dias === 1 ? "" : "s"}`}` }),
      it("Cotizar con foto (rápida)", () => { cerrarInicio(); if (window.cqRapida) window.cqRapida(); else irA("cotizar"); }),
      ...secciones().map(([k, t]) => it(t, () => irA(k))),
      it("Historial de cotizaciones", () => { cerrarInicio(); if (window.cqHistorial) window.cqHistorial(); else irA("cotizar"); }),
      it("Cotizador sencillo (/app)", () => { location.href = "/app?sencillo"; }), el("hr"),
      it(me.plan === "gratis" ? "Elegir plan y pagar" : "Cambiar de plan", () => { cerrarInicio(); abrirPlanes(); }),
      it("Mi cuenta", () => { cerrarInicio(); abrirCuenta(); }),
      ...(me.admin ? [it("Panel del dueño", () => { location.href = "/admin"; })] : []));
    const dr = el("div", { class: "cq-dr", onclick: (e) => { if (e.target === dr) dr.remove(); } }, nav);
    document.body.append(dr);
    const b = nav.querySelector("button"); if (b) b.focus();
  }
  function abrirInicio() {
    if (!document.body) { document.addEventListener("DOMContentLoaded", abrirInicio, { once: true }); return; }
    if (home) home.remove();
    const me = C.me, nombre = String(me.negocio).split(/\s+/)[0];
    const quedan = Math.max(0, me.limite - me.usadas);
    // la foto desde aquí es la cotización rápida: sacas la foto y se cotiza sola
    const foto = (cual) => { cerrarInicio(); if (window.cqRapida) { window.cqRapida(); return; } location.hash = "cotizar"; const i = document.getElementById(cual); if (i) i.click(); };
    home = el("section", { class: "cq-home", "aria-label": "Inicio" },
      el("div", { class: "cq-home-top" }, el("button", { class: "cq-ic", type: "button", "aria-label": "Abrir menú", onclick: abrirMenu }, ico("menu")), el("span", { class: "cq-logo", text: "CUANTITO" })),
      el("div", { class: "cq-home-mid" }, el("h1", { text: `Hola, ${nombre}` }), el("p", { text: "Sácale una foto a lo que quieres cotizar y Cuantito te dice su precio justo." }),
        el("span", { class: "cq-chip", text: me.activo ? `${me.planNombre} · te quedan ${quedan} cotizaciones` : "Tu plan venció · toca el menú para pagar" })),
      el("div", { class: "cq-home-bot" },
        el("button", { class: "cq-cam", type: "button", "aria-label": "Tomar foto para cotizar", onclick: () => foto("inCam") }, ico("cam")),
        el("b", { text: "Tomar foto" }),
        el("button", { class: "cq-gal", type: "button", onclick: () => foto("inGal") }, "o elegir de la galería")));
    document.body.append(home); document.body.classList.add("cq-en-home");
  }
  // la barra de abajo (Inicio, Cotizar, Inventario, +, Live…) se ve también en la pantalla de inicio: al tocarla, la pantalla se cierra
  document.addEventListener("click", (e) => { if (home && e.target.closest && e.target.closest("#nav")) cerrarInicio(); }, true);

  /* ---------- comentarios del live que manda la extensión ---------- */
  let desde = 0;
  window.__ttQ = window.__ttQ || [];
  async function leerLive() {
    if (document.hidden || !C.me) return;
    let on = false; on = !!(window.__TT && window.__TT.on);
    if (!on) { desde = 0; return; }
    try {
      const r = await api("/live/feed" + (desde ? "?since=" + desde : ""));
      if (!desde) { desde = r.items.length ? r.items[0].id : 0.5; return; } // al conectar, solo lo nuevo
      r.items.forEach((i) => { desde = Math.max(desde, i.id); window.__ttQ.push([i.autor, i.texto]); });
    } catch (e) {}
  }

  /* ---------- app instalable ---------- */
  if ("serviceWorker" in navigator) window.addEventListener("load", () => navigator.serviceWorker.register("/sw.js").catch(() => {}));
  arrancar();
})();
