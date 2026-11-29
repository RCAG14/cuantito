// IA simulada para las pruebas: imita la API de mensajes de Anthropic sin gastar saldo.
// El escenario se elige con una palabra en las notas del producto:
//   FALLA     -> texto sin JSON (error de formato)
//   SINPRECIO -> JSON sin ningún precio útil (debe salir no_cotizable y no descontarse)
//   RARO      -> JSON con textos enormes, HTML, números negativos y rangos al revés (debe limpiarse)
//   LENTO     -> tarda 4 segundos
//   ERROR500  -> la API responde 500
//   CARO      -> la búsqueda gasta muchísimo (más de 100 mil tokens: tarifa larga), más que la reserva
//   CORTE     -> se corta la conexión sin responder (no se sabe cuánto costó)
//   POCAS     -> la primera vuelta trae 1 sola fuente: debe ampliarse; la segunda vuelta trae fuentes locales e internacionales
//   CONTRA    -> la primera vuelta trae el mismo modelo a 40 y a 400 EUR: debe ampliarse para decidir
//   NADA      -> precios sin ninguna fuente verificable: no se da precio (no_cotizable), ni en la segunda vuelta
// La segunda vuelta (presupuesto escalonado) se reconoce porque la pregunta dice «segunda vuelta».
// También imita la verificación de Turnstile (anti-robots):
//   token «ok-signup» = válido · «otro-host» = resuelto en otro sitio · «otra-accion» = resuelto para otra acción · otro = inválido
//   (sin palabra) -> cotización normal, nivel «alta» (el servidor debe bajarla si no hay fuente local)
import http from "node:http";
const PUERTO = Number(process.env.PUERTO_MOCK || 8799);
let llamadas = 0;
const normal = {
  producto: "Taladro", marca: "Parkside", modelo: "PABS 20-Li E6", categoria: "Herramientas", confianza: 92, nivel: "alta",
  origen: { pais: "Alemania", tienda: "Lidl", razon: "Marca de Lidl", moneda: "EUR", min: 40, max: 45, usd_min: 40, usd_max: 45 },
  precio_nuevo_bs: { min: 600, max: 700, tipico: 650 }, similares_bs: { min: 300, tipico: 400, max: 500 }, marketplace_bs: { min: 0, tipico: 0, max: 0 },
  beneficios: ["Marca de Lidl"], comparacion: "Vale más que uno genérico.",
  fuentes: [{ url: "https://lidl.de/x", tienda: "Lidl", precio: 40, moneda: "EUR", tipo: "internacional", exacto: true }, { url: "https://amazon.de/z", tienda: "Amazon.de", precio: 42, moneda: "EUR", tipo: "internacional", exacto: true },
    { url: "https://tienda.com.bo/parecido", tienda: "Tienda BO", precio: 350, moneda: "BOB", tipo: "parecido", exacto: false }, { url: "https://inventada.com/y", tienda: "Inventada", precio: 1, moneda: "USD", tipo: "local", exacto: true }],
  busqueda: "taladro parkside", titulo: "Taladro Parkside", descripcion: "Taladro", alerta: "",
};
const raro = {
  ...normal, producto: "<script>alert(1)</script>" + "X".repeat(5000), confianza: 9999, nivel: "inventado",
  precio_nuevo_bs: { min: 900, max: 100, tipico: -5 }, similares_bs: { min: "abc", max: Infinity }, beneficios: Array(50).fill("Beneficio muy largo ".repeat(20)),
  fuentes: [{ url: "javascript:alert(1)", tienda: "x" }, { url: "https://lidl.de/x", tienda: "Lidl", precio: -3 }],
};
http.createServer((q, r) => {
  let b = ""; q.on("data", (c) => (b += c)); q.on("end", async () => {
    if (q.url === "/turnstile/v0/siteverify") {
      const f = new URLSearchParams(b.includes("Content-Disposition") ? "" : b);
      const tok = f.get("response") || (b.match(/name="response"\r\n\r\n([^\r]*)/) || [])[1] || "";
      const sec = f.get("secret") || (b.match(/name="secret"\r\n\r\n([^\r]*)/) || [])[1] || "";
      const d = sec !== "secreto-turnstile-prueba" ? { success: false } : tok === "ok-signup" ? { success: true, hostname: "127.0.0.1", action: "signup" }
        : tok === "otro-host" ? { success: true, hostname: "sitio-falso.example", action: "signup" } : tok === "otra-accion" ? { success: true, hostname: "127.0.0.1", action: "login" } : { success: false };
      r.setHeader("content-type", "application/json"); r.end(JSON.stringify(d)); return;
    }
    llamadas++;
    const j = JSON.parse(b || "{}"), completa = !!j.tools;
    const esc = ["FALLA", "SINPRECIO", "RARO", "LENTO", "ERROR500", "CARO", "CORTE", "POCAS", "CONTRA", "NADA"].find((k) => b.includes(k)) || "";
    const segunda = b.includes("segunda vuelta");
    if (q.url === "/llamadas") { r.end(String(llamadas)); return; }
    if (esc === "LENTO") await new Promise((ok) => setTimeout(ok, 4000));
    if (esc === "CORTE") { q.socket.destroy(); return; }
    if (esc === "ERROR500") { r.statusCode = 500; r.end('{"type":"error"}'); return; }
    let txt;
    if (!completa) txt = JSON.stringify({ marca: "Parkside", modelo: "PABS 20-Li E6", producto: "Taladro", seguro: true });
    else if (esc === "FALLA") txt = "no encontré nada";
    else if (esc === "SINPRECIO") txt = JSON.stringify({ ...normal, precio_nuevo_bs: {}, similares_bs: {}, marketplace_bs: {}, puesto_en_bolivia_bs: {}, origen: {} });
    else if (esc === "RARO") txt = JSON.stringify(raro);
    else if (esc === "POCAS" && !segunda) txt = JSON.stringify({ ...normal, fuentes: [normal.fuentes[0]] });
    else if (esc === "POCAS") txt = JSON.stringify({ ...normal, nivel: "alta", fuentes: [...normal.fuentes, { url: "https://tienda.com.bo/mismo", tienda: "Tienda BO", precio: 640, moneda: "BOB", tipo: "local", exacto: true }] });
    else if (esc === "CONTRA" && !segunda) txt = JSON.stringify({ ...normal, fuentes: [normal.fuentes[0], { ...normal.fuentes[1], precio: 400 }, normal.fuentes[2]] });
    else if (esc === "NADA") txt = JSON.stringify({ ...normal, fuentes: [] });
    else txt = JSON.stringify(normal);
    const content = completa
      ? [{ type: "server_tool_use", id: "s1", name: "web_search", input: { query: "x" } }, { type: "web_search_tool_result", tool_use_id: "s1", content: ["https://lidl.de/x", "https://amazon.de/z", "https://tienda.com.bo/parecido", ...(segunda ? ["https://tienda.com.bo/mismo"] : [])].map((url) => ({ type: "web_search_result", url, title: "x" })) }, { type: "text", text: txt }]
      : [{ type: "text", text: txt }];
    r.setHeader("content-type", "application/json");
    r.end(JSON.stringify({ content, stop_reason: "end_turn", usage: { input_tokens: esc === "CARO" && completa ? 300000 : 20000, output_tokens: esc === "CARO" && completa ? 10000 : 2000, server_tool_use: { web_search_requests: completa ? (segunda ? 4 : 2) : 0 } } }));
  });
}).listen(PUERTO, "127.0.0.1", () => console.log("IA simulada en el puerto " + PUERTO));
