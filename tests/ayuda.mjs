// Ayudas compartidas por las pruebas de la API (ver correr.sh). Nunca usan la IA real ni la base de producción.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import zlib from "node:zlib";
import crypto from "node:crypto";

export const CODIGO = "codigo-de-prueba-local-123";
export const CLAVE_DUENO = "clave-del-dueno-1";
export const uniq = () => Math.random().toString(36).slice(2, 9);
let telN = 70000000 + Math.floor(Math.random() * 900000);
export const tel = () => String(telN++);
export const dia = (t = Date.now()) => new Date(t - 4 * 36e5).toISOString().slice(0, 10);

// Imágenes REALES (bien formadas) para los comprobantes: PNG con su IHDR, datos comprimidos y cierre IEND.
const CRC = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (b) => { let c = 0xffffffff; for (const x of b) c = CRC[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const trozo = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc32(td)); return Buffer.concat([l, td, c]); };
export function png(ancho = 240, alto = 240) {
  const ih = Buffer.alloc(13); ih.writeUInt32BE(ancho, 0); ih.writeUInt32BE(alto, 4); ih[8] = 8; ih[9] = 2;
  const fila = Buffer.alloc(1 + ancho * 3, 90); const crudo = Buffer.concat(Array.from({ length: alto }, () => { const f = Buffer.from(fila); f[0] = 0; return f; }));
  return Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), trozo("IHDR", ih), trozo("IDAT", zlib.deflateSync(crudo)), trozo("IEND", Buffer.alloc(0))]);
}
export const PNG_BYTES = png();
// JPEG mínimo pero bien formado (SOI, SOF0 con medidas, SOS, datos, EOI) para las fotos del cotizador
export function jpeg(ancho = 240, alto = 240) {
  const sof = Buffer.from([0xff, 0xc0, 0, 11, 8, alto >> 8, alto & 255, ancho >> 8, ancho & 255, 1, 1, 0x11, 0]);
  const sos = Buffer.from([0xff, 0xda, 0, 8, 1, 1, 0, 0, 0x3f, 0]);
  return Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]), sof, sos, Buffer.alloc(60, 7), Buffer.from([0xff, 0xd9])]);
}
export const PAR_FOTOS = [jpeg(), jpeg(260, 240)].map((b) => "data:image/jpeg;base64," + b.toString("base64"));
export const JPG = "data:image/jpeg;base64," + jpeg().toString("base64");

// Código de 6 números de una app de autenticación (TOTP, RFC 6238), para probar la verificación en 2 pasos
export function totp(secreto, t = Date.now()) {
  const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"; let bits = 0, v = 0; const out = [];
  for (const c of secreto.toUpperCase().replace(/[^A-Z2-7]/g, "")) { v = (v << 5) | B32.indexOf(c); bits += 5; if (bits >= 8) { out.push((v >>> (bits - 8)) & 255); bits -= 8; } }
  const m = Buffer.alloc(8); m.writeBigUInt64BE(BigInt(Math.floor(t / 30000)));
  const h = crypto.createHmac("sha1", Buffer.from(out)).update(m).digest(), o = h[19] & 15;
  return String((((h[o] & 127) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3]) % 1e6).padStart(6, "0");
}

// Un «servidor» de pruebas: su dirección y su carpeta de base local
export function servidor(BASE, PERSIST) {
  const B = BASE + "/api";
  let ipN = crypto.randomInt(10_000, 55_000);
  // Cliente con su propia cookie y su propia IP simulada
  function cli(ip = "10." + (BASE.endsWith("8787") ? 2 : 1) + "." + Math.floor(++ipN / 250) + "." + (ipN % 250)) {
    let ck = "";
    const f = async (path, o = {}) => {
      const h = { "cf-connecting-ip": ip, origin: o.origin === undefined ? BASE : o.origin, ...(o.h || {}) };
      if (o.origin === null) delete h.origin;
      let body = o.raw;
      if (o.b !== undefined) { h["content-type"] = "application/json"; body = JSON.stringify(o.b); }
      if (ck) h.cookie = ck;
      const r = await fetch(B + path, { method: o.m || "GET", headers: h, body });
      const sc = r.headers.get("set-cookie"); if (sc) ck = sc.split(";")[0];
      let j; try { j = await r.json(); } catch (e) { j = {}; }
      return { s: r.status, j };
    };
    f.cookie = () => ck; f.ponerCookie = (c) => { ck = c; };
    return f;
  }
  function sql(q) { // ejecuta SQL en la base LOCAL de pruebas (para simular el paso del tiempo o datos viejos)
    if (!PERSIST) throw new Error("Falta PERSIST");
    const r = execFileSync(process.execPath, ["node_modules/wrangler/bin/wrangler.js", "d1", "execute", "cuantito", "--local", "--persist-to", PERSIST, "--command", q, "--json"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    return JSON.parse(r)[0].results;
  }
  async function cuenta(tipo = "personal", extra = {}) {
    const c = cli(), wa = extra.wa || tel();
    const r = await c("/signup", { m: "POST", b: { tipo, negocio: "Prueba " + uniq(), email: uniq() + "@gmail.com", wa, pass: "clave-segura-123", ...extra } });
    assert.equal(r.s, 200, "alta: " + JSON.stringify(r.j));
    return { c, me: r.j.me, wa };
  }
  let duenoC = null;
  async function dueno(extra = {}) {
    if (duenoC) return duenoC;
    const c = cli("10.9.9." + (BASE.endsWith("8787") ? 8 : 9));
    let r = await c("/signup", { m: "POST", b: { tipo: "negocio", negocio: "Dueño", email: "dueno" + uniq() + "@gmail.com", wa: "64047012", pass: CLAVE_DUENO, codigo: CODIGO, ...extra } });
    if (r.s !== 200) r = await c("/login", { m: "POST", b: { wa: "64047012", pass: CLAVE_DUENO } });
    assert.equal(r.s, 200, "dueño: " + JSON.stringify(r.j));
    assert.equal(r.j.me.admin, true);
    duenoC = c; return c;
  }
  const confirmar = async () => { const d = await dueno(); assert.equal((await d("/admin/confirmar", { m: "POST", b: { pass: CLAVE_DUENO } })).s, 200); return d; };
  async function darPlan(id, plan, dias = 30) { const d = await confirmar(); const r = await d("/admin/usuario", { m: "POST", b: { id, plan, dias } }); assert.equal(r.s, 200, JSON.stringify(r.j)); }
  async function pagar(c, plan, bytes = PNG_BYTES, h) {
    const fd = new FormData(); fd.append("plan", plan); fd.append("foto", new Blob([bytes], { type: "image/png" }), "c.png");
    return c("/pago", { m: "POST", raw: fd, h });
  }
  // aprobar como lo hace el dueño: banco, número de operación, monto y fecha que ve en SU banco
  const aprobar = (d, id, extra = {}) => d("/admin/pago", { m: "POST", b: { id, accion: "aprobar", banco: "bnb", ref: "OP" + uniq().toUpperCase(), monto: 999, fecha: dia(), ...extra } });
  const cotizar = (c, notas, extra = {}, h) => c("/cotizar", { m: "POST", b: { request_id: "req-" + uniq() + uniq(), images: extra.refina ? [] : PAR_FOTOS, params: { notas }, ...extra }, h });
  return { B, BASE, cli, sql, cuenta, dueno, confirmar, darPlan, pagar, aprobar, cotizar };
}
