import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from "./config.js";
import { mencionadas, normalizar } from "./lib/candidatos.js";
import { sectorLargo, SECTORES, chaveNome, chavePar } from "./lib/mapa.js";
import { criarIndice } from "./lib/indice.js";

const sb = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);
const app = document.getElementById("app");

// ---------- utilitários de DOM ----------
function h(tag, attrs = {}, ...filhos) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v == null || v === false) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "value") el.value = v;
    else if (k === "checked") el.checked = !!v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  return junta(el, filhos);
}
const nos = (lista) => lista.flat(Infinity).filter((f) => f != null && f !== false)
  .map((f) => (f instanceof Node ? f : document.createTextNode(String(f))));
function junta(el, ...filhos) { el.append(...nos(filhos)); return el; }
function mostrar(...filhos) { app.replaceChildren(...nos(filhos)); window.scrollTo(0, 0); }
let avisoT;
function aviso(msg, erro = false) {
  const a = document.getElementById("aviso");
  a.replaceChildren(msg); a.className = erro ? "erro" : ""; a.hidden = false;
  clearTimeout(avisoT); avisoT = setTimeout(() => (a.hidden = true), erro ? 6000 : 2500);
}
const opcoesSelect = (valores, atual) =>
  valores.map(([v, t]) => h("option", { value: v, selected: v === atual }, t));
const TIPOS = [["pessoa", "Pessoa"], ["empresa", "Empresa"], ["grupo", "Grupo / organização"], ["local", "Local"]];
const TEMPOS = [["atual", "Atual"], ["passado", "Passado"], ["futuro", "Futuro"]];

// ---------- estado ----------
let rede = { entidades: [], relacoes: [], factos: [] };
let euId = null;
let euNome = "Eu"; // primeiro nome da conta (Google); "Eu" se não houver
let NIVEL = new Map(); // distância de cada entidade a mim
let IX = null; // índice da rede (ver lib/indice.js), refeito a cada carregamento
let pronto = false;
let proposta = null; // { texto, dados, respostas, daFila }
const porId = (id) => IX?.porId.get(id) ?? rede.entidades.find((e) => e.id === id);

async function carregarRede() {
  const [e, r, f, ig] = await Promise.all([
    sb.from("entidades").select("*").order("nome"),
    sb.from("relacoes").select("*"),
    sb.from("factos").select("*").order("criado_em"),
    sb.from("duplicados_ignorados").select("par"),
  ]);
  for (const x of [e, r, f]) if (x.error) throw x.error;
  rede = { entidades: e.data, relacoes: r.data, factos: f.data };
  euId = rede.entidades.find((x) => x.e_eu)?.id ?? null;
  // "Não são duplicados": na base de dados (todos os aparelhos); os que ficaram só neste aparelho sobem uma vez.
  const locais = JSON.parse(localStorage.getItem("dup-ignorados") ?? "[]");
  if (!ig.error) {
    const naBD = new Set(ig.data.map((x) => x.par));
    const subir = locais.filter((k) => !naBD.has(k));
    if (subir.length && !(await sb.from("duplicados_ignorados").insert(subir.map((par) => ({ par })))).error) localStorage.removeItem("dup-ignorados");
    ignorados = new Set([...naBD, ...subir]);
  } else ignorados = new Set(locais);
  reindexar();
}

async function chamarFuncao(nome, corpo) {
  const { data, error } = await sb.functions.invoke(nome, { body: corpo });
  if (error) {
    let msg = error.message;
    try { const j = await error.context.json(); if (j?.erro) msg = j.erro; } catch { /* sem corpo */ }
    const e = new Error(msg);
    e.rede = error.name === "FunctionsFetchError";
    throw e;
  }
  return data;
}

// ---------- fila (sem rede) ----------
const fila = {
  ler: () => JSON.parse(localStorage.getItem("fila") ?? "[]"),
  gravar: (l) => localStorage.setItem("fila", JSON.stringify(l)),
  juntar(texto) { const l = this.ler(); l.push({ id: crypto.randomUUID(), texto, em: new Date().toISOString() }); this.gravar(l); },
  tirar(id) { this.gravar(this.ler().filter((x) => x.id !== id)); },
};
function atualizarEstadoRede() {
  const n = fila.ler().length;
  document.getElementById("estado-rede").textContent =
    (navigator.onLine ? "" : "sem rede · ") + (n ? `${n} por analisar` : "");
}
addEventListener("online", () => { atualizarEstadoRede(); if (n0()) aviso("Rede de volta: tens capturas por analisar."); });
addEventListener("offline", atualizarEstadoRede);
const n0 = () => fila.ler().length > 0;

// ---------- autenticação com 2FA ----------
async function ecraLogin(msg) {
  document.getElementById("topo").hidden = true;
  document.getElementById("menu").hidden = true;
  let modo = "entrar";
  const email = h("input", { type: "email", autocomplete: "email", placeholder: "email" });
  const pass = h("input", { type: "password", autocomplete: "current-password", placeholder: "palavra-passe" });
  const erro = h("p", { class: "erro" }, msg ?? "");
  const botao = h("button", { type: "submit" }, "Entrar");
  const alternar = h("button", { type: "button", class: "sec", onclick: () => {
    modo = modo === "entrar" ? "criar" : "entrar";
    botao.textContent = modo === "entrar" ? "Entrar" : "Criar conta";
    alternar.textContent = modo === "entrar" ? "Criar conta nova" : "Já tenho conta";
  } }, "Criar conta nova");
  const form = h("form", { class: "cartao", onsubmit: async (ev) => {
    ev.preventDefault(); erro.textContent = ""; botao.disabled = true;
    try {
      if (modo === "criar") {
        const { data, error } = await sb.auth.signUp({ email: email.value, password: pass.value,
          options: { emailRedirectTo: location.origin + location.pathname } });
        if (error) throw error;
        if (!data.session) { erro.textContent = "Conta criada. Confirma o email e depois entra."; return; }
      } else {
        const { error } = await sb.auth.signInWithPassword({ email: email.value, password: pass.value });
        if (error) throw error;
      }
      await arrancar();
    } catch (e) { erro.textContent = traduzirErro(e); } finally { botao.disabled = false; }
  } }, email, h("div", { style: "height:8px" }), pass, h("div", { class: "acoes" }, botao, alternar), erro);
  form.hidden = true;
  const google = h("button", { onclick: async () => {
    const { error } = await sb.auth.signInWithOAuth({ provider: "google",
      options: { redirectTo: location.origin + location.pathname } });
    if (error) aviso(traduzirErro(error), true);
  } }, "Entrar com Google");
  mostrar(
    h("div", { class: "cartao login" }, h("h2", {}, "Rede"), h("p", { class: "pequeno" }, "Quem conheces, onde, e quem te apresenta a quem."),
      h("div", { class: "acoes" }, google),
      h("p", { class: "pequeno" }, h("a", { href: "#", onclick: (ev) => { ev.preventDefault(); form.hidden = !form.hidden; } }, "Entrar com email e palavra-passe"),
        " (pede código de verificação)"), msg && h("p", { class: "erro" }, msg)),
    form,
  );
}

/** A sessão foi iniciada com uma conta externa (Google)? Então a 2FA é da Google. */
function sessaoOAuth(session) {
  try {
    const b = session.access_token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const claims = JSON.parse(atob(b + "===".slice((b.length + 3) % 4)));
    return (claims.amr ?? []).some((a) => a.method === "oauth");
  } catch { return false; }
}

function traduzirErro(e) {
  const m = e?.message ?? String(e);
  if (/Invalid login/i.test(m)) return "Email ou palavra-passe errados.";
  if (/Email not confirmed/i.test(m)) return "Confirma primeiro o email (vê a caixa de correio).";
  if (/Signups not allowed/i.test(m)) return "Criação de contas desligada.";
  if (/Invalid TOTP|invalid.*code/i.test(m)) return "Código errado. Tenta o código atual da app de autenticação.";
  return m;
}

async function ecra2FA() {
  const { data: aal } = await sb.auth.mfa.getAuthenticatorAssuranceLevel();
  if (aal.currentLevel === "aal2") return true;
  const { data: fs } = await sb.auth.mfa.listFactors();
  const verificado = fs.totp.find((f) => f.status === "verified");
  const codigo = h("input", { inputmode: "numeric", autocomplete: "one-time-code", maxlength: 6, placeholder: "código de 6 dígitos" });
  const erro = h("p", { class: "erro" });
  let factorId;
  const corpo = [];

  if (verificado) {
    factorId = verificado.id;
    corpo.push(h("h2", {}, "Código de verificação"), h("p", {}, "Abre a app de autenticação e escreve o código da Rede."));
  } else {
    // Limpa inscrições incompletas e começa uma nova.
    for (const f of fs.all.filter((f) => f.status !== "verified")) await sb.auth.mfa.unenroll({ factorId: f.id });
    const { data, error } = await sb.auth.mfa.enroll({ factorType: "totp", friendlyName: "Rede " + Date.now() });
    if (error) { mostrar(h("p", { class: "erro" }, traduzirErro(error))); return false; }
    factorId = data.id;
    corpo.push(
      h("h2", {}, "Ativar verificação em 2 passos"),
      h("p", {}, "Na app de autenticação (Google Authenticator, Microsoft Authenticator…), adiciona uma conta e lê este código QR."),
      h("div", { class: "qr" }, h("img", { src: data.totp.qr_code, alt: "Código QR" })),
      h("p", { class: "pequeno" }, "Ou escreve a chave à mão: ", h("code", {}, data.totp.secret)),
      h("p", {}, "Depois escreve aqui o código de 6 dígitos que aparece."),
    );
  }
  return new Promise((resolve) => {
    const form = h("form", { class: "cartao", onsubmit: async (ev) => {
      ev.preventDefault(); erro.textContent = "";
      const { error } = await sb.auth.mfa.challengeAndVerify({ factorId, code: codigo.value.trim() });
      if (error) { erro.textContent = traduzirErro(error); return; }
      resolve(true);
    } }, corpo, codigo, h("div", { class: "acoes" }, h("button", { type: "submit" }, "Confirmar"),
      h("button", { type: "button", class: "sec", onclick: sair }, "Sair")), erro);
    mostrar(form);
  });
}

async function sair() { await sb.auth.signOut(); location.hash = ""; location.reload(); }

async function arrancar() {
  const { data: { session } } = await sb.auth.getSession();
  document.getElementById("topo").hidden = true;
  document.getElementById("menu").hidden = true;
  if (!session) return ecraLogin();
  if (!sessaoOAuth(session) && !(await ecra2FA())) return;
  const md = session.user?.user_metadata ?? {};
  euNome = (md.given_name || md.full_name || md.name || "").trim().split(/\s+/)[0] || "Eu";
  const { error } = await sb.rpc("garantir_eu");
  if (error) return mostrar(h("p", { class: "erro" }, "Erro a preparar a conta: " + error.message));
  await carregarRede();
  document.getElementById("topo").hidden = false;
  document.getElementById("menu").hidden = false;
  atualizarEstadoRede();
  pronto = true;
  router();
}

// ---------- componentes ----------
function titulo(t, voltar = false) {
  document.getElementById("titulo").textContent = t;
  document.getElementById("btn-voltar").hidden = !voltar;
  document.title = t === "Rede" ? "Rede" : t + " · Rede";
}
const nomeTipo = Object.fromEntries(TIPOS);
const iniciais = (nome) => (nome ?? "?").split(/\s+/).filter((p) => p.length > 2 || /^[A-ZÁÉÍÓÚ]/.test(p)).slice(0, 2).map((p) => p[0]).join("").toUpperCase() || "?";
const avatar = (e) => h("span", { class: "avatar " + (e?.tipo ?? "pessoa") + (e?.e_eu ? " eu" : ""), "aria-hidden": "true" },
  e?.e_eu ? iniciais(euNome) : e?.tipo === "pessoa" ? iniciais(e?.nome) : ({ empresa: "🏢", grupo: "👥", local: "📍" })[e?.tipo] ?? "•");
/** Distância a mim: 1.º nível (conheço), 2.º, 3.º… em cores (verde, amarelo, laranja, rosa). */
const nivelDe = (id) => NIVEL.get(id) ?? Infinity;
const classeNivel = (id) => "n" + Math.min(Math.max(nivelDe(id), 1), 4);
const nomeNivel = (id) => { const n = nivelDe(id); return n === 0 ? "tu" : n === 1 ? "conheces" : Number.isFinite(n) ? n + ".º nível" : "sem caminho"; };
const grau = (id) => { const n = nivelDe(id); return h("span", { class: "grau " + classeNivel(id), title: nomeNivel(id) }, Number.isFinite(n) ? n + ".º" : "–"); };
function icone(svgInterior, tam = 24) {
  const span = document.createElement("span");
  span.className = "svg"; span.setAttribute("aria-hidden", "true");
  span.innerHTML = `<svg viewBox="0 0 24 24" width="${tam}" height="${tam}">${svgInterior}</svg>`;
  return span;
}
const nomeCurto = (e) => e?.e_eu ? euNome : e?.nome ?? "?";

/** Botões de escolha única (substituem os selects: um toque em vez de três). */
function segmentos(opcoes, atual, aoMudar) {
  const el = h("div", { class: "seg", role: "radiogroup" });
  const desenhar = (v) => el.replaceChildren(...opcoes.map(([val, t]) => h("button", {
    type: "button", role: "radio", class: val === v ? "on" : "", "aria-checked": String(val === v),
    onclick: () => { desenhar(val); aoMudar(val); } }, t)));
  desenhar(atual);
  return el;
}

