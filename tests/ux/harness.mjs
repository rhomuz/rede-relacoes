// Arranca a app (pasta web/) com Supabase e IA falsos, num telemóvel Android emulado.
import { createRequire } from "node:module";
const { chromium, devices } = createRequire(import.meta.url)("playwright");
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { SEMENTE, semearNoNavegador } from "./rede-semente.js";
import { sementeGrande } from "./rede-grande.js";
import { FIXTURES } from "./casos.js";

const aqui = path.dirname(fileURLToPath(import.meta.url));
const WEB = path.resolve(aqui, process.env.WEB_DIR ?? "../../web");
const TIPOS = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".webmanifest": "application/json", ".svg": "image/svg+xml" };

/** Por omissão a rede tem ~1000 pessoas (rede-grande.js); `pequena: true` usa só as 30 entidades dos casos. */
export async function arrancar({ semear = true, larg, pequena = false } = {}) {
  const srv = http.createServer((req, res) => {
    let p = decodeURIComponent(new URL(req.url, "http://x").pathname);
    if (p.endsWith("/")) p += "index.html";
    const f = path.join(WEB, p);
    if (!f.startsWith(WEB) || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { "content-type": TIPOS[path.extname(f)] ?? "application/octet-stream" });
    fs.createReadStream(f).pipe(res);
  });
  await new Promise((r) => srv.listen(0, r));
  const url = `http://localhost:${srv.address().port}/`;
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ ...devices["Pixel 7"], locale: "pt-PT", serviceWorkers: "block", ...(larg ? { deviceScaleFactor: larg } : {}) });
  const mock = fs.readFileSync(path.join(aqui, "mock-supabase.js"), "utf8");
  await ctx.route(/esm\.sh\/@supabase\/supabase-js/, (r) => r.fulfill({ contentType: "text/javascript", body: mock }));
  await ctx.addInitScript(({ fx }) => { window.__FIXTURES = fx; }, { fx: FIXTURES });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => console.log("ERRO PÁGINA:", e.message));
  page.on("dialog", (d) => d.accept());
  if (semear) {
    await page.goto(url + "#vazio");
    await page.evaluate(`(${semearNoNavegador.toString()})(${JSON.stringify(pequena ? SEMENTE : sementeGrande())})`);
  }
  await page.goto(url);
  await page.waitForTimeout(400);
  return { page, ctx, browser, url, fechar: async () => { await browser.close(); srv.close(); } };
}
