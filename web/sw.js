// Service worker mínimo: permite instalar a app e abrir o ecrã de captura sem rede.
// Rede primeiro (para receber sempre a versão nova), cache como recurso.
const CACHE = "rede-v10";
const BASE = ["./", "index.html", "styles.css", "app.js", "config.js", "lib/caminhos.js", "lib/candidatos.js", "lib/mapa.js", "lib/indice.js",
  "manifest.webmanifest", "icons/icon-192.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(BASE)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET") return;
  // Só ficheiros da própria app e a biblioteca do Supabase; nunca dados.
  const daApp = url.origin === location.origin;
  const lib = url.hostname === "esm.sh";
  if (!daApp && !lib) return;
  e.respondWith(
    fetch(e.request)
      .then((r) => {
        if (r.ok) { const copia = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copia)); }
        return r;
      })
      .catch(() => caches.match(e.request).then((r) => r ?? caches.match("index.html"))),
  );
});
