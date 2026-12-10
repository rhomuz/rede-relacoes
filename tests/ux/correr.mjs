// Corre os 50 casos na app (Supabase e IA falsos), conta toques e verifica o resultado.
// Uso: node tests/ux/correr.mjs [pasta-para-fotos]
import { arrancar } from "./harness.mjs";
import { CASOS } from "./casos.js";
const fotos = process.argv[2];
const { page, ctx, url, fechar } = await arrancar();
let toques = 0;
const tocar = async (sel) => { toques++; await page.locator(sel).first().click(); await page.waitForTimeout(60); };
const escrever = async (sel, txt) => { toques++; await page.locator(sel).first().fill(txt); await page.waitForTimeout(160); };
const db = () => page.evaluate(() => JSON.parse(localStorage.getItem("mock-db")));
const existe = async (nome) => (await db()).entidades.some((e) => e.nome === nome);
const ir = async (hash) => { await page.goto(url + hash); await page.waitForTimeout(250); };
const visivel = async (txt) => (await page.locator("main").innerText()).toLowerCase().includes(txt.toLowerCase());
async function procurar(q) { await ir("#procurar"); await escrever("input[type=search]", q); }
async function abrir(nome) { await procurar(nome); await tocar(`a.linha-item:has-text("${nome}")`); }

