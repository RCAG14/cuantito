// Banco de comparación motor 1.1 (anterior) vs 1.2 (nuevo) con la IA SIMULADA y tiempos simulados (MOCK_LATENCIA=1).
// Sirve para ver la FORMA de cada motor (qué va en serie y qué en paralelo, cuándo sale el primer precio, cuántas búsquedas
// y cuánto cuesta según los precios públicos). No mide la precisión real: eso se hace en el panel con «Comparar motores».
// Se corre con: bash tests/banco-motores.sh
import { servidor, JPG } from "./ayuda.mjs";
const A = servidor("http://127.0.0.1:8788", process.env.PERSIST);
const esperar = (ms) => new Promise((ok) => setTimeout(ok, ms));
const ESC = [["Producto nuevo (fuentes suficientes)", "taladro normal"], ["Producto complejo (1 sola fuente: segunda vuelta)", "POCAS taladro"], ["Fuentes contradictorias (segunda vuelta)", "CONTRA taladro"]];
const filas = [];
async function medir(motor, nombre, notas, imgs) {
  const x = await A.cuenta(); await A.darPlan(x.me.cuenta, "personal");
  const id = "banco-" + motor.replace(".", "") + "-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const t0 = Date.now(); let pre = null, fin = null;
  const p = x.c("/cotizar", { m: "POST", b: { request_id: id, images: imgs || [], params: { notas, ciudad: "Oruro", tc: 12.5 } }, h: { "x-prueba-motor": motor } }).then((r) => { fin = Date.now() - t0; return r; });
  while (!fin) { await esperar(250); if (!pre) { const e = (await x.c("/cotizar/estado?id=" + id)).j; if (e.prelim) pre = Date.now() - t0; } }
  const r = await p, j = r.j.text ? JSON.parse(r.j.text) : {};
  const c = A.sql(`SELECT usd, busquedas, version, tiempos FROM cotizaciones WHERE uid='${x.me.cuenta}' ORDER BY ts DESC LIMIT 1`)[0] || {};
  filas.push({ escenario: nombre, motor, "1.er precio (s)": ((pre || fin) / 1000).toFixed(1), "final (s)": (fin / 1000).toFixed(1), "búsquedas": c.busquedas, "costo US$": Number(c.usd || 0).toFixed(3), nivel: j.nivel || r.j.codigo, fuentes: (j.fuentes || []).length, version: c.version });
}
for (const [nombre, notas] of ESC) for (const m of ["1.1", "1.2"]) await medir(m, nombre, notas);
// producto conocido: la primera vez se investiga y queda en el catálogo; la segunda sale del catálogo
for (const m of ["1.1", "1.2"]) { A.sql("DELETE FROM catalogo"); await medir(m, "(se guarda en el catálogo)", "", [JPG]); await medir(m, "Producto conocido (catálogo)", "", [JPG]); }
console.table(filas.filter((f) => !f.escenario.startsWith("(")));
console.log(JSON.stringify(filas));
process.exit(0);