/** Folha que sobe do fundo do ecrã, para editar sem perder o sítio. */
function folha(tituloFolha, ...conteudo) {
  const fundo = h("div", { class: "folha-fundo", onclick: (ev) => { if (ev.target === fundo) fechar(); } });
  const caixa = h("div", { class: "folha", role: "dialog", "aria-label": tituloFolha },
    h("div", { class: "folha-topo" }, h("h2", {}, tituloFolha),
      h("button", { class: "icone", "aria-label": "Fechar", onclick: () => fechar() }, "✕")),
    conteudo);
  fundo.append(caixa);
  document.body.append(fundo);
  document.body.classList.add("com-folha");
  const aoFechar = [];
  function fechar() { fundo.remove(); document.body.classList.remove("com-folha"); aoFechar.forEach((f) => f()); }
  return { fechar, caixa, aoFechar };
}
const campo = (rotulo, el) => h("label", { class: "campo" }, h("span", {}, rotulo), el);

/** Uma ligação como frase: [Paulo Viana] conhece [Rita Gomes]. */
function fraseRelacao(nomeO, tipo, nomeD, { ligar } = {}) {
  const n = (x) => ligar && x.id ? h("a", { href: "#ficha/" + x.id }, x.nome) : h("b", {}, x.nome);
  return h("span", { class: "frase" }, n(nomeO), " ", h("span", { class: "verbo" }, tipo), " ", n(nomeD));
}
const metaRelacao = (r) => [r.tempo !== "atual" && ({ passado: "no passado", futuro: "no futuro" })[r.tempo], r.data, r.contexto, r.nota]
  .filter(Boolean).join(" · ");

// ---------- rotas ----------
function router() {
  if (!pronto) return;
  document.querySelector(".folha-fundo")?.remove(); document.body.classList.remove("com-folha");
  let [v, arg] = location.hash.slice(1).split("/");
  if (v === "lista" || v === "pesquisar") v = "procurar";
  const separador = { captar: "captar", confirmar: "captar", procurar: "procurar", ficha: "procurar", duplicados: "procurar",
    mapa: "mapa", grupo: "mapa", mais: "mais", importar: "mais", feedback: "mais" }[v] ?? "procurar";
  for (const a of document.querySelectorAll("#menu a")) {
    a.classList.toggle("ativo", a.dataset.v === separador);
    if (a.dataset.v === separador) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
  }
  const vistas = { captar: vCaptar, confirmar: vConfirmar, procurar: vProcurar, ficha: vFicha, mapa: vMapa, grupo: vGrupo,
    duplicados: vDuplicados, mais: vMais, feedback: vFeedback, importar: vImportar };
  const semMenu = v === "confirmar";
  document.body.classList.toggle("sem-menu", semMenu);
  document.getElementById("menu").hidden = semMenu;
  (vistas[v] ?? vProcurar)(arg && decodeURIComponent(arg));
}
addEventListener("hashchange", router);
document.getElementById("btn-voltar").addEventListener("click", () => {
  if (history.length > 1 && sessionStorage.getItem("navegou")) history.back(); else location.hash = "procurar";
});
addEventListener("hashchange", () => sessionStorage.setItem("navegou", "1"));

// ---------- registar ----------
function vCaptar(arg) {
  titulo("Registar");
  const caixa = h("textarea", { rows: 4, "aria-label": "O que queres registar",
    placeholder: "Ex.: Conheci o Pedro Matos no jantar da AEV. É diretor financeiro da Ferragens Avelar." });
  caixa.value = sessionStorage.getItem("rascunho") ?? "";
  const estado = h("p", { class: "estado", "aria-live": "polite" });
  const analisar = h("button", { class: "principal largo", onclick: () => enviar(caixa.value) }, "Analisar");
  const limpar = h("button", { class: "texto", onclick: () => { caixa.value = ""; sessionStorage.removeItem("rascunho"); atualizar(); caixa.focus(); } }, "Limpar");
  const atualizar = () => {
    const tem = !!caixa.value.trim();
    analisar.disabled = !tem; limpar.hidden = !tem;
    sessionStorage.setItem("rascunho", caixa.value);
  };
  caixa.addEventListener("input", atualizar);
  caixa.addEventListener("keydown", (ev) => { if (ev.key === "Enter" && (ev.ctrlKey || ev.metaKey)) enviar(caixa.value); });

  async function enviar(texto, daFila) {
    texto = texto.trim();
    if (!texto) return;
    if (!navigator.onLine) {
      if (!daFila) { fila.juntar(texto); sessionStorage.removeItem("rascunho"); }
      atualizarEstadoRede(); aviso("Sem rede: fica guardado e analisas quando houver rede."); return vCaptar();
    }
    analisar.disabled = true; analisar.textContent = "A analisar…"; caixa.readOnly = true;
    try {
      const dados = await chamarFuncao("extrair", { texto });
      proposta = { texto, dados, respostas: [], daFila };
      location.hash = "confirmar";
    } catch (e) {
      if (e.rede && !daFila) { fila.juntar(texto); sessionStorage.removeItem("rascunho"); atualizarEstadoRede(); aviso("Sem ligação: guardado para analisar depois."); vCaptar(); }
      else { aviso("Não consegui analisar: " + e.message, true); analisar.textContent = "Analisar"; analisar.disabled = false; caixa.readOnly = false; }
    }
  }

  // Ditado: Web Speech API quando existe; senão o microfone do teclado funciona sempre.
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  let ouvir = null;
  const rotuloMic = h("span", {}, "Falar");
  const mic = h("button", { class: "mic", "aria-label": "Ditar", onclick: () => {
    if (!SR) { caixa.focus(); return aviso("Usa o microfone do teclado para ditar."); }
    if (ouvir) { ouvir.stop(); return; }
    ouvir = new SR(); ouvir.lang = "pt-PT"; ouvir.interimResults = true; ouvir.continuous = true;
    const base = caixa.value.trim() ? caixa.value.trimEnd() + " " : "";
    let final = "";
    ouvir.onresult = (ev) => {
      let provisorio = "";
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        if (ev.results[i].isFinal) final += ev.results[i][0].transcript.trim() + " ";
        else provisorio += ev.results[i][0].transcript;
      }
      caixa.value = base + final + provisorio; atualizar();
    };
    ouvir.onend = () => {
      ouvir = null; mic.classList.remove("a-ouvir"); rotuloMic.textContent = "Falar"; estado.textContent = "";
      caixa.value = (base + final).trim(); atualizar();
      if (final.trim()) enviar(caixa.value); // acabou de falar: analisa logo
    };
    ouvir.onerror = (ev) => { if (ev.error !== "no-speech" && ev.error !== "aborted") aviso("Ditado falhou (" + ev.error + "). Usa o microfone do teclado.", true); };
    ouvir.start(); mic.classList.add("a-ouvir"); rotuloMic.textContent = "Parar";
    estado.textContent = "A ouvir… toca outra vez quando acabares.";
  } }, icone('<rect x="9" y="3" width="6" height="11" rx="3" fill="currentColor"/><path d="M5.5 11a6.5 6.5 0 0013 0M12 17.5V21" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>', 34), rotuloMic);

  const pendentes = fila.ler();
  const recentes = rede.entidades.filter((e) => !e.e_eu)
    .sort((a, b) => String(b.atualizado_em ?? b.criado_em).localeCompare(String(a.atualizado_em ?? a.criado_em))).slice(0, 6);
  mostrar(
    h("div", { class: "captar" },
      h("p", { class: "lead" }, "Quem conheceste, onde, e quem essa pessoa conhece."),
      caixa,
      h("div", { class: "captar-acoes" }, mic, h("div", { class: "pilha" }, analisar, limpar)),
      estado),
    pendentes.length > 0 && [
      h("h3", {}, `Por analisar (${pendentes.length})`),
      pendentes.map((p) => h("div", { class: "cartao" },
        h("p", {}, p.texto),
        h("div", { class: "linha-acoes" },
          h("span", { class: "pequeno" }, new Date(p.em).toLocaleString("pt-PT", { dateStyle: "short", timeStyle: "short" })),
          h("button", { class: "texto perigo", onclick: () => { fila.tirar(p.id); atualizarEstadoRede(); vCaptar(); } }, "Apagar"),
          h("button", { class: "sec", onclick: () => enviar(p.texto, p.id) }, "Analisar")),
      )),
    ],
    recentes.length > 0 && [h("h3", {}, "Últimos registos"), h("div", { class: "lista" }, recentes.map(linhaEntidade))],
  );
  atualizar();
  if (arg === "falar") { history.replaceState(null, "", "#captar"); if (SR) mic.click(); }
}

