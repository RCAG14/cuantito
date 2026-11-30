/* Captura local del frente y la etiqueta. Las fotos solo salen al confirmar la búsqueda. */
(() => {
  const nombres = ["Frente", "Etiqueta / información"];
  const nodo = (tag, texto, clase) => {
    const el = document.createElement(tag);
    if (texto) el.textContent = texto;
    if (clase) el.className = clase;
    return el;
  };
  async function preparar(file) {
    if (file.size > 30e6) throw new Error("La imagen es demasiado grande.");
    const url = URL.createObjectURL(file);
    try {
      const imagen = new Image();
      imagen.src = url;
      await imagen.decode();
      const escala = Math.min(1, 1600 / Math.max(imagen.naturalWidth, imagen.naturalHeight));
      const lienzo = document.createElement("canvas");
      lienzo.width = Math.max(1, Math.round(imagen.naturalWidth * escala));
      lienzo.height = Math.max(1, Math.round(imagen.naturalHeight * escala));
      lienzo.getContext("2d").drawImage(imagen, 0, 0, lienzo.width, lienzo.height);
      const datos = lienzo.toDataURL("image/jpeg", 0.85);
      if (!datos.startsWith("data:image/jpeg;")) throw new Error("No pude preparar la foto.");
      return datos;
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  function crear(raiz, { cambio = () => {}, buscar, cancelar, haptic = () => {} } = {}) {
    const fotos = [null, null];
    let lado = 0, paso = "captura", pendiente = "", edicion = false, version = 0;
    const titulo = nodo("h2", "", "cq-guia-titulo");
    titulo.tabIndex = -1;
    const texto = nodo("p", "", "cq-guia-texto");
    const marco = nodo("div", "", "cq-guia-marco");
    marco.setAttribute("aria-hidden", "true");
    const caja = nodo("div", "", "cq-guia-caja");
    const frente = nodo("div", "", "cq-guia-cara cq-guia-frente");
    frente.innerHTML = '<svg viewBox="0 0 90 90" focusable="false"><rect x="27" y="11" width="36" height="68" rx="9" fill="none" stroke="currentColor" stroke-width="4"/><circle cx="45" cy="35" r="9" fill="none" stroke="currentColor" stroke-width="3"/><path d="M36 61h18" stroke="currentColor" stroke-width="3" stroke-linecap="round"/></svg>';
    const reverso = nodo("div", "", "cq-guia-cara cq-guia-reverso");
    reverso.append(nodo("span", "MODELO", "cq-guia-etiqueta"));
    caja.append(frente, reverso);
    marco.append(caja);
    const cuerpo = nodo("div");
    const acciones = nodo("div", "", "cq-guia-acciones");
    const error = nodo("p", "", "cq-guia-error");
    error.setAttribute("role", "alert");
    const camara = nodo("input"), galeria = nodo("input");
    for (const entrada of [camara, galeria]) {
      entrada.type = "file";
      entrada.accept = "image/*";
      entrada.hidden = true;
    }
    camara.setAttribute("capture", "environment");
    camara.dataset.guia = "camara";
    galeria.dataset.guia = "galeria";
    raiz.classList.add("cq-guia");
    raiz.replaceChildren(titulo, texto, marco, cuerpo, acciones, error, camara, galeria);

    function boton(text, fn, primario = false) {
      const el = nodo("button", text, "btn " + (primario ? "btn-primary" : "btn-ghost"));
      el.type = "button";
      el.addEventListener("click", fn);
      return el;
    }
    function imagen(src, alt) {
      const el = nodo("img");
      el.src = src;
      el.alt = alt;
      return el;
    }
    function abrir(i, editar) {
      lado = i;
      edicion = editar;
      paso = "captura";
      pintar(true);
    }
    function volver() {
      version++;
      pendiente = "";
      if (edicion && fotos.every(Boolean)) {
        edicion = false;
        paso = "confirmar";
        pintar(true);
      } else if (cancelar) {
        limpiar();
        cancelar();
      } else {
        limpiar(true);
      }
    }
    function limpiar(foco = false) {
      version++;
      fotos.fill(null);
      lado = 0;
      paso = "captura";
      pendiente = "";
      edicion = false;
      pintar(foco);
    }
    function pintar(foco = false) {
      error.textContent = "";
      marco.hidden = !["captura", "giro"].includes(paso);
      marco.classList.toggle("cq-guia-giro", paso === "giro");
      marco.classList.toggle("cq-guia-dorso", lado === 1 || paso === "giro");
      cuerpo.replaceChildren();
      acciones.replaceChildren();
      if (paso === "captura") {
        titulo.textContent = lado ? "Fotografía la etiqueta" : "Fotografía el frente";
        texto.textContent = lado
          ? "Acércate, enfoca las letras y evita reflejos. Si no hay etiqueta, usa otra cara o la caja. Sin información visible, la estimación puede ser menos precisa."
          : "Muestra el producto completo dentro del marco, con buena luz.";
        acciones.append(boton("Tomar foto", () => camara.click(), true), boton("Galería", () => galeria.click()));
      } else if (paso === "revisar") {
        titulo.textContent = "Revisa la foto";
        texto.textContent = lado ? "Comprueba que las letras se lean bien." : "Comprueba que se vea el producto completo.";
        cuerpo.append(imagen(pendiente, nombres[lado]));
        acciones.append(boton("Usar esta foto", () => {
          fotos[lado] = pendiente;
          pendiente = "";
          haptic();
          if (fotos.every(Boolean)) { paso = "confirmar"; edicion = false; }
          else paso = "giro";
          pintar(true);
        }, true), boton("Repetir foto", () => abrir(lado, edicion)));
      } else if (paso === "giro") {
        titulo.textContent = "Dale la vuelta";
        texto.textContent = "Busca la marca y el modelo en la parte de atrás, abajo o en la caja.";
        acciones.append(boton("Continuar", () => abrir(1, false), true));
      } else {
        titulo.textContent = "Confirma las dos fotos";
        texto.textContent = "Revisa que sean del mismo producto.";
        const par = nodo("div", "", "cq-guia-par");
        fotos.forEach((src, i) => {
          const fig = nodo("figure"), repetir = boton("Repetir", () => abrir(i, true));
          repetir.setAttribute("aria-label", "Repetir " + nombres[i]);
          fig.append(imagen(src, nombres[i]), nodo("figcaption", nombres[i]), repetir);
          par.append(fig);
        });
        cuerpo.append(par);
        if (buscar) acciones.append(boton("Buscar precio", () => buscar(fotos.slice()), true));
      }
      acciones.append(boton(edicion ? "Volver" : "Cancelar captura", volver));
      cambio(paso === "confirmar" ? fotos.slice() : []);
      if (foco) titulo.focus();
    }
    for (const entrada of [camara, galeria]) entrada.addEventListener("change", async () => {
      const archivo = entrada.files[0];
      entrada.value = "";
      if (!archivo || paso !== "captura") return;
      const v = ++version;
      try {
        const datos = await preparar(archivo);
        if (v !== version) return;
        if (datos === fotos[1 - lado]) throw new Error("Usa una foto distinta del mismo producto.");
        pendiente = datos;
        paso = "revisar";
        pintar(true);
      } catch (e) {
        if (v === version) error.textContent = e.message || "No pude leer esa imagen.";
      }
    });
    pintar();
    return { limpiar };
  }

  function aviso(d) {
    if (!["imagen_ilegible", "imagen_incompatible"].includes(d?.causa)) return "";
    const inicio = d.causa === "imagen_incompatible" ? "Las imágenes parecen mostrar productos distintos." : "No pudimos leer la información del producto.";
    const cargo = d.cobrada
      ? d.sinDescuentoRestantes === 0 && d.erroresImagen > 2 && !d.meGratis
        ? "Se descontó 1 cotización por un error de imagen. Revisa la guía antes de volver a intentar."
        : "Se descontó 1 de tus 3 cotizaciones semanales."
      : d.sinDescuentoRestantes === 1
        ? "Te queda 1 intento sin descuento esta semana."
        : "Usaste los 2 intentos sin descuento. El siguiente error de imagen descontará una cotización.";
    return inicio + " " + cargo + " Saldo: " + d.saldo + ".";
  }
  window.CQCaptura = { crear, aviso };
})();