const resultados = [];
for (const c of CASOS) {
  toques = 0;
  let ok = false, nota = "";
  try {
    if (c.tipo === "captura" || c.n === 50) {
      if (c.n === 50) { await abrir(c.nome); await tocar("button:has-text('Registar sobre')"); await escrever("textarea", c.texto); }
      else { await ir("#captar"); await escrever("textarea", c.texto); }
      if (c.offline) {
        await ctx.setOffline(true);
        await tocar("button:has-text('Analisar')");
        ok = await visivel("Por analisar"); await ctx.setOffline(false);
        nota = "fica na fila";
      } else {
        await tocar("button:has-text('Analisar')");
        await page.waitForSelector(".barra-fundo button:has-text('Gravar'), .barra-fundo button:has-text('Responde')");
        if (c.resposta) { await tocar(`.chip.escolha:has-text("${c.resposta}")`); await page.waitForTimeout(500); }
        if (await page.locator("button:has-text('Sim, é a mesma')").count()) await tocar("button:has-text('Sim, é a mesma')");
        if (c.corrigir) { await tocar(".linha-item:has-text('madrinha')"); await tocar(".folha button:has-text('Passado')"); await tocar(".folha button:has-text('Feito')"); }
        if (c.tirar) { await tocar(`.linha-item:has(.avatar):has-text("${c.tirar}")`); await tocar(".folha button:has-text('Não registar')"); }
        if (c.renomear) { await tocar(`.linha-item:has-text("${c.renomear[0]}") >> nth=-1`); await escrever(".folha input >> nth=0", c.renomear[1]); await tocar(".folha button:has-text('Feito')"); }
        if (fotos && [8, 10, 16].includes(c.n)) await page.screenshot({ path: `${fotos}/caso${c.n}.png`, fullPage: true });
        await tocar(".barra-fundo button:has-text('Gravar')");
        await page.waitForTimeout(400);
        const d = await db();
        const nomes = c.proposta.entidades.filter((e) => e.nome !== c.tirar).map((e) => c.renomear?.[0] === e.nome ? c.renomear[1] : e.nome);
        const faltam = nomes.filter((n) => !d.entidades.some((e) => e.nome === n));
        ok = faltam.length === 0 && (!c.tirar || !d.entidades.some((e) => e.nome === c.tirar));
        if (c.n === 4) ok = ok && !d.entidades.some((e) => e.nome === "CEO da Solar Norte");
        if (c.n === 10) ok = ok && d.entidades.filter((e) => e.nome === "Bruno Costa").length === 1;
        if (c.corrigir) ok = ok && d.relacoes.some((r) => r.tipo.startsWith("madrinha") && r.tempo === "passado");
        nota = faltam.length ? "faltam " + faltam.join(", ") : `${d.entidades.length - 1} entidades`;
      }
    } else if (c.tipo === "pesquisa") {
      if (c.repetir) { await page.reload(); await page.waitForTimeout(300); await tocar("nav a[data-v=procurar]"); await page.locator("input[type=search]").fill(""); await page.waitForTimeout(200);
        await tocar(`.chip.recente:has-text("${c.pergunta}")`); ok = await visivel("André Pires"); nota = "pesquisa recente com 1 toque"; }
      else {
        await procurar(c.pergunta);
        await page.keyboard.press("Enter"); await page.waitForTimeout(500);
        const n = await page.locator("main a.linha-item").count();
        const txt = await page.locator("main").innerText();
        const usouIA = txt.includes("Sugestões da IA");
        ok = c.n === 30 ? txt.includes("A IA não encontrou") || txt.includes("Nada") : n > 0 && /Pede a|Conheces diretamente|Sem caminho/.test(txt);
        nota = `${n} resultados${usouIA ? " (com IA)" : " (sem IA)"}; 1.º: ${txt.split("\n")[0]}`;
        if (fotos && [25, 33, 35].includes(c.n)) await page.screenshot({ path: `${fotos}/caso${c.n}.png`, fullPage: true });
      }
    } else if (c.tipo === "consulta") {
      if (c.recentes) { await ir("#captar"); ok = await visivel("Últimos registos"); nota = "lista no ecrã Registar"; }
      else if (c.nome === "Eu") { await tocar("nav a[data-v=mais]"); await tocar("a:has-text('O meu perfil')"); ok = await visivel("As minhas ligações"); }
      else {
        await abrir(c.nome);
        const txt = await page.locator("main").innerText();
        ok = { 39: txt.includes("Tomás"), 40: txt.includes("jantar de Natal"), 41: txt.includes("Joana Ferreira") }[c.n] ?? true;
        for (const n of c.navegar ?? []) { await tocar(`main a:has-text("${n}")`); ok = ok && (await page.locator(".cabeca h2").innerText()).includes(n); }
      }
    } else if (c.tipo === "gestao") {
      if (c.nota) { await abrir(c.nome); await escrever("input[placeholder='Nova nota']", c.nota); await tocar("section button:has-text('Guardar')"); await page.waitForTimeout(200);
        ok = (await db()).factos.some((f) => f.texto === c.nota); }
      if (c.dupMapa) {
        await page.evaluate((n) => { const d = JSON.parse(localStorage.getItem("mock-db")); d.entidades.push({ id: crypto.randomUUID(), tipo: "pessoa", nome: n, e_eu: false, sem_nome: false, criado_em: new Date().toISOString() }); localStorage.setItem("mock-db", JSON.stringify(d)); }, c.dupMapa);
        await page.reload(); await page.waitForTimeout(300); await ir("#procurar");
        await tocar(".aviso-dup button:has-text('Rever')"); await tocar(".folha button.opcao:has-text('mesma')");
        await page.waitForTimeout(5600);
        ok = (await db()).entidades.filter((e) => e.nome === c.dupMapa).length === 1; nota = "juntado pelo aviso de duplicados"; }
      if (c.tempo || c.forca) { await abrir(c.nome); await tocar(`.linha-item:has-text("${c.ligacao}") button.editar`);
        if (c.tempo) await tocar(".folha button:has-text('Passado')"); if (c.forca) await tocar(".folha button:has-text('Média')");
        await tocar(".folha button:has-text('Guardar')"); await page.waitForTimeout(250);
        const d = await db(); ok = d.relacoes.some((r) => r.tipo === c.ligacao && (c.tempo ? r.tempo === c.tempo : r.forca === c.forca)); }
      if (c.duplicado) {
        await page.evaluate((n) => { const d = JSON.parse(localStorage.getItem("mock-db")); d.entidades.push({ id: crypto.randomUUID(), tipo: "pessoa", nome: n, e_eu: false, sem_nome: false, criado_em: new Date().toISOString() }); localStorage.setItem("mock-db", JSON.stringify(d)); }, c.duplicado[1]);
        await page.reload(); await page.waitForTimeout(300); await abrir(c.duplicado[0]); await tocar("button:has-text('Editar')");
        await tocar(`.folha .linha-item:has-text("${c.duplicado[1]}")`); await page.waitForTimeout(250);
        ok = !(await existe(c.duplicado[1])); }
      if (c.apagar) { await abrir(c.nome); await tocar("button:has-text('Editar')"); await tocar(".folha button:has-text('Apagar " + c.nome + "')"); await page.waitForTimeout(250); ok = !(await existe(c.nome)); }
    }
  } catch (e) { nota = "FALHOU: " + e.message.split("\n")[0]; ok = false; await ctx.setOffline(false); }
  resultados.push({ n: c.n, tipo: c.tipo, ok, toques, nota });
  console.log(`${String(c.n).padStart(2)} ${ok ? "✓" : "✗"} ${c.tipo.padEnd(8)} ${String(toques).padStart(2)} toques  ${c.intencao.slice(0, 55).padEnd(55)} ${nota}`);
}
const okN = resultados.filter((r) => r.ok).length;
const media = (t) => { const l = resultados.filter((r) => r.tipo === t); return (l.reduce((a, r) => a + r.toques, 0) / l.length).toFixed(1); };
console.log(`\n${okN}/50 ok · toques médios: captura ${media("captura")}, pesquisa ${media("pesquisa")}, consulta ${media("consulta")}, gestão ${media("gestao")}`);
await fechar();
process.exit(okN === 50 ? 0 : 1);