// ---------- confirmar ----------
function vConfirmar() {
  if (!proposta) { location.hash = "captar"; return; }
  titulo("Confirmar", true);
  const d = proposta.dados;
  for (const e of d.entidades) {
    e._incluir ??= true;
    // Certeza alta: junta logo. Certeza baixa: pergunta (sem escolha pré-feita).
    if (e._fundir === undefined) e._fundir = e.corresponde_a ? (e.certeza === "alta" ? true : null) : false;
  }
  for (const r of d.relacoes) r._incluir ??= true;

  const ent = (ref) => ref === "eu" ? { nome: euNome, e_eu: true, tipo: "pessoa" } : d.entidades.find((e) => e.ref === ref);
  const refIncluida = (ref) => ref === "eu" || ent(ref)?._incluir;
  const relsVisiveis = () => d.relacoes.filter((r) => r._incluir && refIncluida(r.origem) && refIncluida(r.destino));
  const redesenhar = () => vConfirmarCorpo();

  function editarEntidade(e) {
    const f = folha(e.nome || "Entidade");
    const nome = h("input", { value: e.nome, autocomplete: "off" });
    const desc = h("input", { value: e.descricao ?? "", placeholder: "ex.: Diretor financeiro na X" });
    const sector = h("input", { value: e.sector ?? "", placeholder: "ex.: calçado" });
    const caixaSector = campo("Sector", sector);
    caixaSector.hidden = e.tipo !== "empresa";
    let tipo = e.tipo;
    const semNome = h("input", { type: "checkbox", checked: e.sem_nome });
    const factos = [...(e.factos ?? [])];
    const listaFactos = h("div", { class: "chips" });
    const desenharFactos = () => listaFactos.replaceChildren(...nos(factos.map((t, i) =>
      h("span", { class: "chip" }, t, h("button", { "aria-label": "Tirar", onclick: () => { factos.splice(i, 1); desenharFactos(); } }, "✕")))));
    desenharFactos();
    const novoFacto = h("input", { placeholder: "Acrescentar nota (ex.: faz fagotes)" });
    const juntarFacto = () => { if (novoFacto.value.trim()) { factos.push(novoFacto.value.trim()); novoFacto.value = ""; desenharFactos(); } };
    novoFacto.addEventListener("keydown", (ev) => { if (ev.key === "Enter") { ev.preventDefault(); juntarFacto(); } });
    junta(f.caixa,
      campo("Nome", nome),
      segmentos(TIPOS.map(([v, t]) => [v, t.split(" /")[0]]), tipo, (v) => { tipo = v; caixaSector.hidden = v !== "empresa"; }),
      campo("O que faz", desc), caixaSector,
      h("label", { class: "check" }, semNome, "Ainda não sei o nome (ex.: “CEO da X”)"),
      h("div", { class: "campo" }, h("span", {}, "Notas"), listaFactos, h("div", { class: "linha" }, novoFacto, h("button", { class: "sec fixo", onclick: juntarFacto }, "＋"))),
      h("div", { class: "folha-acoes" },
        h("button", { class: "texto perigo", onclick: () => { e._incluir = false; f.fechar(); redesenhar(); } }, "Não registar"),
        h("button", { class: "principal", onclick: () => {
          juntarFacto();
          Object.assign(e, { nome: nome.value.trim() || e.nome, descricao: desc.value.trim() || null, sector: sector.value.trim() || null, tipo, sem_nome: semNome.checked, factos });
          f.fechar(); redesenhar();
        } }, "Feito")));
  }

  function editarRelacao(r) {
    const f = folha("Ligação");
    const tipo = h("input", { value: r.tipo });
    const contexto = h("input", { value: r.contexto ?? "", placeholder: "ex.: jantar da AEV" });
    const nota = h("input", { value: r.nota ?? "", placeholder: "ex.: pode apresentar-me ao dono" });
    const ed = { tempo: r.tempo, forca: r.forca };
    junta(f.caixa,
      h("p", {}, fraseRelacao(ent(r.origem), r.tipo, ent(r.destino))),
      campo("Relação", tipo),
      h("div", { class: "campo" }, h("span", {}, "Quando"), segmentos([["passado", "Passado"], ["atual", "Agora"], ["futuro", "Futuro"]], ed.tempo, (v) => (ed.tempo = v))),
      campo("Onde / como", contexto),
      campo("Porque interessa", nota),
      h("div", { class: "folha-acoes" },
        h("button", { class: "texto perigo", onclick: () => { r._incluir = false; f.fechar(); redesenhar(); } }, "Não registar"),
        h("button", { class: "principal", onclick: () => {
          Object.assign(r, { tipo: tipo.value.trim() || r.tipo, contexto: contexto.value.trim() || null, nota: nota.value.trim() || null, ...ed });
          f.fechar(); redesenhar();
        } }, "Feito")));
  }

  async function reanalisar(pergunta, resposta) {
    proposta.respostas = [...proposta.respostas, { pergunta, resposta }];
    corpo.classList.add("a-carregar");
    try {
      proposta.dados = await chamarFuncao("extrair", { texto: proposta.texto, respostas: proposta.respostas });
      vConfirmar();
    } catch (e) { corpo.classList.remove("a-carregar"); aviso("Erro: " + e.message, true); }
  }

  const corpo = h("div", { class: "confirmar" });
  const barra = h("div", { class: "barra-fundo" });

  function vConfirmarCorpo() {
    const rels = relsVisiveis();
    const ents = d.entidades.filter((e) => e._incluir);
    const duvidas = ents.filter((e) => e.corresponde_a && e._fundir === null);
    const removidas = d.entidades.filter((e) => !e._incluir).length + d.relacoes.filter((r) => !r._incluir).length;

    corpo.replaceChildren(...nos([
      h("blockquote", { class: "citacao" }, proposta.texto,
        h("button", { class: "texto", onclick: () => { sessionStorage.setItem("rascunho", proposta.texto); proposta = null; location.hash = "captar"; } }, "Mudar texto")),

      d.perguntas.map((p) => h("div", { class: "cartao pergunta" },
        h("b", {}, p.pergunta),
        p.opcoes.length > 0
          ? h("div", { class: "chips" }, p.opcoes.map((o) => h("button", { class: "chip escolha", onclick: () => reanalisar(p.pergunta, o) }, o)))
          : (() => { const i = h("input", { placeholder: "Resposta" });
            return h("div", { class: "linha" }, i, h("button", { class: "sec fixo", onclick: () => i.value.trim() && reanalisar(p.pergunta, i.value.trim()) }, "OK")); })(),
        h("p", { class: "pequeno" }, "Opcional. Podes gravar sem responder."))),

      ents.filter((e) => e.corresponde_a && e.certeza !== "alta").map((e) => h("div", { class: "cartao pergunta" },
        h("b", {}, porId(e.corresponde_a)?.e_eu ? `“${e.nome}” és tu?`
          : normalizar(e.nome) === normalizar(e.corresponde_nome ?? porId(e.corresponde_a)?.nome)
            ? `É o/a ${e.nome} que já tens na rede?`
            : `“${e.nome}” é o/a ${e.corresponde_nome ?? porId(e.corresponde_a)?.nome} que já tens?`),
        porId(e.corresponde_a)?.descricao && h("p", { class: "pequeno" }, "Já na rede: " + porId(e.corresponde_a).descricao),
        segmentos([["sim", "Sim, é a mesma"], ["nao", "Não, é outra"]], e._fundir === null ? null : e._fundir ? "sim" : "nao",
          (v) => { e._fundir = v === "sim"; if (e._fundir && porId(e.corresponde_a)?.sem_nome === false) e.nome = porId(e.corresponde_a).nome; redesenhar(); }))),

      h("h3", {}, "Ligações"),
      rels.length ? h("div", { class: "lista" }, rels.map((r) => h("button", { class: "linha-item", onclick: () => editarRelacao(r) },
        h("span", { class: "corpo" }, fraseRelacao(ent(r.origem), r.tipo, ent(r.destino)),
          metaRelacao(r) && h("span", { class: "sub" }, metaRelacao(r))),
        h("span", { class: "editar", "aria-hidden": "true" }, "✎"))))
        : h("p", { class: "pequeno" }, "Nenhuma ligação. As notas abaixo ficam guardadas na mesma."),

      h("h3", {}, "Pessoas e empresas"),
      h("div", { class: "lista" }, ents.map((e) => h("button", { class: "linha-item", onclick: () => editarEntidade(e) },
        avatar(e),
        h("span", { class: "corpo" },
          h("b", {}, e.nome),
          h("span", { class: "sub" }, [e.descricao, e.tipo === "empresa" && e.sector].filter(Boolean).join(" · ")
            || (e.corresponde_a && e._fundir && porId(e.corresponde_a)?.descricao) || nomeTipo[e.tipo]),
          e.factos?.length > 0 && h("span", { class: "sub nota" }, "📝 " + e.factos.join(" · "))),
        e.corresponde_a && e._fundir ? h("span", { class: "etiqueta" }, "já tens")
          : e.corresponde_a && e._fundir === null ? h("span", { class: "etiqueta media" }, "?")
          : h("span", { class: "etiqueta nova" }, "nova"),
        h("span", { class: "editar", "aria-hidden": "true" }, "✎")))),
      removidas > 0 && h("button", { class: "texto", onclick: () => { d.entidades.forEach((e) => (e._incluir = true)); d.relacoes.forEach((r) => (r._incluir = true)); redesenhar(); } },
        `Repor ${removidas} ${removidas === 1 ? "item tirado" : "itens tirados"}`),
      h("p", { class: "pequeno dica" }, "Toca numa linha para corrigir."),
    ]));

    const gravar = h("button", { class: "principal largo", disabled: duvidas.length > 0 || (!ents.length && !rels.length), onclick: () => gravarProposta(gravar) },
      duvidas.length ? "Responde à pergunta acima" : "Gravar");
    barra.replaceChildren(
      h("button", { class: "sec", onclick: () => { sessionStorage.setItem("rascunho", proposta.texto); proposta = null; location.hash = "captar"; } }, "Cancelar"),
      gravar);
  }

  async function gravarProposta(botao) {
    const ents = d.entidades.filter((e) => e._incluir);
    const refs = new Set(["eu", ...ents.map((e) => e.ref)]);
    const p = {
      texto: proposta.texto + (proposta.respostas.length ? "\n\n" + proposta.respostas.map((r) => `${r.pergunta} ${r.resposta}`).join("\n") : ""),
      entidades: ents.map((e) => ({
        ref: e.ref, id: e._fundir ? e.corresponde_a : null, tipo: e.tipo, nome: e.nome.trim(),
        sem_nome: e.sem_nome, descricao: e.descricao, sector: e.tipo === "empresa" ? e.sector : null, factos: e.factos,
      })),
      relacoes: d.relacoes.filter((r) => r._incluir && refs.has(r.origem) && refs.has(r.destino)),
    };
    botao.disabled = true; botao.textContent = "A gravar…";
    const { error } = await sb.rpc("gravar_captura", { p });
    if (error) { botao.disabled = false; botao.textContent = "Gravar"; return aviso("Erro a gravar: " + error.message, true); }
    if (proposta.daFila) fila.tirar(proposta.daFila);
    sessionStorage.removeItem("rascunho");
    const nomes = ents.map((e) => e.nome);
    proposta = null; atualizarEstadoRede();
    await carregarRede();
    aviso("Gravado: " + nomes.slice(0, 3).join(", ") + (nomes.length > 3 ? "…" : ""));
    location.hash = "captar";
  }

  mostrar(corpo, barra);
  vConfirmarCorpo();
}

// ---------- índice da rede (calculado uma vez por carregamento) ----------
function reindexar() { IX = criarIndice(rede, euId); NIVEL = IX.nivel; }
const ligacoesDe = (id) => IX.ligacoes(id);
const outroLado = (r, id) => porId(r.origem_id === id ? r.destino_id : r.origem_id);
const comigo = (id) => ligacoesDe(id).filter((r) => r.origem_id === euId || r.destino_id === euId);
const PESO = { forte: 3, media: 2, fraca: 1 };
const primeiroNome = (e) => e.tipo === "pessoa" && !e.sem_nome ? e.nome.split(/\s+/)[0] : e.nome;
const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;
const svgEl = (n, a = {}) => { const x = document.createElementNS("http://www.w3.org/2000/svg", n); for (const k in a) x.setAttribute(k, a[k]); return x; };
const iniciaisNo = (e) => e.e_eu ? iniciais(euNome) : e.tipo === "pessoa" ? iniciais(e.nome)
  : (e.nome.replace(/[^\p{L}\p{N} ]/gu, "").split(/\s+/).filter((p) => p.length > 2).slice(0, 2).map((p) => p[0]).join("") || e.nome[0] || "?").toUpperCase();
const COR_NIVEL = ["#14202e", "var(--n1)", "var(--n2)", "var(--n3)", "var(--n4)"];
const corNivel = (id) => COR_NIVEL[Math.min(nivelDe(id), 4)] ?? "var(--n4)";

/** Onde a pessoa está agora (primeira organização com ligação atual), para a linha de baixo. */
function ondeEsta(e) {
  const v = IX.vizinhos(e.id).find((w) => w.e.tipo !== "pessoa" && w.tempo === "atual" && !w.e.e_eu);
  return v ? `${v.rels[0]} ${v.e.nome}` : null;
}
function subEntidade(e) {
  if (e.tipo === "pessoa") return e.descricao || ondeEsta(e) || (comigo(e.id)[0]?.contexto) || nomeTipo[e.tipo];
  return [e.sector || e.descricao || nomeTipo[e.tipo], plural(IX.contactos(e.id), "pessoa", "pessoas")].join(" · ");
}

/** "Conheces diretamente" / "Pede a X" / "Pela empresa X" / "Sem caminho até ti". */
function viaDe(id) {
  const n = nivelDe(id);
  if (n === 1) return h("span", { class: "via direto" }, "Conheces diretamente");
  if (!Number.isFinite(n)) return h("span", { class: "via nenhum" }, "Sem caminho até ti");
  const p = IX.aQuemPedir(id);
  if (p) return h("span", { class: "via" }, "Pede a ", h("b", {}, p.nome));
  const org = porId(IX.caminho(id).nos[1]);
  return h("span", { class: "via" }, "Pela ", h("b", {}, nomeCurto(org)));
}
/** Caminho completo em etiquetas: Eu › trabalhou com › Ana › conhece › Rui. */
function linhaCaminho(id) {
  const c = IX.caminho(id);
  if (!c || c.nos.length < 3) return null;
  return h("span", { class: "caminho" }, c.nos.map((x, i) => [
    i > 0 && h("em", {}, c.arestas[i - 1].tipo, " ›"),
    h("span", { class: x === euId ? "eu" : "" }, x === euId ? euNome : primeiroNome(porId(x))),
  ]));
}

function linhaPessoa(e, { motivo, caminho = false } = {}) {
  return h("a", { class: "linha-item", href: "#ficha/" + e.id }, avatar(e),
    h("span", { class: "corpo" },
      h("b", {}, e.nome, e.sem_nome && h("span", { class: "etiqueta" }, "sem nome")),
      h("span", { class: "sub" }, motivo || subEntidade(e)),
      viaDe(e.id), caminho && nivelDe(e.id) > 1 && linhaCaminho(e.id)),
    grau(e.id));
}
function linhaEmpresa(e, { motivo } = {}) {
  const gente = IX.vizinhos(e.id).filter((v) => v.e.tipo === "pessoa" && !v.e.e_eu).map((v) => v.e)
    .sort((a, b) => nivelDe(a.id) - nivelDe(b.id));
  const eu = nivelDe(e.id) === 1 ? comigo(e.id)[0] : null;
  const melhor = gente[0];
  const via = eu ? h("span", { class: "via direto" }, "Tu: ", eu.tipo)
    : melhor && nivelDe(melhor.id) === 1 ? h("span", { class: "via direto" }, "Conheces ", h("b", {}, melhor.nome))
    : melhor && IX.aQuemPedir(melhor.id) ? h("span", { class: "via" }, "Pede a ", h("b", {}, IX.aQuemPedir(melhor.id).nome))
    : viaDe(e.id);
  return h("a", { class: "linha-item", href: "#ficha/" + e.id }, avatar(e),
    h("span", { class: "corpo" }, h("b", {}, e.nome), h("span", { class: "sub" }, motivo || subEntidade(e)), via),
    grau(e.id));
}
const linhaEntidade = (e, opts) => e.tipo === "pessoa" ? linhaPessoa(e, opts) : linhaEmpresa(e, opts);

/** Secção com título, as primeiras N linhas e "Ver as N" que mostra o resto ali mesmo. */
function bloco(tituloB, itens, desenhar, { mostrar: n = 6, max = 300 } = {}) {
  if (!itens.length) return null;
  const lista = h("div", { class: "lista" }, itens.slice(0, n).map(desenhar));
  const mais = itens.length > n && h("button", { type: "button", class: "ver-mais", onclick: () => {
    lista.replaceChildren(...nos(itens.slice(0, max).map(desenhar)));
    mais.replaceWith(itens.length > max ? h("p", { class: "pequeno centro" }, `Mostradas ${max}. Procura para afinar.`) : "");
  } }, `Ver as ${itens.length}`);
  return [tituloB && h("h3", {}, tituloB), lista, mais];
}

// ---------- pesquisa local (sem IA) ----------
const PALAVRAS_VAZIAS = new Set(("quem me mim pode podem poderia apresenta apresentar apresente apresentam faz fazer chegar " +
  "a as o os ao aos à às da de do das dos na no nas nos em um uma uns umas alguem alguém conheco conheço conhece conhecemos " +
  "preciso precisava quero queria que e ou para com por sobre empresa empresas pessoa pessoas tenho sabe percebe trabalha trabalham " +
  "lá la ai aí algum alguma onde qual quais é").split(" ").map(normalizar));
