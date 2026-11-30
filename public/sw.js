// Guarda solo las piezas fijas de la app (páginas, estilos, scripts, imágenes) para que abra rápido y sin señal.
// Nunca guarda /api, el panel del dueño, respuestas con error ni nada de otro sitio. Cotizar siempre necesita internet.
const V = "cuantito-v6";
const BASE = ["/", "/app", "/cq.css", "/app.css", "/app.js", "/captura.js", "/captura.css", "/manifest.webmanifest", "/icons/icon-192.png"];
const PAGINAS = new Set(["/", "/app", "/negocio", "/privacidad", "/terminos"]);
const FIJO = /\.(css|js|png|jpg|jpeg|webp|svg|ico|woff2?|webmanifest)$/i;
self.addEventListener("install", (e) => { e.waitUntil(caches.open(V).then((c) => c.addAll(BASE)).then(() => self.skipWaiting())); });
self.addEventListener("activate", (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== V).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener("fetch", (e) => {
  const q = e.request, u = new URL(q.url);
  if (q.method !== "GET" || u.origin !== location.origin || u.pathname.startsWith("/api/") || u.pathname.startsWith("/admin")) return;
  const pagina = q.mode === "navigate" && PAGINAS.has(u.pathname.replace(/\.html$/, "").replace(/\/$/, "") || "/");
  if (!pagina && !FIJO.test(u.pathname)) return; // lo demás va directo a internet, sin guardar
  e.respondWith(fetch(q).then((r) => {
    if (r.ok && r.type === "basic") { const c = r.clone(); caches.open(V).then((ca) => ca.put(q, c)); }
    return r;
  }).catch(() => caches.match(q).then((r) => r || (pagina ? caches.match(u.pathname === "/app" ? "/app" : "/") : Response.error()))));
});