function termosUteis(q) { return normalizar(q).split(/[^a-z0-9]+/).filter((p) => p && !PALAVRAS_VAZIAS.has(p)); }

/** Pesquisa local, sem IA: nomes, descrições, sectores, notas e factos (texto pré-calculado no índice). */
function procurarLocal(q) {
  const termos = termosUteis(q);
  if (!termos.length) return [];
  const raiz = (t) => t.length > 5 ? t.slice(0, t.length - 2) : t; // "designer" encontra "design"
  const lista = rede.entidades.filter((e) => !e.e_eu);
  let r = lista.filter((e) => termos.every((t) => IX.texto(e.id).includes(raiz(t))));
  if (!r.length) r = mencionadas(lista, q);
  if (!r.length) r = lista.filter((e) => termos.some((t) => t.length >= 4 && IX.texto(e.id).includes(raiz(t))));
  const noNome = (e) => termos.some((t) => normalizar(e.nome).includes(t)) ? 0 : 1;
  return r.sort((a, b) => noNome(a) - noNome(b) || nivelDe(a.id) - nivelDe(b.id) || a.nome.localeCompare(b.nome, "pt"));
}

/** Separa os encontrados em: pessoas (mais quem está agora nas empresas encontradas) e empresas. */
function arrumar(encontrados, motivos = new Map()) {
  const orgs = encontrados.filter((e) => e.tipo !== "pessoa");
  const pessoas = new Map(encontrados.filter((e) => e.tipo === "pessoa").map((e) => [e.id, e]));
  if (orgs.length <= 60) for (const o of orgs) for (const v of IX.vizinhos(o.id)) {
    if (v.e.tipo !== "pessoa" || v.e.e_eu || v.tempo !== "atual" || pessoas.has(v.e.id)) continue;
    pessoas.set(v.e.id, v.e); if (!motivos.has(v.e.id)) motivos.set(v.e.id, `${v.rels[0]} ${o.nome}`);
  }
  const ps = [...pessoas.values()];
  return {
    orgs, pessoas: ps, motivos,
    direto: ps.filter((p) => nivelDe(p.id) === 1),
    longe: ps.filter((p) => nivelDe(p.id) > 1).sort((a, b) => nivelDe(a.id) - nivelDe(b.id)),
  };
}
/** "A quem pedir": as pessoas que conheço que levam a mais alvos. */
function aQuemPedirAgrupado(longe) {
  const m = new Map();
  for (const p of longe) { const q = IX.aQuemPedir(p.id); if (!q) continue; if (!m.has(q.id)) m.set(q.id, []); m.get(q.id).push(p); }
  return [...m.entries()].sort((a, b) => b[1].length - a[1].length).slice(0, 5).map(([id, alvos]) => ({ ponte: porId(id), alvos }));
}

// ---------- procurar (ecrã principal: lista primeiro) ----------
let estadoProcura = { q: "", sector: "", ia: null };
const recentes = {
  ler: () => JSON.parse(localStorage.getItem("pesquisas") ?? "[]"),
  juntar(q) { q = q.trim(); if (q.length < 2) return; localStorage.setItem("pesquisas", JSON.stringify([q, ...this.ler().filter((x) => x !== q)].slice(0, 6))); },
};
const vistos = {
  ler: () => JSON.parse(localStorage.getItem("vistos") ?? "[]"),
  juntar(id) { localStorage.setItem("vistos", JSON.stringify([id, ...this.ler().filter((x) => x !== id)].slice(0, 8))); },
};

function vProcurar() {
  titulo("Procurar");
  const entrada = h("input", { type: "search", enterkeyhint: "search", "aria-label": "Procurar",
    placeholder: "Pessoa, empresa, sector ou pergunta", value: estadoProcura.q, autocomplete: "off" });
  let t, tRecente;
  entrada.addEventListener("input", () => {
    clearTimeout(t); t = setTimeout(() => { estadoProcura.q = entrada.value; estadoProcura.sector = ""; estadoProcura.ia = null; desenhar(); }, 120);
    clearTimeout(tRecente); tRecente = setTimeout(() => recentes.juntar(entrada.value), 2500);
  });
  const form = h("form", { class: "procura", role: "search", onsubmit: (ev) => {
    ev.preventDefault(); entrada.blur();
    estadoProcura.q = entrada.value; estadoProcura.sector = ""; recentes.juntar(entrada.value);
    if (estadoProcura.q.trim() && !procurarLocal(estadoProcura.q).length) perguntarIA(); else desenhar();
  } }, entrada);
  const chips = h("div", { class: "chips-sector" });
  const res = h("div", { "aria-live": "polite" });
  res.addEventListener("click", (ev) => { if (ev.target.closest("a.linha-item")) recentes.juntar(entrada.value); });

  async function perguntarIA() {
    const q = estadoProcura.q.trim();
    if (!q) return;
    res.replaceChildren(h("p", { class: "centro" }, "A perguntar à IA…"));
    try { estadoProcura.ia = { q, ...(await chamarFuncao("pesquisar", { pergunta: q })) }; }
    catch (e) { estadoProcura.ia = { q, erro: e.message, alvos: [] }; }
    desenhar();
  }

  function desenharChips() {
    const conta = new Map();
    for (const e of rede.entidades) { const s = sectorLargo(e); if (s) conta.set(s, (conta.get(s) ?? 0) + 1); }
    const sectores = SECTORES.map(([s]) => s).filter((s) => conta.has(s)).sort((a, b) => conta.get(b) - conta.get(a));
    const usar = (s) => { estadoProcura.sector = estadoProcura.sector === s ? "" : s; estadoProcura.q = ""; entrada.value = ""; estadoProcura.ia = null; desenhar(); };
    chips.replaceChildren(...nos([
      !estadoProcura.q && !estadoProcura.sector && recentes.ler().slice(0, 4).map((x) => h("button", { type: "button", class: "chip recente",
        onclick: () => { entrada.value = estadoProcura.q = x; desenhar(); } }, "↺ " + x)),
      sectores.map((s) => h("button", { type: "button", class: "chip-sector" + (estadoProcura.sector === s ? " on" : ""), onclick: () => usar(s) },
        s, h("b", {}, conta.get(s)))),
    ]));
  }

  function resultados(encontrados, { motivos, cabecalho } = {}) {
    const r = arrumar(encontrados, motivos);
    const pontes = r.longe.length > 3 ? aQuemPedirAgrupado(r.longe) : [];
    const m = (p) => r.motivos.get(p.id);
    return [
      h("p", { class: "resumo" }, cabecalho ?? [plural(r.pessoas.length, "pessoa", "pessoas"), r.orgs.length && plural(r.orgs.length, "empresa ou grupo", "empresas e grupos")].filter(Boolean).join(" · ")),
      pontes.length > 0 && bloco("A quem pedir", pontes, ({ ponte, alvos }) => h("a", { class: "linha-item", href: "#ficha/" + ponte.id }, avatar(ponte),
        h("span", { class: "corpo" }, h("b", {}, ponte.nome),
          h("span", { class: "sub" }, nivelDe(ponte.id) === 1 ? "conheces diretamente" : `a ${nivelDe(ponte.id)} passos`),
          h("span", { class: "via" }, "chega a ", alvos.slice(0, 2).map((a) => primeiroNome(a) + (ondeEsta(a) ? ` (${ondeEsta(a).replace(/^.* (em|de) /, "")})` : "")).join(", "),
            alvos.length > 2 ? ` e mais ${alvos.length - 2}` : "")),
        grau(ponte.id)), { mostrar: 3 }),
      bloco(`Conheces diretamente (${r.direto.length})`, r.direto, (p) => linhaPessoa(p, { motivo: m(p) })),
      bloco(`Através de alguém (${r.longe.length})`, r.longe, (p) => linhaPessoa(p, { motivo: m(p), caminho: true })),
      bloco(`Empresas e grupos (${r.orgs.length})`, r.orgs, (e) => linhaEmpresa(e, { motivo: m(e) })),
    ];
  }

  function desenhar() {
    desenharChips();
    const q = estadoProcura.q.trim();
    if (estadoProcura.sector) {
      const l = rede.entidades.filter((e) => sectorLargo(e) === estadoProcura.sector);
      res.replaceChildren(...nos(resultados(l, { cabecalho: `${estadoProcura.sector}: ${plural(l.length, "empresa", "empresas")}` })));
      return;
    }
    if (q) {
      const ia = estadoProcura.ia?.q === q ? estadoProcura.ia : null;
      const locais = procurarLocal(q);
      const idsLocais = new Set(locais.map((e) => e.id));
      const daIA = ia ? ia.alvos.filter((a) => porId(a.id) && !idsLocais.has(a.id)) : [];
      res.replaceChildren(...nos([
        locais.length > 0 && resultados(locais),
        locais.length === 0 && !ia && h("p", { class: "centro" }, "Nada com estas palavras."),
        ia && [
          h("h3", {}, "Sugestões da IA"),
          ia.erro ? h("p", { class: "erro" }, ia.erro) : h("p", { class: "pequeno" }, ia.interpretacao),
          daIA.length ? h("div", { class: "lista" }, daIA.map((a) => linhaEntidade(porId(a.id), { motivo: a.motivo, caminho: true })))
            : !ia.erro && h("p", { class: "pequeno" }, "A IA não encontrou mais nada."),
        ],
        !ia && (locais.length
          ? h("button", { class: "texto ia", onclick: perguntarIA }, "Não é isto? Perguntar à IA")
          : h("button", { class: "principal largo ia", onclick: perguntarIA }, "Perguntar à IA")),
      ]));
      return;
    }
    // Sem pesquisa: duplicados por rever, resumo da rede, quem viste há pouco.
    const pessoas = rede.entidades.filter((e) => e.tipo === "pessoa" && !e.e_eu);
    const conta = (n) => pessoas.filter((p) => nivelDe(p.id) === n).length;
    const dups = IX.duplicados(ignorados);
    const vistosL = vistos.ler().map(porId).filter((e) => e && !e.e_eu);
    const ultimos = rede.entidades.filter((e) => !e.e_eu)
      .sort((a, b) => String(b.atualizado_em ?? b.criado_em).localeCompare(String(a.atualizado_em ?? a.criado_em))).slice(0, 6);
    res.replaceChildren(...nos([
      dups.length > 0 && h("div", { class: "aviso-dup" },
        h("div", { class: "corpo" }, h("b", {}, dups.length === 1 ? "1 possível duplicado" : `${dups.length} possíveis duplicados`),
          h("span", {}, "ex.: " + dups.slice(0, 2).map(([a, b]) => a.nome === b.nome ? a.nome + " (2×)" : a.nome + " / " + b.nome).join(" · "))),
        h("button", { type: "button", onclick: () => { location.hash = "duplicados"; } }, "Rever")),
      pessoas.length > 0 && h("p", { class: "resumo" }, `${plural(pessoas.length, "pessoa", "pessoas")} · ${conta(1)} conheces · ${conta(2)} a 2 passos`),
      vistosL.length > 0 ? bloco("Vistos há pouco", vistosL, (e) => linhaEntidade(e))
        : ultimos.length > 0 && bloco("Últimos registos", ultimos, (e) => linhaEntidade(e)),
      !pessoas.length && h("div", { class: "vazio" }, h("p", {}, "A rede ainda está vazia."), h("a", { class: "botao principal", href: "#captar" }, "Registar a primeira pessoa")),
    ]));
  }
  mostrar(form, chips, res);
  desenhar();
}

// ---------- grupos do mapa ----------
const CORES_GRUPO = ["#5b8def", "#9b6bd6", "#d6893b", "#16a36b", "#e2558f", "#c9a227", "#3aa6b9", "#b5654a", "#6d8f3a"];
/** Grupos à volta de mim: cada pessoa que conheço aparece num só. */
function gruposMapa() {
  const { circulos: cs, soltos } = IX.circulos();
  const l = cs.map((c) => ({ nome: c.nome, membros: c.membros }));
  if (soltos.length) l.push({ nome: "Outros", membros: soltos, outros: true });
  for (const [k, g] of l.entries()) {
    g.pessoas = g.membros.filter((v) => v.e.tipo === "pessoa").map((v) => v.e);
    g.orgs = g.membros.filter((v) => v.e.tipo !== "pessoa").map((v) => v.e);
    g.n = g.pessoas.length || g.orgs.length;
    g.passado = g.membros.filter((v) => v.tempo === "passado").length > g.membros.length / 2;
    g.cor = g.outros ? "#7d8a99" : CORES_GRUPO[k % CORES_GRUPO.length];
    g.rel = (g.membros.find((v) => v.e.tipo === "pessoa") ?? g.membros[0])?.rels[0] ?? "";
  }
  return l;
}
const porUtilidade = (a, b) => IX.contactos(b.id) - IX.contactos(a.id) || a.nome.localeCompare(b.nome, "pt");
/** Nó do mapa: tocar (ou Enter) leva à ficha/grupo. */
function noSvg(g, destino, rotulo) {
  g.setAttribute("class", "no"); g.setAttribute("tabindex", "0"); g.setAttribute("role", "link"); g.setAttribute("aria-label", rotulo);
  const ir = () => { location.hash = destino; };
  g.addEventListener("click", ir);
  g.addEventListener("keydown", (ev) => { if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); ir(); } });
  const t = svgEl("title"); t.textContent = rotulo; g.prepend(t);
  return g;
}
const textoSvg = (x, y, txt, a = {}) => { const t = svgEl("text", { x, y, "text-anchor": "middle", ...a }); t.textContent = txt; return t; };
function discoPessoa(e, x, y, cor, r = 17) {
  const g = svgEl("g");
  g.append(svgEl("circle", { cx: x, cy: y, r, fill: "#fff", stroke: cor, "stroke-width": 2.5 }),
    textoSvg(x, y + 4, iniciaisNo(e), { "font-size": 11, "font-weight": 700, fill: "#2b3c52" }));
  return g;
}

// ---------- mapa de bolas: o que tocas vai para o centro, à volta ficam as ligações ----------
const MAX_VIZ = 12; // bolas à volta do centro (a última passa a "+N" quando há mais)
const chaveGrupo = (nome) => "g:" + nome;
let MAPA = null; // estado do palco enquanto o mapa está aberto

/** O nó por trás de uma chave do trilho: eu, um grupo (g:nome) ou uma entidade. */
function noMapa(k, gs) {
  if (k === "eu") return { k, tipo: "eu", nome: euNome };
  if (k.startsWith("g:")) { const g = gs.find((x) => x.nome === k.slice(2)); return g && { k, tipo: "circulo", nome: g.nome, g }; }
  const e = porId(k);
  return e && !e.e_eu ? { k, tipo: e.tipo === "pessoa" ? "pessoa" : "org", nome: e.nome, e } : null;
}
/** O que fica à volta de cada centro: { k, rel, antes }. */
function vizinhosMapa(no, gs) {
  if (no.tipo === "eu") return gs.map((g) => ({ k: chaveGrupo(g.nome), antes: g.passado }));
  if (no.tipo === "circulo") return [...[...no.g.pessoas].sort(porUtilidade), ...no.g.orgs].map((e) => ({ k: e.id, antes: no.g.passado }));
  const viz = IX.vizinhos(no.e.id).filter((v) => !v.e.e_eu);
  const orgs = viz.filter((v) => v.e.tipo !== "pessoa").sort((a, b) => (a.tempo === "passado") - (b.tempo === "passado") || porUtilidade(a.e, b.e));
  const gente = viz.filter((v) => v.e.tipo === "pessoa").sort((a, b) => nivelDe(a.e.id) - nivelDe(b.e.id) || porUtilidade(a.e, b.e));
  return [...orgs, ...gente].map((v) => ({ k: v.e.id, rel: v.e.tipo !== "pessoa" ? v.rels[0] : null, antes: v.tempo === "passado" }));
}
function tamanhoBola(no, centro, nViz = 0) {
  if (centro) return no.tipo === "eu" ? 88 : 82;
  if (no.tipo === "circulo") return Math.min(nViz > 8 ? 60 : 72, Math.round(38 + Math.sqrt(no.g.n) * 2.6));
  return no.tipo === "org" ? 52 : 50;
}
/** Posições à volta do centro: um anel até 10; mais do que isso, dois anéis desencontrados. */
function posicoesMapa(n, W, H) {
  const cx = W / 2, cy = H / 2, r = Math.min(W / 2 - 52, 150), l = [];
  const anel = (k, rx, ry, desvio) => { for (let i = 0; i < k; i++) { const a = -Math.PI / 2 + (i + desvio) * 2 * Math.PI / k; l.push([cx + Math.cos(a) * rx, cy + Math.sin(a) * ry]); } };
  if (n <= 10) anel(n, r, r * (n > 8 ? 1.24 : 1.08), 0);
  else { const a1 = Math.floor(n / 2); anel(a1, r * 0.66, r * 0.9, 0); anel(n - a1, r, r * 1.3, 0.5); } // anéis desencontrados: nunca na mesma direção
  return l;
}
function conteudoBola(el, no, centro, it, nViz) {
  const t = tamanhoBola(no, centro, nViz);
  el.className = "bola " + no.tipo + (centro ? " centro" : "") + (it?.antes ? " antes" : "");
  el.style.setProperty("--t", t + "px");
  let disco, nome = "";
  if (no.tipo === "eu") disco = h("span", { class: "d" }, euNome);
  else if (no.tipo === "circulo") {
    disco = h("span", { class: "d", style: `--cor:${no.g.cor}` }, no.g.n);
    nome = no.nome;
  } else if (no.tipo === "org") {
    disco = h("span", { class: "d" }, iniciaisNo(no.e));
    nome = [no.nome, centro ? h("span", {}, plural(IX.contactos(no.e.id), "pessoa", "pessoas")) : it?.rel && h("span", {}, it.rel)];
  } else {
    disco = h("span", { class: "d", style: `--cor:${corNivel(no.e.id)}` }, iniciaisNo(no.e));
    nome = centro || no.e.sem_nome ? no.nome : primeiroNome(no.e);
  }
  el.replaceChildren(...nos([disco, nome && h("span", { class: "nome" }, nome)]));
  el.setAttribute("aria-label", no.tipo === "circulo" ? `${no.nome}, ${plural(no.g.n, "pessoa", "pessoas")}` : no.nome);
}

function caminhoDoHash() {
  const [, ...resto] = location.hash.slice(1).split("/");
  return ["eu", ...resto.filter(Boolean).map(decodeURIComponent)];
}
const hashMapa = (pilha) => "#" + ["mapa", ...pilha.slice(1).map(encodeURIComponent)].join("/");

function vMapa() {
  titulo("Mapa");
  const gs = gruposMapa();
  if (!gs.length) { MAPA = null; return mostrar(h("div", { class: "vazio" }, h("p", {}, "Ainda não há ninguém no mapa."), h("a", { class: "botao principal", href: "#captar" }, "Registar a primeira pessoa"))); }
  let pilha = caminhoDoHash();
  const bom = pilha.findIndex((k, i) => i > 0 && !noMapa(k, gs));
  if (bom > 0) pilha = pilha.slice(0, bom);
  // Voltar atrás (botão do telemóvel) com o mapa aberto: anima no mesmo palco.
  if (MAPA && app.contains(MAPA.palco)) { MAPA.gs = gs; MAPA.pilha = pilha; MAPA.pagina = 0; return desenharMapa(); }
  const palco = h("div", { class: "palco", role: "group", "aria-label": "Mapa da rede" });
  palco.append(svgEl("svg", { class: "linhas", "aria-hidden": "true" }));
  const trilho = h("nav", { class: "trilho", "aria-label": "Caminho no mapa" });
  const cartao = h("div", { class: "cartao-mapa", "aria-live": "polite" });
  MAPA = { gs, pilha, pagina: 0, palco, trilho, cartao, dom: new Map() };
  mostrar(trilho, palco,
    h("div", { class: "legenda" }, h("span", {}, h("i", { class: "o n1" }), "conheces"), h("span", {}, h("i", { class: "o n2" }), "2.º"),
      h("span", {}, h("i", { class: "o n3" }), "3.º"), h("span", {}, h("i", { class: "o q" }), "empresa / grupo"), h("span", {}, "– – antes")),
    cartao);
  desenharMapa();
}

function irMapa(k) {
  const M = MAPA;
  if (k === "__mais") {
    const total = vizinhosMapa(noMapa(M.pilha.at(-1), M.gs), M.gs).length;
    M.pagina = (M.pagina + 1) * (MAX_VIZ - 1) >= total ? 0 : M.pagina + 1;
    return desenharMapa();
  }
  if (k === M.pilha.at(-1)) return;
  const i = M.pilha.indexOf(k);
  M.pilha = i >= 0 ? M.pilha.slice(0, i + 1) : [...M.pilha, k];
  M.pagina = 0;
  history.pushState(null, "", hashMapa(M.pilha));
  sessionStorage.setItem("navegou", "1");
  desenharMapa();
}

function desenharMapa() {
  const M = MAPA, { gs, palco, dom } = M;
  const nosPilha = M.pilha.map((k) => noMapa(k, gs));
  const centro = nosPilha.at(-1);
  const todos = vizinhosMapa(centro, gs);
  const porPag = MAX_VIZ - 1, paginado = todos.length > MAX_VIZ;
  const fatia = paginado ? todos.slice(M.pagina * porPag, M.pagina * porPag + porPag) : todos;
  const resto = paginado ? todos.length - (M.pagina * porPag + fatia.length) : 0;
  const itens = paginado ? [...fatia, { k: "__mais" }] : fatia;
  const W = palco.clientWidth || 380, H = palco.clientHeight || 470, cx = W / 2, cy = H / 2;
  const pos = posicoesMapa(itens.length, W, H);
  const anterior = dom.get(M.pilha.at(-2));
  const vivos = new Set();
  const colocar = (k, x, y, ehCentro, it) => {
    let el = dom.get(k);
    if (!el) {
      el = h("button", { type: "button", class: "bola entra", onclick: () => irMapa(k) });
      el.style.left = anterior?.style.left ?? cx + "px"; el.style.top = anterior?.style.top ?? cy + "px";
      dom.set(k, el); palco.append(el);
    }
    if (k === "__mais") {
      el.className = "bola mais"; el.style.setProperty("--t", "54px");
      el.replaceChildren(h("span", { class: "d" }, resto > 0 ? "+" + resto : "↺"), h("span", { class: "nome" }, resto > 0 ? "ver mais" : "do início"));
      el.setAttribute("aria-label", resto > 0 ? `Ver mais ${resto}` : "Voltar ao início");
    } else conteudoBola(el, noMapa(k, gs), ehCentro, it, itens.length);
    el.style.zIndex = ehCentro ? 3 : 2;
    requestAnimationFrame(() => { el.style.left = x + "px"; el.style.top = y + "px"; el.classList.remove("entra"); });
    vivos.add(k);
  };
  colocar(centro.k, cx, cy, true);
  itens.forEach((it, i) => colocar(it.k, pos[i][0], pos[i][1], false, it));
  for (const [k, el] of dom) if (!vivos.has(k)) { dom.delete(k); el.classList.add("sai"); setTimeout(() => el.remove(), 350); }
  const svg = palco.querySelector("svg.linhas");
  svg.replaceChildren(...itens.filter((it) => it.k !== "__mais").map((it) => svgEl("line", { x1: cx, y1: cy, x2: pos[itens.indexOf(it)][0], y2: pos[itens.indexOf(it)][1], class: it.antes ? "antes" : "" })));
  // Trilho: uma mini-bola por passo; tocar volta a esse ponto.
  M.trilho.replaceChildren(...nosPilha.flatMap((no, i) => [
    i > 0 && h("span", { class: "sep", "aria-hidden": "true" }, "›"),
    h("button", { type: "button", class: "passo" + (i === nosPilha.length - 1 ? " atual" : ""), "aria-current": i === nosPilha.length - 1 ? "step" : null, onclick: () => irMapa(no.k) },
      h("span", { class: "mini " + no.tipo, style: no.tipo === "circulo" ? `--cor:${no.g.cor}` : no.tipo === "pessoa" ? `--cor:${corNivel(no.e.id)}` : "" },
        no.tipo === "eu" ? iniciais(euNome) : no.tipo === "circulo" ? no.g.n : iniciaisNo(no.e)),
      no.tipo === "pessoa" && !no.e.sem_nome ? primeiroNome(no.e) : no.nome),
  ].filter(Boolean)));
  M.trilho.scrollLeft = 1e4;
  M.cartao.replaceChildren(...nos(cartaoMapa(centro, todos.length)));
}

function cartaoMapa(no, nViz) {
  const botoes = (...b) => h("div", { class: "botoes" }, b);
  if (no.tipo === "eu") {
    const total = new Set(MAPA.gs.flatMap((g) => g.pessoas.map((p) => p.id))).size;
    const segundo = rede.entidades.filter((e) => e.tipo === "pessoa" && nivelDe(e.id) === 2).length;
    return [h("b", { class: "t" }, "Os teus grupos"),
      h("span", { class: "s" }, `${plural(total, "pessoa que conheces", "pessoas que conheces")}, em ${plural(MAPA.gs.length, "grupo", "grupos")}. Toca num grupo para ver quem lá está.`),
      segundo > 0 && h("span", { class: "s" }, `+ ${plural(segundo, "pessoa", "pessoas")} a 2 passos, à volta de quem as conhece.`)];
  }
  if (no.tipo === "circulo") {
    const g = no.g;
    return [h("b", { class: "t" }, g.nome),
      h("span", { class: "s" }, [plural(g.n, "pessoa", "pessoas"), g.passado && "antes", g.rel].filter(Boolean).join(" · "),
        nViz > MAX_VIZ ? ". À volta: as que te ligam a mais gente primeiro; toca em “+” para ver as seguintes." : "."),
      botoes(h("a", { class: "botao sec", href: "#grupo/" + encodeURIComponent(g.nome) }, "Ver em lista"), h("a", { class: "botao sec", href: "#procurar" }, "Procurar"))];
  }
  const e = no.e;
  return [h("b", { class: "t" }, e.nome), h("span", { class: "s" }, subEntidade(e)),
    no.tipo === "pessoa" && nivelDe(e.id) > 1 && linhaCaminho(e.id), viaDe(e.id),
    h("span", { class: "s" }, nViz ? `À volta: ${plural(nViz, "ligação", "ligações")}.` : "Sem mais ligações registadas."),
    botoes(h("a", { class: "botao", href: "#ficha/" + e.id }, "Abrir ficha"), h("a", { class: "botao sec", href: "#captar" }, "＋ Registar"))];
}
addEventListener("resize", () => { if (MAPA && app.contains(MAPA.palco)) desenharMapa(); });

/** Um grupo em lista (a partir do cartão do mapa), com pesquisa dentro do grupo. */
function vGrupo(nome) {
  const g = gruposMapa().find((x) => x.nome === nome);
  if (!g) { location.hash = "mapa"; return; }
  titulo(g.nome, true);
  const ordem = [...g.pessoas].sort(porUtilidade);
  const linha = (p) => linhaPessoa(p, { motivo: [subEntidade(p), `liga-te a ${plural(IX.contactos(p.id), "pessoa", "pessoas")}`].join(" · ") });
  const corpo = h("div");
  const procura = h("input", { type: "search", placeholder: `Procurar entre ${plural(g.n, "pessoa", "pessoas")}`, autocomplete: "off", "aria-label": "Procurar no grupo" });
  const desenhar = () => {
    const t = termosUteis(procura.value);
    if (!t.length) {
      corpo.replaceChildren(...nos([
        h("p", { class: "dica" }, h("a", { href: hashMapa(["eu", chaveGrupo(g.nome)]) }, "Ver no mapa")),
        bloco(`Todas (${ordem.length}) · ordenadas por utilidade`, ordem, linha, { mostrar: 12 }),
        g.orgs.length > 0 && bloco("Empresas e grupos", g.orgs, (e) => linhaEmpresa(e)),
      ]));
      return;
    }
    const l = [...g.pessoas, ...g.orgs].filter((e) => t.every((x) => IX.texto(e.id).includes(x)));
    corpo.replaceChildren(...nos([h("p", { class: "resumo" }, `${l.length} de ${g.n}`),
      bloco(null, l, (e) => linhaEntidade(e), { mostrar: 30 }) ?? h("p", { class: "centro" }, "Ninguém.")]));
  };
  procura.addEventListener("input", desenhar);
  mostrar(h("form", { class: "procura", role: "search", onsubmit: (ev) => { ev.preventDefault(); procura.blur(); } }, procura), corpo);
  desenhar();
}


/** Mapa à volta de uma pessoa: só as ligações dela. Em cima onde está/esteve; à esquerda eu; em baixo pessoas. */
function mapaPessoa(e) {
  const viz = IX.vizinhos(e.id);
  const orgs = viz.filter((v) => v.e.tipo !== "pessoa").sort((a, b) => (a.tempo === "passado") - (b.tempo === "passado")).slice(0, 5);
  const eu = viz.find((v) => v.e.e_eu);
  const gente = viz.filter((v) => v.e.tipo === "pessoa" && !v.e.e_eu).sort((a, b) => porUtilidade(a.e, b.e));
  const MAXP = 12, mostradas = gente.slice(0, MAXP), resto = gente.length - mostradas.length;
  if (!orgs.length && !gente.length && !eu) return null;
  const W = 400, H = mostradas.length > 3 ? 380 : 290, cx = W / 2, cy = 175;
  const pos = [];
  orgs.forEach((v, i) => { const a = -Math.PI / 2 + (i - (orgs.length - 1) / 2) * 0.78; pos.push({ v, x: cx + Math.cos(a) * 140, y: cy + Math.sin(a) * 120 }); });
  if (eu) pos.push({ v: eu, x: cx + Math.cos(Math.PI + 0.05) * 165, y: cy + Math.sin(Math.PI + 0.05) * 150 });
  const n1 = Math.ceil(mostradas.length / 2);
  mostradas.forEach((v, i) => {
    const anel = i < n1 ? 0 : 1, k = anel ? i - n1 : i, n = anel ? mostradas.length - n1 : n1;
    const a = Math.PI * (0.06 + 0.88 * (n === 1 ? 0.5 : (k + (anel ? 0.5 : 0)) / (n - (anel ? 0 : 1) || 1)));
    const r = anel ? 172 : 108;
    pos.push({ v, x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r * (anel ? 0.92 : 0.95) });
  });
  const svg = svgEl("svg", { viewBox: `0 0 ${W} ${H + 30}`, width: "100%", role: "group", "aria-label": "Ligações de " + e.nome });
  for (const { v, x, y } of pos) svg.append(svgEl("line", { x1: cx, y1: cy, x2: x, y2: y, stroke: "#b5bfca", "stroke-width": 1.3, "stroke-dasharray": v.tempo === "passado" ? "4 4" : "none" }));
  for (const { v, x, y } of pos) {
    const o = v.e, pass = v.tempo === "passado";
    let g;
    if (o.e_eu) {
      g = svgEl("g");
      g.append(svgEl("rect", { x: x - 30, y: y - 16, width: 60, height: 32, rx: 16, fill: "#14202e" }), textoSvg(x, y + 5, euNome, { "font-size": 13, "font-weight": 700, fill: "#fff" }));
    } else if (o.tipo === "pessoa") {
      g = discoPessoa(o, x, y, corNivel(o.id), 18);
      g.append(textoSvg(x, y + 32, primeiroNome(o), { "font-size": 11, fill: "#14202e" }));
    } else {
      g = svgEl("g");
      const empresa = o.tipo === "empresa", cor = empresa ? "var(--emp)" : "var(--ctx)";
      g.append(empresa
        ? svgEl("rect", { x: x - 17, y: y - 17, width: 34, height: 34, rx: 7, fill: "#fff", stroke: cor, "stroke-width": 2.5, "stroke-dasharray": pass ? "4 3" : "none" })
        : svgEl("rect", { x: x - 15, y: y - 15, width: 30, height: 30, rx: 4, transform: `rotate(45 ${x} ${y})`, fill: "#fff", stroke: cor, "stroke-width": 2.5, "stroke-dasharray": pass ? "4 3" : "none" }),
      textoSvg(x, y + 4, iniciaisNo(o), { "font-size": 10.5, "font-weight": 700, fill: empresa ? "#2b3c52" : "var(--ctx)" }),
      textoSvg(x, y + 33, o.nome.length > 20 ? o.nome.slice(0, 19) + "…" : o.nome, { "font-size": 11, fill: "#14202e" }),
      textoSvg(x, y + 46, v.rels[0] + (pass ? " (antes)" : ""), { "font-size": 9.5, fill: "#5d6b7a" }));
    }
    svg.append(noSvg(g, o.e_eu ? "mapa" : "ficha/" + o.id, o.e_eu ? euNome : `${o.nome}: ${v.rels.join(", ")}`));
  }
  svg.append(svgEl("circle", { cx, cy, r: 34, fill: "#fff", stroke: corNivel(e.id), "stroke-width": 4 }),
    textoSvg(cx, cy + 6, iniciaisNo(e), { "font-size": 16, "font-weight": 700, fill: "#14202e" }));
  if (resto > 0) svg.append(textoSvg(cx, H + 22, `+ ${plural(resto, "pessoa", "pessoas")} na lista abaixo`, { "font-size": 13, fill: "#2563c9", "font-weight": 600 }));
  return [h("div", { class: "mapa" }, svg),
    h("div", { class: "legenda" }, h("span", {}, h("i", { class: "n1" }), "conheces"), h("span", {}, h("i", { class: "n2" }), "2.º"), h("span", {}, h("i", { class: "n3" }), "3.º"),
      h("span", {}, h("i", { class: "q" }), "empresa"), h("span", {}, h("i", { class: "l" }), "grupo / local"), h("span", {}, "– – antes"))];
}

// ---------- ficha (pessoa, empresa/grupo, ou o meu perfil) ----------
function vFicha(id) {
  const e = porId(id);
  if (!e) { location.hash = "procurar"; return; }
  if (!e.e_eu) vistos.juntar(id);
  titulo(e.e_eu ? "O meu perfil" : nomeTipo[e.tipo] ?? "Ficha", true);
  const factos = rede.factos.filter((f) => f.entidade_id === id);
  const rels = ligacoesDe(id);
  const minhas = e.e_eu ? [] : comigo(id);
  const outras = rels.filter((r) => !minhas.includes(r));
  const ordemTempo = { atual: 0, futuro: 1, passado: 2 };
  const tipoOutro = (r) => outroLado(r, id)?.tipo === "pessoa" ? 1 : 0;
  outras.sort((a, b) => tipoOutro(a) - tipoOutro(b) || ordemTempo[a.tempo] - ordemTempo[b.tempo] || (PESO[b.forca] - PESO[a.forca])
    || IX.contactos(outroLado(b, id)?.id) - IX.contactos(outroLado(a, id)?.id));

  const linhaRel = (r) => {
    const o = porId(r.origem_id), d = porId(r.destino_id);
    const n = (x) => ({ id: x.id === id || x.e_eu ? null : x.id, nome: x.id === id ? (e.e_eu ? euNome : primeiroNome(e)) : nomeCurto(x) });
    return h("div", { class: "linha-item rel" + (r.tempo === "passado" ? " passado" : "") },
      h("span", { class: "corpo" }, fraseRelacao(n(o), r.tipo, n(d), { ligar: true }),
        metaRelacao(r) && h("span", { class: "sub" }, metaRelacao(r))),
      h("button", { class: "icone editar", "aria-label": "Editar ligação", onclick: () => editarRelacaoGravada(r, () => vFicha(id)) }, "✎"));
  };

  const novaNota = h("input", { placeholder: "Nova nota", enterkeyhint: "done", "aria-label": "Nova nota" });
  const gravarNota = async () => {
    const texto = novaNota.value.trim();
    if (!texto) return;
    const { error } = await sb.from("factos").insert({ entidade_id: id, texto });
    if (error) return aviso("Erro: " + error.message, true);
    await carregarRede(); aviso("Nota guardada"); vFicha(id);
  };
  novaNota.addEventListener("keydown", (ev) => { if (ev.key === "Enter") { ev.preventDefault(); gravarNota(); } });
  const secNotas = h("section", {},
    h("h3", {}, "Notas"),
    (factos.length > 0 || e.notas) && h("ul", { class: "notas" },
      e.notas && h("li", {}, h("span", { class: "texto-nota" }, e.notas)),
      factos.map((f) => h("li", {}, h("span", { class: "texto-nota" }, f.texto),
        h("button", { class: "icone", "aria-label": "Apagar nota", onclick: async () => {
          await sb.from("factos").delete().eq("id", f.id); await carregarRede(); aviso("Nota apagada"); vFicha(id);
        } }, "✕")))),
    h("div", { class: "linha" }, novaNota, h("button", { class: "sec fixo", onclick: gravarNota }, "Guardar")));

  const cabeca = h("div", { class: "cabeca" }, avatar(e),
    h("div", {}, h("h2", {}, e.e_eu ? euNome : e.nome, e.sem_nome && h("span", { class: "etiqueta" }, "sem nome"), !e.e_eu && grau(e.id)),
      [e.descricao, e.sector].filter(Boolean).length > 0 && h("p", { class: "sub" }, [e.descricao, e.sector].filter(Boolean).join(" · "))));
  const acoes = h("div", { class: "acoes-ficha" },
    h("button", { class: "sec", onclick: () => { sessionStorage.setItem("rascunho", (e.e_eu ? "Eu " : e.nome + " ")); location.hash = "captar"; } },
      "＋ Registar sobre " + (e.e_eu ? "mim" : primeiroNome(e))),
    !e.e_eu && h("button", { class: "sec", onclick: () => escolherParaJuntar(e) }, "Juntar com…"),
    h("button", { class: "sec", onclick: () => editarEntidadeGravada(e) }, "Editar"));

  /** Como chego lá: ligação direta, ou a quem pedir + caminho + outras pessoas que conheço ligadas a ela. */
  const comoChegar = () => {
    if (minhas.length) return h("section", {}, h("h3", {}, "Como chegas lá"), h("div", { class: "lista" }, minhas.map(linhaRel)));
    if (!Number.isFinite(nivelDe(id))) return h("section", {}, h("h3", {}, "Como chegas lá"),
      h("p", { class: "pequeno" }, "Sem caminho até ti. Regista como a conheces ou quem a conhece."));
    const pedir = IX.aQuemPedir(id);
    const outrasPontes = IX.pontes(id).map((v) => v.e).filter((p) => p.id !== pedir?.id).slice(0, 4);
    return h("section", {}, h("h3", {}, "Como chegas lá"),
      h("div", { class: "cartao caminho-cartao" },
        pedir ? h("p", { class: "pedir" }, "Pede a ", h("a", { href: "#ficha/" + pedir.id }, pedir.nome)) : h("p", { class: "pedir" }, viaDe(id)),
        linhaCaminho(id),
        outrasPontes.length > 0 && h("p", { class: "pequeno" }, "Também a conhecem: ",
          outrasPontes.map((p, i) => [i > 0 && ", ", h("a", { href: "#ficha/" + p.id }, p.nome)]))));
  };

  if (e.e_eu) {
    const orgs = outras.filter((r) => outroLado(r, id)?.tipo !== "pessoa");
    const pessoas = outras.filter((r) => outroLado(r, id)?.tipo === "pessoa");
    return mostrar(cabeca, acoes, secNotas,
      h("section", {}, h("h3", {}, "As minhas ligações"),
        h("p", { class: "pequeno" }, `${plural(orgs.length, "empresa ou grupo", "empresas e grupos")} · ${plural(pessoas.length, "pessoa", "pessoas")}. `,
          h("a", { href: "#mapa" }, "Ver no mapa")),
        bloco(null, orgs, linhaRel, { mostrar: 8 }), h("div", { style: "height:10px" }), bloco(null, pessoas, linhaRel, { mostrar: 8 })));
  }

  if (e.tipo !== "pessoa") {
    // Empresa / grupo / local: resumo, melhor entrada, quem está lá agora e quem esteve.
    const viz = IX.vizinhos(id);
    const gente = viz.filter((v) => v.e.tipo === "pessoa" && !v.e.e_eu);
    const ordenar = (l) => l.map((v) => v.e).sort((a, b) => nivelDe(a.id) - nivelDe(b.id) || a.nome.localeCompare(b.nome, "pt"));
    const agora = ordenar(gente.filter((v) => v.tempo !== "passado")), antes = ordenar(gente.filter((v) => v.tempo === "passado"));
    const relDe = new Map(gente.map((v) => [v.e.id, v.rels.join(", ")]));
    const entrada = agora[0] ?? antes[0];
    const orgsLig = outras.filter((r) => outroLado(r, id)?.tipo !== "pessoa" && !outroLado(r, id)?.e_eu);
    const corpo = h("div");
    const procura = gente.length <= 6 ? null : h("input", { type: "search", placeholder: "Procurar aqui dentro", autocomplete: "off", "aria-label": "Procurar nesta " + (nomeTipo[e.tipo] ?? "").toLowerCase() });
    const linha = (p) => linhaPessoa(p, { motivo: [relDe.get(p.id), p.descricao].filter(Boolean).join(" · ") });
    const desenhar = () => {
      const t = procura ? termosUteis(procura.value) : [];
      const filtra = (l) => t.length ? l.filter((p) => t.every((x) => IX.texto(p.id).includes(x))) : l;
      const a = filtra(agora), b = filtra(antes);
      corpo.replaceChildren(...nos([
        bloco(`Estão lá agora (${a.length})`, a, linha),
        bloco(`Estiveram lá (${b.length})`, b, linha),
        t.length > 0 && !a.length && !b.length && h("p", { class: "centro" }, "Ninguém."),
      ]));
    };
    procura?.addEventListener("input", desenhar);
    mostrar(cabeca,
      h("div", { class: "cartao resumo-org" },
        h("b", {}, plural(gente.length, "pessoa ligada", "pessoas ligadas")),
        h("span", { class: "sub" }, `${agora.length} ${agora.length === 1 ? "está" : "estão"} lá agora · ${antes.length} ${antes.length === 1 ? "esteve" : "estiveram"}`),
        minhas.length ? h("span", { class: "via direto" }, "Tu: ", minhas.map((r) => r.tipo + (r.tempo === "passado" ? " (antes)" : "")).join(", "))
          : entrada && (nivelDe(entrada.id) === 1 ? h("span", { class: "via direto" }, "Melhor entrada: conheces ", h("b", {}, entrada.nome))
            : IX.aQuemPedir(entrada.id) ? h("span", { class: "via" }, "Melhor entrada: pede a ", h("b", {}, IX.aQuemPedir(entrada.id).nome)) : viaDe(id))),
      acoes,
      procura && h("form", { class: "procura", role: "search", onsubmit: (ev) => { ev.preventDefault(); procura.blur(); } }, procura),
      corpo,
      orgsLig.length > 0 && h("section", {}, h("h3", {}, "Outras ligações"), h("div", { class: "lista" }, orgsLig.map(linhaRel))),
      secNotas);
    desenhar();
    return;
  }

  // Pessoa
  const pessoasLig = outras.filter((r) => outroLado(r, id)?.tipo === "pessoa");
  const orgsLig = outras.filter((r) => outroLado(r, id)?.tipo !== "pessoa");
  mostrar(cabeca, mapaPessoa(e), comoChegar(), acoes, secNotas,
    outras.length > 0 && h("section", {}, h("h3", {}, `Ligações (${outras.length})`),
      orgsLig.length > 0 && h("div", { class: "lista" }, orgsLig.map(linhaRel)),
      orgsLig.length > 0 && pessoasLig.length > 0 && h("div", { style: "height:10px" }),
      bloco(null, pessoasLig, linhaRel, { mostrar: 8 })));
}

// ---------- duplicados: rever um par de cada vez ----------
let ignorados = new Set();
const duplicadosDepois = [];
let revistos = 0;
async function marcarDiferentes(a, b) {
  const par = chavePar(a, b);
  ignorados = new Set([...ignorados, par]);
  const { error } = await sb.from("duplicados_ignorados").insert({ par });
  if (error) localStorage.setItem("dup-ignorados", JSON.stringify([...ignorados])); // tabela ainda não existe: fica neste aparelho
}
function porqueParecidos(a, b) {
  if (chaveNome(a.nome) === chaveNome(b.nome)) return "Mesmo nome.";
  const orgsA = new Set(IX.vizinhos(a.id).filter((v) => v.e.tipo !== "pessoa").map((v) => v.e.id));
  const comum = IX.vizinhos(b.id).find((v) => orgsA.has(v.e.id));
  return "Um nome contém o outro" + (comum ? `; os dois ligados a ${comum.e.nome}.` : ".");
}
function vDuplicados() {
  titulo("Duplicados", true);
  const ordem = (p) => duplicadosDepois.indexOf(chavePar(...p));
  const pares = [...IX.duplicados(ignorados)].sort((x, y) => ordem(x) - ordem(y));
  if (!pares.length) {
    return mostrar(h("div", { class: "vazio" }, h("p", {}, revistos ? "Tudo revisto ✓" : "Sem duplicados por rever ✓"), h("a", { class: "botao sec", href: "#procurar" }, "Voltar a Procurar")));
  }
  const [a, b] = pares[0];
  titulo(`Duplicado? ${revistos + 1} de ${revistos + pares.length}`, true);
  const lado = (x) => h("div", { class: "lado" }, avatar(x), h("b", {}, x.nome), h("span", { class: "sub" }, subEntidade(x)),
    h("ul", {}, IX.vizinhos(x.id).slice(0, 4).map((v) => h("li", {}, v.rels[0], " ", nomeCurto(v.e)))),
    h("a", { class: "pequeno", href: "#ficha/" + x.id }, "Ver ficha"));
  const proximo = () => { revistos++; vDuplicados(); };
  const ePessoa = a.tipo === "pessoa";
  mostrar(
    h("div", { class: "progresso", role: "progressbar", "aria-valuenow": revistos, "aria-valuemax": revistos + pares.length },
      h("div", { style: `width:${(revistos / (revistos + pares.length)) * 100}%` })),
    h("div", { class: "dup-par" }, lado(a), lado(b)),
    h("p", { class: "porque" }, "Porquê: " + porqueParecidos(a, b)),
    h("div", { class: "botoes" },
      h("button", { class: "principal largo", onclick: () => { juntarComDesfazer(a, b); proximo(); } }, ePessoa ? "São a mesma pessoa · juntar" : "São a mesma · juntar"),
      h("button", { class: "sec largo", onclick: async () => { await marcarDiferentes(a, b); aviso("Marcados como diferentes"); proximo(); } }, ePessoa ? "São pessoas diferentes" : "São diferentes"),
      h("button", { class: "texto largo", onclick: () => { duplicadosDepois.push(chavePar(a, b)); vDuplicados(); } }, "Decidir depois")),
    h("p", { class: "pequeno" }, "“Diferentes” fica guardado: não volta a perguntar, em nenhum aparelho."));
}

/** Volta a desenhar o ecrã atual depois de mudar a rede (ou salta para a entrada que ficou). */
function redesenharAtual(sai, fica) {
  if (sai && location.hash.includes(sai)) { location.hash = location.hash.replace(sai, fica); return; }
  router();
}

/** Ficha → "Juntar com…": procura a outra entrada pelo nome (sugere as parecidas). */
function escolherParaJuntar(e) {
  const procura = h("input", { type: "search", placeholder: "Nome da outra entrada", autocomplete: "off", enterkeyhint: "search", "aria-label": "Nome da outra entrada" });
  const lista = h("div", { class: "lista" });
  const sugeridas = IX.duplicados().filter((p) => p.some((x) => x.id === e.id)).map((p) => p.find((x) => x.id !== e.id));
  const desenhar = () => {
    const q = procura.value.trim();
    const l = (q ? procurarLocal(q) : sugeridas).filter((x) => x.id !== e.id && !x.e_eu).slice(0, 8);
    lista.hidden = !l.length;
    lista.replaceChildren(...l.map((x) => h("button", { type: "button", class: "linha-item", onclick: () => { f.fechar(); folhaJuntarOuLigar(e, x); } },
      avatar(x), h("span", { class: "corpo" }, h("b", {}, x.nome), h("span", { class: "sub" }, contextoCurto(x))), grau(x.id))));
  };
  const f = folha("Juntar " + primeiroNome(e) + " com…",
    h("p", { class: "pequeno" }, sugeridas.length ? "Parecidas com este nome. Ou procura outra:" : "Escreve o nome da outra entrada."),
    procura, h("div", { style: "height:8px" }), lista);
  procura.addEventListener("input", desenhar);
  desenhar();
  setTimeout(() => procura.focus(), 50);
}

const TIPOS_LIGACAO = {
  pessoas: ["conhece", "amigo de", "família de", "trabalha com", "sócio de"],
  pessoaOrg: ["trabalha em", "dono de", "trabalhou em", "cliente de", "membro de"],
  orgs: ["parceira de", "cliente de", "fornecedora de", "pertence a"],
};
function contextoCurto(e) {
  if (e.e_eu) return "";
  return IX.vizinhos(e.id).filter((v) => !v.e.e_eu).slice(0, 2).map((v) => v.rels[0] + " " + nomeCurto(v.e)).join(" · ") || e.descricao || nomeTipo[e.tipo];
}
/** A única forma de juntar duas entradas (ou de as ligar), venha de onde vier. */
function folhaJuntarOuLigar(a, b) {
  if (!a || !b) return;
  const f = folha("O que são um para o outro?");
  const mini = (e) => h("div", { class: "mini-ficha" }, avatar(e), h("b", {}, nomeCurto(e)), h("span", {}, contextoCurto(e)));
  const pessoas = [a, b].filter((x) => x.tipo === "pessoa").length;
  const tipos = TIPOS_LIGACAO[pessoas === 2 ? "pessoas" : pessoas === 1 ? "pessoaOrg" : "orgs"];
  const [o, d] = a.tipo === "pessoa" || b.tipo !== "pessoa" ? [a, b] : [b, a]; // "pessoa trabalha em empresa"
  const ed = { tipo: tipos[0] };
  const outro = h("input", { placeholder: "Outro tipo (ex.: padrinho de)", autocomplete: "off" });
  const formLigar = h("div", { class: "form-ligar", hidden: true },
    h("div", { class: "campo" }, h("span", {}, `${nomeCurto(o)} … ${nomeCurto(d)}`), segmentos(tipos.map((x) => [x, x]), ed.tipo, (v) => (ed.tipo = v))),
    outro,
    h("button", { class: "principal largo", onclick: async () => {
      const tipo = outro.value.trim() || ed.tipo;
      const { error } = await sb.from("relacoes").insert({ origem_id: o.id, destino_id: d.id, tipo, tempo: "atual", forca: "media" });
      if (error) return aviso("Erro: " + error.message, true);
      f.fechar(); await carregarRede(); redesenharAtual(); aviso(`Ligação criada: ${nomeCurto(o)} ${tipo} ${nomeCurto(d)}`);
    } }, "Guardar ligação"));
  const mesma = a.tipo === b.tipo && !a.e_eu && !b.e_eu;
  const opcao = (ic, tituloO, sub, onclick) => h("button", { type: "button", class: "opcao", onclick }, h("span", { class: "ico" }, ic),
    h("span", { class: "corpo" }, h("b", {}, tituloO), h("span", { class: "sub" }, sub)));
  junta(f.caixa,
    h("div", { class: "par" }, mini(a), h("span", { class: "elo" }, "⟷"), mini(b)),
    mesma && opcao("⧉", { pessoa: "São a mesma pessoa", empresa: "São a mesma empresa", grupo: "São o mesmo grupo", local: "São o mesmo local" }[a.tipo],
      "Junta as duas numa só, com todas as ligações e notas. Dá para desfazer.", () => { f.fechar(); juntarComDesfazer(a, b); }),
    opcao("↔", "Criar ligação entre eles", "Escolhe o tipo de ligação.", (ev) => { formLigar.hidden = false; ev.currentTarget.hidden = true; }),
    formLigar,
    mesma && IX.duplicados([]).some((p) => chavePar(...p) === chavePar(a, b)) && !ignorados.has(chavePar(a, b))
      && h("button", { class: "texto largo", onclick: async () => { f.fechar(); await marcarDiferentes(a, b); aviso("Marcados como diferentes"); redesenharAtual(); } }, "Não são a mesma"));
}

/** Junta logo no ecrã; só grava passados uns segundos, para dar para desfazer. */
function juntarComDesfazer(a, b) {
  const grauDe = (x) => ligacoesDe(x.id).length;
  const [fica, sai] = grauDe(a) >= grauDe(b) ? [a, b] : [b, a];
  // "Tecelagem Sol" e "Tecelagem Sol Lda": fica o nome mais curto.
  const nome = chaveNome(fica.nome) === chaveNome(sai.nome) && sai.nome.length < fica.nome.length ? sai.nome : fica.nome;
  const antes = structuredClone(rede);
  const nomeAntes = fica.nome;
  for (const r of rede.relacoes) { if (r.origem_id === sai.id) r.origem_id = fica.id; if (r.destino_id === sai.id) r.destino_id = fica.id; }
  rede.relacoes = rede.relacoes.filter((r) => r.origem_id !== r.destino_id);
  for (const x of rede.factos) if (x.entidade_id === sai.id) x.entidade_id = fica.id;
  rede.entidades = rede.entidades.filter((e) => e.id !== sai.id);
  fica.nome = nome;
  reindexar();
  if (!location.hash.startsWith("#duplicados")) redesenharAtual(sai.id, fica.id);
  let gravado = false;
  const gravar = async () => {
    if (gravado) return; gravado = true;
    removeEventListener("pagehide", gravar);
    const { error } = await sb.rpc("fundir_entidades", { manter: fica.id, remover: sai.id });
    if (!error && nome !== nomeAntes) await sb.from("entidades").update({ nome }).eq("id", fica.id);
    if (error) { aviso("Erro a juntar: " + error.message, true); await carregarRede(); redesenharAtual(); return; }
    await carregarRede(); // o ecrã já mostra o resultado; só sincroniza
  };
  addEventListener("pagehide", gravar);
  const t = setTimeout(gravar, 5000);
  avisoComAcao("Juntado em " + nome, "Desfazer", () => {
    if (gravado) return; gravado = true; clearTimeout(t); removeEventListener("pagehide", gravar);
    rede = antes; reindexar();
    if (location.hash.startsWith("#duplicados")) revistos = Math.max(0, revistos - 1);
    redesenharAtual();
  });
}
function avisoComAcao(msg, rotulo, acao) {
  const a = document.getElementById("aviso");
  a.replaceChildren(h("span", {}, msg), h("button", { type: "button", onclick: () => { a.hidden = true; acao(); } }, rotulo));
  a.className = "com-acao"; a.hidden = false;
  clearTimeout(avisoT); avisoT = setTimeout(() => (a.hidden = true), 5000);
}

function editarRelacaoGravada(r, depois) {
  const o = porId(r.origem_id), d = porId(r.destino_id);
  const f = folha("Ligação");
  const ed = { tipo: r.tipo, tempo: r.tempo, forca: r.forca };
  const tipo = h("input", { value: r.tipo });
  const contexto = h("input", { value: r.contexto ?? "" });
  const nota = h("input", { value: r.nota ?? "" });
  const data = h("input", { value: r.data ?? "", placeholder: "ex.: 2019, desde 2021" });
  junta(f.caixa,
    h("p", {}, fraseRelacao({ nome: nomeCurto(o) }, r.tipo, { nome: nomeCurto(d) })),
    campo("Relação", tipo),
    h("div", { class: "campo" }, h("span", {}, "Quando"), segmentos([["passado", "Passado"], ["atual", "Agora"], ["futuro", "Futuro"]], ed.tempo, (v) => (ed.tempo = v))),
    campo("Data", data), campo("Onde / como", contexto), campo("Porque interessa", nota),
    h("div", { class: "folha-acoes" },
      h("button", { class: "texto perigo", onclick: async () => {
        if (!confirm("Apagar esta ligação?")) return;
        const { error } = await sb.from("relacoes").delete().eq("id", r.id);
        if (error) return aviso("Erro: " + error.message, true);
        f.fechar(); await carregarRede(); aviso("Ligação apagada"); depois();
      } }, "Apagar"),
      h("button", { class: "principal", onclick: async () => {
        const { error } = await sb.from("relacoes").update({ tipo: tipo.value.trim() || r.tipo, tempo: ed.tempo, forca: ed.forca,
          contexto: contexto.value.trim() || null, nota: nota.value.trim() || null, data: data.value.trim() || null }).eq("id", r.id);
        if (error) return aviso("Erro: " + error.message, true);
        f.fechar(); await carregarRede(); aviso("Guardado"); depois();
      } }, "Guardar")));
}

function editarEntidadeGravada(e) {
  const f = folha(e.e_eu ? "O meu perfil" : "Editar");
  let tipo = e.tipo;
  const nome = h("input", { value: e.e_eu ? euNome : e.nome, disabled: e.e_eu });
  const desc = h("input", { value: e.descricao ?? "" });
  const sector = h("input", { value: e.sector ?? "" });
  const caixaSector = campo("Sector", sector); caixaSector.hidden = tipo !== "empresa";
  const notas = h("textarea", { rows: 3 }, e.notas ?? "");
  const semNome = h("input", { type: "checkbox", checked: e.sem_nome });
  junta(f.caixa,
    !e.e_eu && campo("Nome", nome),
    !e.e_eu && segmentos(TIPOS.map(([v, t]) => [v, t.split(" /")[0]]), tipo, (v) => { tipo = v; caixaSector.hidden = v !== "empresa"; }),
    campo(e.e_eu ? "O que faço" : "O que faz", desc), caixaSector,
    campo("Notas livres", notas),
    !e.e_eu && e.sem_nome && h("label", { class: "check" }, semNome, "Ainda não sei o nome"),
    h("div", { class: "folha-acoes" }, h("span"), h("button", { class: "principal", onclick: async () => {
      const { error } = await sb.from("entidades").update({ nome: e.e_eu ? e.nome : (nome.value.trim() || e.nome), tipo, sem_nome: semNome.checked,
        descricao: desc.value.trim() || null, sector: tipo === "empresa" ? sector.value.trim() || null : null,
        notas: notas.value.trim() || null, atualizado_em: new Date().toISOString() }).eq("id", e.id);
      if (error) return aviso("Erro: " + error.message, true);
      f.fechar(); await carregarRede(); aviso("Guardado"); vFicha(e.id);
    } }, "Guardar")),
    !e.e_eu && [
      h("h3", {}, "É um duplicado?"),
      h("button", { class: "sec largo", onclick: () => { f.fechar(); escolherParaJuntar(e); } }, "Juntar com outra entrada…"),
      h("h3", {}, "Apagar"),
      h("button", { class: "perigo largo", onclick: async () => {
        if (!confirm(`Apagar «${e.nome}» com todas as ligações e notas? Não dá para desfazer.`)) return;
        const { error } = await sb.from("entidades").delete().eq("id", e.id);
        if (error) return aviso("Erro: " + error.message, true);
        f.fechar(); await carregarRede(); aviso("Apagado"); location.hash = "procurar";
      } }, "Apagar " + e.nome)],
  );
}

// ---------- mais ----------
function vMais() {
  titulo("Mais");
  const item = (href, t, sub, onclick) => h("a", { class: "linha-item", href, onclick },
    h("span", { class: "corpo" }, h("b", {}, t), sub && h("span", { class: "sub" }, sub)), h("span", { class: "seta" }, "›"));
  mostrar(h("div", { class: "lista" },
    item("#ficha/" + euId, "O meu perfil", "Onde trabalhas e trabalhaste. Ajuda a IA a perceber “comigo na X”."),
    item("#feedback", "Feedback", "Ver e copiar as notas sobre a app."),
    item("#importar", "Importar", "Carregar um ficheiro de importação."),
    item("#", "Exportar tudo", "Cópia completa da tua rede (JSON).", async (ev) => {
      ev.preventDefault();
      await carregarRede();
      const blob = new Blob([JSON.stringify({ exportado_em: new Date().toISOString(), ...rede }, null, 2)], { type: "application/json" });
      h("a", { href: URL.createObjectURL(blob), download: `rede-${new Date().toISOString().slice(0, 10)}.json` }).click();
    }),
    item("#", "Sair", null, (ev) => { ev.preventDefault(); sair(); })));
}

// ---------- importar ----------
function vImportar() {
  const ficheiro = h("input", { type: "file", accept: ".json,application/json" });
  const caixa = h("textarea", { placeholder: "…ou cola aqui o conteúdo do ficheiro" });
  const estado = h("p", { class: "pequeno" });
  const botao = h("button", { onclick: async () => {
    let dados;
    try {
      const texto = ficheiro.files[0] ? await ficheiro.files[0].text() : caixa.value;
      dados = JSON.parse(texto);
      if (dados.formato !== "rede-importacao-v1" || !Array.isArray(dados.capturas)) throw new Error("formato desconhecido");
    } catch (e) { return aviso("Ficheiro inválido: " + e.message, true); }
    botao.disabled = true;
    let novas = 0, rels = 0, reaproveitadas = 0;
    for (const cap of dados.capturas) {
      // Quem já existe na rede (mesmo nome e tipo) é reaproveitado em vez de duplicado.
      const existentes = new Map(rede.entidades.filter((e) => !e.e_eu).map((e) => [e.tipo + "|" + normalizar(e.nome).trim(), e.id]));
      for (const e of cap.entidades) {
        const id = existentes.get(e.tipo + "|" + normalizar(e.nome).trim());
        if (id && !e.id) { e.id = id; reaproveitadas++; }
      }
      // Ligações que já existem (mesmas pontas e tipo) não são repetidas.
      const idDe = (ref) => ref === "eu" ? euId : cap.entidades.find((e) => e.ref === ref)?.id;
      const ja = new Set(rede.relacoes.map((r) => `${r.origem_id}|${r.destino_id}|${normalizar(r.tipo)}`));
      cap.relacoes = cap.relacoes.filter((r) => !ja.has(`${idDe(r.origem)}|${idDe(r.destino)}|${normalizar(r.tipo)}`));
      const { data, error } = await sb.rpc("gravar_captura", { p: cap });
      if (error) { botao.disabled = false; return aviso("Erro a importar: " + error.message, true); }
      novas += data.entidades_novas; rels += data.relacoes;
      await carregarRede();
    }
    estado.textContent = `Importado: ${novas} entidades novas, ${reaproveitadas} já existentes, ${rels} ligações.`;
    aviso("Importado ✓");
  } }, "Importar");
  titulo("Importar", true);
  mostrar(
    h("p", { class: "pequeno" }, "Escolhe um ficheiro de importação (.json). Pessoas e empresas que já tens, com o mesmo nome, não são duplicadas."),
    ficheiro, h("div", { style: "height:8px" }), caixa, h("div", { class: "acoes" }, botao), estado);
}

// ---------- feedback ----------
function abrirFeedback() {
  const ecra = location.hash.slice(1).split("/")[0] || "captar";
  const caixa = h("textarea", { rows: 4, placeholder: "O que está mal, o que falta, ideias…" });
  const f = folha("Feedback sobre a app",
    h("p", { class: "pequeno" }, "Fica guardado com o ecrã onde estás (" + ecra + ")."),
    caixa,
    h("div", { class: "folha-acoes" }, h("span"),
      h("button", { class: "principal", onclick: async () => {
        if (!caixa.value.trim()) return;
        const { error } = await sb.from("feedback").insert({ texto: caixa.value.trim(), ecra });
        if (error) return aviso("Erro: " + error.message, true);
        f.fechar(); aviso("Obrigado, guardado");
      } }, "Guardar")));
  caixa.focus();
}

async function vFeedback() {
  titulo("Feedback", true);
  const { data, error } = await sb.from("feedback").select("*").order("criado_em", { ascending: false });
  if (error) return mostrar(h("p", { class: "erro" }, error.message));
  const abertos = data.filter((f) => !f.resolvido);
  const texto = abertos.map((f) => `- [${f.ecra ?? ""}] ${f.texto} (${new Date(f.criado_em).toLocaleDateString("pt-PT")})`).join("\n");
  mostrar(
    h("p", { class: "pequeno" }, `${abertos.length} por tratar`),
    h("div", { class: "acoes" },
      h("button", { onclick: abrirFeedback }, "Novo"),
      abertos.length > 0 && h("button", { class: "sec", onclick: async () => {
        await navigator.clipboard.writeText(texto); aviso("Copiado: cola na conversa com o Claude");
      } }, "Copiar tudo")),
    data.length === 0 && h("p", { class: "centro" }, "Ainda sem feedback."),
    data.map((f) => h("div", { class: "cartao" + (f.resolvido ? " off" : "") },
      h("p", {}, f.texto),
      h("p", { class: "pequeno" }, [f.ecra, new Date(f.criado_em).toLocaleString("pt-PT")].filter(Boolean).join(" · ")),
      h("div", { class: "acoes" },
        h("button", { class: "peq sec", onclick: async () => {
          await sb.from("feedback").update({ resolvido: !f.resolvido }).eq("id", f.id); vFeedback();
        } }, f.resolvido ? "Reabrir" : "Marcar tratado"),
        h("button", { class: "peq perigo", onclick: async () => {
          if (!confirm("Apagar este feedback?")) return;
          await sb.from("feedback").delete().eq("id", f.id); vFeedback();
        } }, "Apagar")))),
  );
}

// ---------- arranque ----------
// Teclado aberto no telemóvel: esconde o menu de baixo; volta um instante depois de sair, para não ficar por baixo do dedo.
let tTeclado;
addEventListener("focusin", (ev) => { if (ev.target.matches?.("main input, main textarea")) { clearTimeout(tTeclado); document.body.classList.add("teclado"); } });
addEventListener("focusout", () => { clearTimeout(tTeclado); tTeclado = setTimeout(() => document.body.classList.remove("teclado"), 400); });
document.getElementById("btn-feedback").addEventListener("click", abrirFeedback);
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js");
sb.auth.onAuthStateChange((ev) => { if (ev === "SIGNED_OUT") ecraLogin(); });
arrancar().catch((e) => mostrar(h("p", { class: "erro" }, "Erro: " + e.message)));
