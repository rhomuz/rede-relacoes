import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from "./config.js";
import { encontrarCaminhos, filtrarEntidades } from "./lib/caminhos.js";
import { mencionadas, normalizar } from "./lib/candidatos.js";
import { niveis, vizinhos, circulos, dispor, disporGrupos, sectorLargo, SECTORES, duplicados, chaveNome, chavePar } from "./lib/mapa.js";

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
let pronto = false;
let proposta = null; // { texto, dados, respostas, daFila }
const porId = (id) => rede.entidades.find((e) => e.id === id);

async function carregarRede() {
  const [e, r, f] = await Promise.all([
    sb.from("entidades").select("*").order("nome"),
    sb.from("relacoes").select("*"),
    sb.from("factos").select("*").order("criado_em"),
  ]);
  for (const x of [e, r, f]) if (x.error) throw x.error;
  rede = { entidades: e.data, relacoes: r.data, factos: f.data };
  euId = rede.entidades.find((x) => x.e_eu)?.id ?? null;
  NIVEL = niveis(rede.relacoes, euId);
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
const VOLTAR = new Set(["ficha", "confirmar", "importar", "feedback"]);
function router() {
  if (!pronto) return;
  document.querySelector(".folha-fundo")?.remove(); document.body.classList.remove("com-folha");
  let [v, arg] = location.hash.slice(1).split("/");
  if (v === "lista" || v === "pesquisar") v = "procurar";
  const separador = { captar: "captar", confirmar: "captar", procurar: "procurar", ficha: "procurar", mais: "mais", importar: "mais", feedback: "mais" }[v] ?? "captar";
  for (const a of document.querySelectorAll("#menu a")) a.classList.toggle("ativo", a.dataset.v === separador);
  const vistas = { captar: vCaptar, confirmar: vConfirmar, procurar: vProcurar, ficha: vFicha, mais: vMais, feedback: vFeedback, importar: vImportar };
  const semMenu = v === "confirmar";
  document.body.classList.toggle("sem-menu", semMenu);
  document.body.classList.toggle("escuro", v === "procurar");
  document.querySelector('meta[name="theme-color"]').content = v === "procurar" ? "#0d1726" : "#f4f5f7";
  if (v !== "procurar") redesenharProcurar = null;
  document.getElementById("menu").hidden = semMenu;
  (vistas[v] ?? vCaptar)(arg && decodeURIComponent(arg));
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

// ---------- procurar (lista + pesquisa juntas) ----------
const PALAVRAS_VAZIAS = new Set(("quem me mim pode podem poderia apresenta apresentar apresente apresentam faz fazer chegar " +
  "a as o os ao aos à às da de do das dos na no nas nos em um uma uns umas alguem alguém conheco conheço conhece conhecemos " +
  "preciso precisava quero queria que e ou para com por sobre empresa empresas pessoa pessoas tenho sabe percebe trabalha trabalham " +
  "lá la ai aí algum alguma onde qual quais é").split(" ").map(normalizar));
function termosUteis(q) { return normalizar(q).split(/[^a-z0-9]+/).filter((p) => p && !PALAVRAS_VAZIAS.has(p)); }

/** Pesquisa local, sem IA: nomes, descrições, sectores, notas e factos. */
function procurarLocal(q) {
  const termos = termosUteis(q);
  if (!termos.length) return [];
  const factosPor = new Map();
  for (const f of rede.factos) factosPor.set(f.entidade_id, (factosPor.get(f.entidade_id) ?? "") + " " + f.texto);
  const alvo = (e) => normalizar([e.nome, e.descricao, e.sector, e.notas, factosPor.get(e.id)].join(" "));
  const raiz = (t) => t.length > 5 ? t.slice(0, t.length - 2) : t; // "designer" encontra "design"
  const lista = rede.entidades.filter((e) => !e.e_eu);
  let r = lista.filter((e) => termos.every((t) => alvo(e).includes(raiz(t))));
  if (!r.length) r = mencionadas(lista, q);
  if (!r.length) r = lista.filter((e) => termos.some((t) => t.length >= 4 && alvo(e).includes(raiz(t))));
  // Nome primeiro, depois o resto.
  const noNome = (e) => termos.some((t) => normalizar(e.nome).includes(t)) ? 0 : 1;
  const prox = new Map(r.slice(0, 40).map((e) => [e.id, proximidade(e.id)]));
  return r.sort((a, b) => noNome(a) - noNome(b) || (prox.get(b.id) ?? 0) - (prox.get(a.id) ?? 0) || a.nome.localeCompare(b.nome, "pt"));
}

/** 0 a 1: quão perto de mim está (para ordenar resultados). */
function proximidade(id) {
  const d = ligadoDireto(id);
  if (d) return 1 + (PESO[d.forca] ?? 0) / 10;
  return melhorCaminho(id)?.pontuacao ?? 0;
}
function ligacoesDe(id) { return rede.relacoes.filter((r) => r.origem_id === id || r.destino_id === id); }
const outroLado = (r, id) => porId(r.origem_id === id ? r.destino_id : r.origem_id);
function ligadoDireto(id) { return ligacoesDe(id).find((r) => r.origem_id === euId || r.destino_id === euId); }
function melhorCaminho(id) {
  if (id === euId) return null;
  return encontrarCaminhos(rede, euId, [id], { porAlvo: 3 })[0] ?? null;
}
/** Linha de "como chego lá" para mostrar debaixo de um resultado. */
function resumoCaminho(id) {
  const dir = ligadoDireto(id);
  if (dir) return h("span", { class: "via direto" }, "Conheces diretamente");
  const c = melhorCaminho(id);
  if (!c) return h("span", { class: "via nenhum" }, "Sem caminho até ti");
  const meio = c.nos.slice(1, -1).map(porId).filter((x) => x?.tipo === "pessoa").map(nomeCurto);
  return h("span", { class: "via" }, "Pede a ", h("b", {}, meio.join(" → ") || nomeCurto(porId(c.nos[1]))));
}

function linhaEntidade(e, { motivo, caminho = false } = {}) {
  const pessoasLa = e.tipo !== "pessoa"
    ? ligacoesDe(e.id).map((r) => outroLado(r, e.id)).filter((x) => x && x.tipo === "pessoa" && !x.e_eu).map((x) => x.nome) : [];
  return h("a", { class: "linha-item", href: "#ficha/" + e.id },
    avatar(e),
    h("span", { class: "corpo" },
      h("b", {}, e.nome, e.sem_nome && h("span", { class: "etiqueta" }, "sem nome")),
      h("span", { class: "sub" }, motivo || [e.descricao, e.sector].filter(Boolean).join(" · ") || nomeTipo[e.tipo]),
      pessoasLa.length > 0 && h("span", { class: "sub" }, "👤 " + pessoasLa.slice(0, 3).join(", ") + (pessoasLa.length > 3 ? ` +${pessoasLa.length - 3}` : "")),
      caminho && resumoCaminho(e.id)),
    h("span", { class: "seta", "aria-hidden": "true" }, "›"));
}

// ---------- procurar: mapa da rede com o utilizador no centro ----------
let estadoProcura = { q: "", sector: "", ia: null, pilha: [] };
const recentes = {
  ler: () => JSON.parse(localStorage.getItem("pesquisas") ?? "[]"),
  juntar(q) { q = q.trim(); if (q.length < 2) return; localStorage.setItem("pesquisas", JSON.stringify([q, ...this.ler().filter((x) => x !== q)].slice(0, 6))); },
};
const dupIgnorados = {
  ler: () => new Set(JSON.parse(localStorage.getItem("dup-ignorados") ?? "[]")),
  juntar(k) { localStorage.setItem("dup-ignorados", JSON.stringify([...this.ler(), k])); },
};
const rotuloNo = (e) => {
  if (e.e_eu) return euNome;
  if (e.tipo !== "pessoa" || e.sem_nome) return e.nome;
  const p = e.nome.split(/\s+/);
  return p.length > 1 ? `${p[0]} ${p[p.length - 1][0]}.` : e.nome;
};
const iniciaisNo = (e) => e.tipo === "pessoa" ? iniciais(e.nome) : (e.nome.replace(/[^\p{L}\p{N} ]/gu, "").split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]).join("") || "?").toUpperCase();
const svgEl = (n, a = {}) => { const x = document.createElementNS("http://www.w3.org/2000/svg", n); for (const k in a) x.setAttribute(k, a[k]); return x; };

/** Cada grupo à volta de mim é mancha leve (aberto) ou círculo fechado. Grupos grandes começam fechados. */
const modoGrupo = {
  ler: () => JSON.parse(localStorage.getItem("modo-grupos") ?? "{}"),
  definir(nome, modo) { localStorage.setItem("modo-grupos", JSON.stringify({ ...this.ler(), [nome]: modo })); },
  fechado(c) { const m = this.ler()[c.nome]; return m ? m === "fechado" : c.membros.length > 40; },
};
/** O que está no centro do mapa e à volta. */
function vistaMapa() {
  const topo = estadoProcura.pilha.at(-1) ?? { id: euId };
  if (topo.circulo) {
    const c = circulos(rede, euId).circulos.find((x) => x.nome === topo.circulo);
    if (!c) { estadoProcura.pilha.pop(); return vistaMapa(); }
    return { circulo: c, itens: c.membros.map((v) => ({ v })) };
  }
  const centro = porId(topo.id);
  if (!centro) { estadoProcura.pilha = []; return vistaMapa(); }
  if (centro.id !== euId) return { centro, itens: vizinhos(rede, centro.id).map((v) => ({ v })) };
  const { circulos: cs, soltos } = circulos(rede, euId);
  const itens = [];
  for (const c of cs) {
    if (modoGrupo.fechado(c)) itens.push({ c });
    else for (const v of c.membros) itens.push({ v, grupo: c.nome });
  }
  return { centro, itens: [...itens, ...soltos.map((v) => ({ v }))] };
}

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
  } }, icone('<circle cx="10.5" cy="10.5" r="6.5" fill="none" stroke="currentColor" stroke-width="2"/><path d="M15.5 15.5L21 21" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>', 20), entrada);
  const chips = h("div", { class: "chips-sector" });
  const trilho = h("div", { class: "trilho" });
  const mapa = h("div", { class: "mapa", "aria-label": "Mapa da rede" });
  const legenda = h("div", { class: "legenda-mapa" },
    h("span", {}, h("i", { class: "n1" }), "conheces"), h("span", {}, h("i", { class: "n2" }), "2.º nível"),
    h("span", {}, h("i", { class: "n3" }), "3.º nível"), h("span", {}, h("i", { class: "n4" }), "4.º+"), h("span", {}, "– – passado"));
  const res = h("div", { class: "folha-lista", "aria-live": "polite" });
  res.addEventListener("click", (ev) => { if (ev.target.closest("a.linha-item")) recentes.juntar(entrada.value); });

  async function perguntarIA() {
    const q = estadoProcura.q.trim();
    if (!q) return;
    res.replaceChildren(h("p", { class: "centro" }, "A perguntar à IA…"));
    try { estadoProcura.ia = { q, ...(await chamarFuncao("pesquisar", { pergunta: q })) }; }
    catch (e) { estadoProcura.ia = { q, erro: e.message, alvos: [] }; }
    desenhar();
  }
  const ir = (passo) => { estadoProcura.pilha.push(passo); estadoProcura.q = ""; estadoProcura.sector = ""; entrada.value = ""; desenhar(); window.scrollTo({ top: 0, behavior: "smooth" }); };
  const voltarA = (k) => { estadoProcura.pilha = estadoProcura.pilha.slice(0, k); desenhar(); };

  /** Ids que correspondem à pesquisa ou ao sector (para acender o mapa). */
  function alvos() {
    if (estadoProcura.sector) return rede.entidades.filter((e) => sectorLargo(e) === estadoProcura.sector);
    const q = estadoProcura.q.trim();
    if (!q) return null;
    const ia = estadoProcura.ia?.q === q ? estadoProcura.ia.alvos.map((a) => porId(a.id)).filter(Boolean) : [];
    return [...procurarLocal(q), ...ia];
  }

  function desenharChips() {
    const conta = new Map();
    for (const e of rede.entidades) { const s = sectorLargo(e); if (s) conta.set(s, (conta.get(s) ?? 0) + 1); }
    chips.replaceChildren(...SECTORES.map(([s]) => s).filter((s) => conta.has(s)).sort((a, b) => conta.get(b) - conta.get(a))
      .map((s) => h("button", { type: "button", class: "chip-sector" + (estadoProcura.sector === s ? " on" : ""), onclick: () => {
        estadoProcura.sector = estadoProcura.sector === s ? "" : s; estadoProcura.q = ""; entrada.value = ""; estadoProcura.pilha = []; desenhar();
      } }, s, h("b", {}, conta.get(s)))));
  }

  function desenharTrilho() {
    const p = estadoProcura.pilha;
    if (!p.length) { trilho.replaceChildren(h("span", {}, "Toca para explorar · mantém e arrasta para juntar ou ligar")); return; }
    const nome = (x) => x.circulo ?? nomeCurto(porId(x.id));
    trilho.replaceChildren(...nos([
      h("button", { type: "button", onclick: () => voltarA(0) }, "← " + euNome),
      p.map((x, k) => [h("span", {}, "›"), k === p.length - 1 ? h("b", {}, nome(x)) : h("button", { type: "button", onclick: () => voltarA(k + 1) }, nome(x))]),
    ]));
  }

  function desenharMapa(acesos) {
    const W = mapa.clientWidth || Math.min(innerWidth, 640), H = Math.round(W * 1.1);
    mapa.style.height = H + "px";
    const { centro, circulo, itens } = vistaMapa();
    // Plano virtual maior quando há muitos pontos; começa encaixado no ecrã e dá para fazer zoom.
    const k = Math.max(1, Math.sqrt(itens.length / 22));
    const PW = Math.round(W * k), PH = Math.round(H * k);
    const svg = svgEl("svg", { viewBox: `0 0 ${PW} ${PH}`, width: PW, height: PH, "aria-hidden": "true" });
    const cx = PW / 2, cy = PH / 2, R = Math.min(PW, PH) / 2 - 30;
    for (const f of [0.55, 0.8, 0.95]) svg.append(svgEl("circle", { class: "anel", cx, cy, r: R * f }));
    const filtrar = !!acesos;
    const corresponde = (id) => acesos?.has(id);
    // Quem está no caminho até cada alvo (para acender também a pessoa a quem pedir).
    const noCaminho = new Set();
    if (acesos) for (const id of [...acesos].slice(0, 30)) for (const n of melhorCaminho(id)?.nos ?? []) noCaminho.add(n);
    const perto = (id) => corresponde(id) || noCaminho.has(id) || vizinhos(rede, id).some((w) => corresponde(w.e.id));
    const chave = (i) => i.c ? "c:" + i.c.nome : i.v.e.id;
    const tamGrupo = new Map(); for (const i of itens) if (i.grupo) tamGrupo.set(i.grupo, (tamGrupo.get(i.grupo) ?? 0) + 1);
    const { pos, manchas } = disporGrupos(itens.map((i) => ({
      chave: chave(i), grupo: i.grupo, tipo: i.c ? "circulo" : i.v.e.tipo === "pessoa" ? "pessoa" : "outro",
      tamanho: i.c ? 40 + Math.sqrt(i.c.membros.length) * 4 : i.grupo ? (tamGrupo.get(i.grupo) > 12 ? 34 : 26) : 30,
      rotulo: i.grupo && tamGrupo.get(i.grupo) > 12 ? 0 : Math.min((i.c ? i.c.nome : rotuloNo(i.v.e)).length, 16) * 6.2,
    })), PW, PH);
    const nosEl = [];
    // Manchas: a empresa como fundo leve; toca no nome para a fechar em círculo.
    for (const m of manchas) {
      const membros = itens.filter((i) => i.grupo === m.grupo);
      const ok = !filtrar || membros.some((i) => perto(i.v.e.id));
      const mx = cx + m.x, my = cy + m.y;
      const ang = Math.atan2(m.y, m.x), r = Math.hypot(m.x, m.y);
      const qx = (cx + mx) / 2 + Math.cos(ang + Math.PI / 2) * r * 0.08, qy = (cy + my) / 2 + Math.sin(ang + Math.PI / 2) * r * 0.08;
      svg.append(svgEl("path", { class: "aresta n1 grupo" + (ok ? "" : " apagada"), d: `M${cx},${cy} Q${qx},${qy} ${mx},${my}` }));
      svg.append(svgEl("circle", { class: "mancha" + (ok ? "" : " apagada"), cx: mx, cy: my, r: m.r }));
      const rot = h("button", { type: "button", class: "rotulo-mancha" + (ok ? "" : " apagado"), onclick: () => menuGrupo(m.grupo, membros.length) },
        m.grupo, h("b", {}, membros.length));
      rot.style.left = mx + "px"; rot.style.top = my - m.r + "px";
      nosEl.push(rot);
    }
    itens.forEach((i, n) => {
      const p = pos.get(chave(i)); const x = cx + p.x, y = cy + p.y;
      const ok = !filtrar || (i.c ? i.c.membros.some((m) => perto(m.e.id)) : perto(i.v.e.id));
      if (!i.grupo) {
        const ang = Math.atan2(p.y, p.x), r = Math.hypot(p.x, p.y);
        const mx = (cx + x) / 2 + Math.cos(ang + Math.PI / 2) * r * 0.08, my = (cy + y) / 2 + Math.sin(ang + Math.PI / 2) * r * 0.08;
        const nivelAresta = i.c ? 1 : Math.max(nivelDe(i.v.e.id), centro ? nivelDe(centro.id) : 1, 1);
        svg.append(svgEl("path", { class: "aresta n" + Math.min(nivelAresta, 4) + (ok ? "" : " apagada"), d: `M${cx},${cy} Q${mx},${my} ${x},${y}`,
          "stroke-dasharray": !i.c && i.v.tempo === "passado" ? "4 4" : "" }));
      }
      let no;
      if (i.c) {
        const tam = Math.round(40 + Math.sqrt(i.c.membros.length) * 4);
        no = h("button", { type: "button", class: "no circulo" + (ok ? (filtrar ? " aceso" : "") : " apagado"), "aria-label": `${i.c.nome}, ${i.c.membros.length}`,
          onclick: () => ir({ circulo: i.c.nome }) },
          h("span", { class: "disco", style: `width:${tam}px;height:${tam}px` }, i.c.membros.length), h("span", { class: "nome" }, i.c.nome));
      } else {
        const e = i.v.e;
        const grande = i.grupo && tamGrupo.get(i.grupo) > 12;
        no = h("button", { type: "button", class: `no ${e.tipo} ${e.e_eu ? "eu" : classeNivel(e.id)}${i.grupo ? " membro" : ""}${grande ? " so-perto" : ""}${i.v.tempo === "passado" ? " passado" : ""}${ok ? "" : " apagado"}${filtrar && corresponde(e.id) ? " aceso" : ""}`,
          "aria-label": e.e_eu ? euNome : e.nome, "data-id": e.id, onclick: () => (e.e_eu ? voltarA(0) : ir({ id: e.id })) },
          h("span", { class: "disco" }, e.e_eu ? euNome : iniciaisNo(e)), !e.e_eu && h("span", { class: "nome" }, rotuloNo(e)));
      }
      no.style.left = x + "px"; no.style.top = y + "px"; no.style.animationDelay = Math.min(n, 60) * 10 + "ms";
      nosEl.push(no);
    });
    const c = circulo
      ? h("div", { class: "centro circulo" }, h("span", { class: "disco" }, circulo.membros.length), h("span", { class: "nome" }, circulo.nome))
      : h("button", { type: "button", class: "centro " + centro.tipo + (centro.e_eu ? " eu" : ""), "data-id": centro.id, "aria-label": "Abrir ficha de " + nomeCurto(centro),
          onclick: () => { location.hash = "ficha/" + centro.id; } },
          h("span", { class: "disco" }, centro.e_eu ? euNome : iniciaisNo(centro)), !centro.e_eu && h("span", { class: "nome" }, centro.nome));
    c.style.left = cx + "px"; c.style.top = cy + "px";
    const plano = h("div", { class: "plano" }, svg, ...nosEl, c);
    plano.style.width = PW + "px"; plano.style.height = PH + "px";
    const repor = h("button", { type: "button", class: "repor-zoom", "aria-label": "Ver tudo", hidden: true }, "⤢");
    mapa.replaceChildren(plano, repor);
    zoomMapa(mapa, plano, repor, W / PW, JSON.stringify(estadoProcura.pilha.at(-1) ?? "eu") + PW);
  }

  /** Toque no nome de uma mancha: fechar em círculo ou ver só esse grupo. */
  function menuGrupo(nome, n) {
    const f = folha(nome + " · " + n);
    junta(f.caixa,
      h("button", { type: "button", class: "opcao", onclick: () => { modoGrupo.definir(nome, "fechado"); f.fechar(); desenhar(); } },
        h("span", { class: "ico" }, "●"), h("span", { class: "corpo" }, h("b", {}, "Fechar em círculo"), h("span", { class: "sub" }, "Fica uma só bola com o número. Podes voltar a abrir."))),
      h("button", { type: "button", class: "opcao", onclick: () => { f.fechar(); ir({ circulo: nome }); } },
        h("span", { class: "ico" }, "◎"), h("span", { class: "corpo" }, h("b", {}, "Ver só este grupo"), h("span", { class: "sub" }, "Abre o grupo com as pessoas à volta."))));
  }

  function linhaLigacao(v) {
    const e = v.e;
    return h("a", { class: "linha-item", href: "#ficha/" + e.id }, avatar(e),
      h("span", { class: "corpo" }, h("b", {}, nomeCurto(e)), h("span", { class: "sub" }, v.rels.join(" · ") + (v.tempo === "passado" ? " · antes" : ""))),
      !e.e_eu && grau(e.id));
  }
  function linhaCirculo(c) {
    return h("button", { type: "button", class: "linha-item", onclick: () => ir({ circulo: c.nome }) },
      h("span", { class: "avatar circulo" }, c.membros.length),
      h("span", { class: "corpo" }, h("b", {}, c.nome), h("span", { class: "sub" }, c.membros.slice(0, 3).map((m) => primeiroNome(m.e)).join(", ") + (c.membros.length > 3 ? ` e mais ${c.membros.length - 3}` : ""))),
      h("span", { class: "seta", "aria-hidden": "true" }, "›"));
  }

  function desenharLista() {
    const q = estadoProcura.q.trim();
    if (estadoProcura.sector) {
      const l = rede.entidades.filter((e) => sectorLargo(e) === estadoProcura.sector)
        .sort((a, b) => nivelDe(a.id) - nivelDe(b.id) || a.nome.localeCompare(b.nome, "pt"));
      res.replaceChildren(...nos([h("div", { class: "cab-lista" }, h("h2", {}, "Quem te leva lá"), h("span", {}, `${l.length} em ${estadoProcura.sector}`)),
        h("div", { class: "lista" }, l.map((e) => linhaEntidade(e, { caminho: true })))]));
      return;
    }
    if (q) {
      const ia = estadoProcura.ia?.q === q ? estadoProcura.ia : null;
      const locais = procurarLocal(q);
      const idsLocais = new Set(locais.map((e) => e.id));
      const daIA = ia ? ia.alvos.filter((a) => porId(a.id) && !idsLocais.has(a.id)) : [];
      res.replaceChildren(...nos([
        locais.length > 0 && [h("div", { class: "cab-lista" }, h("h2", {}, "Quem te leva lá"), h("span", {}, `${locais.length} resultado${locais.length === 1 ? "" : "s"}`)),
          h("div", { class: "lista" }, locais.slice(0, 30).map((e) => linhaEntidade(e, { caminho: true })))],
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
    const { centro, circulo, itens } = vistaMapa();
    const raiz = !estadoProcura.pilha.length;
    const ultimas = recentes.ler();
    const dups = raiz ? duplicados(rede.entidades, dupIgnorados.ler()) : [];
    const total = itens.reduce((n, i) => n + (i.c ? i.c.membros.length : 1), 0);
    const ordenados = [...itens].sort((a, b) => (b.c ? 1 : 0) - (a.c ? 1 : 0) || (a.c ? b.c.membros.length - a.c.membros.length
      : nivelDe(a.v.e.id) - nivelDe(b.v.e.id) || a.v.e.nome.localeCompare(b.v.e.nome, "pt")));
    res.replaceChildren(...nos([
      raiz && ultimas.length > 0 && [h("h3", {}, "Pesquisas recentes"), h("div", { class: "chips" }, ultimas.map((x) =>
        h("button", { class: "chip recente", onclick: () => { entrada.value = estadoProcura.q = x; desenhar(); } }, "↺ " + x)))],
      dups.length > 0 && h("div", { class: "aviso-dup" },
        h("div", { class: "corpo" }, h("b", {}, dups.length === 1 ? "1 possível duplicado" : `${dups.length} possíveis duplicados`),
          h("span", {}, dups.slice(0, 4).map(([a, b]) => a.nome === b.nome ? a.nome + " (2×)" : a.nome + " / " + b.nome).join(" · "))),
        h("button", { type: "button", onclick: () => folhaJuntarOuLigar(dups[0][0], dups[0][1], dups.slice(1)) }, "Rever")),
      h("div", { class: "cab-lista" },
        h("h2", {}, circulo ? circulo.nome : centro.e_eu ? "As tuas ligações" : "Ligações de " + primeiroNome(centro)),
        circulo && estadoProcura.pilha.length === 1
          ? h("button", { type: "button", class: "sec peq", onclick: () => { modoGrupo.definir(circulo.nome, "aberto"); voltarA(0); } }, "Abrir no mapa")
          : centro && !centro.e_eu ? h("a", { class: "botao sec peq", href: "#ficha/" + centro.id }, "Abrir ficha") : h("span", {}, total)),
      itens.length ? h("div", { class: "lista" }, ordenados.map((i) => i.c ? linhaCirculo(i.c) : linhaLigacao(i.v)))
        : h("div", { class: "vazio" }, h("p", {}, "A rede ainda está vazia."), h("a", { class: "botao principal", href: "#captar" }, "Registar a primeira pessoa")),
    ]));
  }

  function desenhar() {
    const a = alvos();
    desenharChips(); desenharTrilho();
    desenharMapa(a ? new Set(a.map((e) => e.id)) : null);
    desenharLista();
  }
  mapaArrastavel(mapa);
  mostrar(h("div", { class: "procura-escura" }, form, chips, trilho, mapa, legenda), res);
  desenhar();
  redesenharProcurar = desenhar;
}
let redesenharProcurar = null;
/** Volta a desenhar o ecrã atual (mapa ou ficha) depois de mudar a rede. */
function redesenharAtual(sai, fica) {
  if (sai && location.hash.includes(sai)) { location.hash = location.hash.replace(sai, fica); return; }
  if (redesenharProcurar) redesenharProcurar(); else if (location.hash.startsWith("#ficha/")) router();
}

/** Ficha → "Juntar com…": procura a outra entrada pelo nome (sugere as parecidas). */
function escolherParaJuntar(e) {
  const procura = h("input", { type: "search", placeholder: "Nome da outra entrada", autocomplete: "off", enterkeyhint: "search" });
  const lista = h("div", { class: "lista" });
  const sugeridas = duplicados(rede.entidades).filter((p) => p.some((x) => x.id === e.id)).map((p) => p.find((x) => x.id !== e.id));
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

// ---------- juntar duplicados / criar ligação (arrastar um nó para cima de outro) ----------
/** Zoom com dois dedos (e arrastar o mapa quando está ampliado). Guarda o zoom enquanto a vista é a mesma. */
let zoomGuardado = { chave: null, s: 1, tx: 0, ty: 0 };
let pararZoom = null;
function zoomMapa(mapa, plano, repor, encaixe, chave) {
  pararZoom?.abort(); pararZoom = new AbortController();
  const signal = pararZoom.signal;
  let z = zoomGuardado.chave === chave ? zoomGuardado : { chave, s: encaixe, tx: 0, ty: 0 };
  const W = mapa.clientWidth, H = mapa.clientHeight, PW = plano.offsetWidth, PH = plano.offsetHeight;
  const limitar = () => {
    z.s = Math.max(encaixe, Math.min(1.8, z.s));
    z.tx = Math.min(0, Math.max(W - PW * z.s, z.tx)); z.ty = Math.min(0, Math.max(H - PH * z.s, z.ty));
    if (PW * z.s < W) z.tx = (W - PW * z.s) / 2;
    if (PH * z.s < H) z.ty = (H - PH * z.s) / 2;
  };
  const aplicar = () => {
    limitar();
    plano.style.transform = `translate(${z.tx}px,${z.ty}px) scale(${z.s})`;
    const ampliado = z.s > encaixe * 1.05;
    mapa.classList.toggle("ampliado", ampliado);
    mapa.classList.toggle("perto", z.s >= 0.8);
    repor.hidden = !ampliado;
    mapa.dataset.escala = z.s;
    zoomGuardado = z;
  };
  aplicar();
  repor.onclick = () => { z = { chave, s: encaixe, tx: 0, ty: 0 }; aplicar(); };
  const dedos = new Map();
  let inicio = null;
  const local = (e) => { const b = mapa.getBoundingClientRect(); return { x: e.clientX - b.left, y: e.clientY - b.top }; };
  mapa.addEventListener("pointerdown", (e) => {
    dedos.set(e.pointerId, local(e));
    if (dedos.size === 2) {
      const [a, b] = [...dedos.values()];
      inicio = { d: Math.hypot(a.x - b.x, a.y - b.y), m: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, ...z };
    } else if (dedos.size === 1) inicio = { p: local(e), ...z, moveu: false };
  }, { signal });
  window.addEventListener("pointermove", (e) => {
    if (!dedos.has(e.pointerId) || mapa.classList.contains("modo-arrastar")) return;
    dedos.set(e.pointerId, local(e));
    if (dedos.size === 2 && inicio?.d) {
      const [a, b] = [...dedos.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y), m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const s = Math.max(encaixe, Math.min(1.8, inicio.s * d / inicio.d));
      z = { chave, s, tx: m.x - (inicio.m.x - inicio.tx) * s / inicio.s, ty: m.y - (inicio.m.y - inicio.ty) * s / inicio.s };
      aplicar();
    } else if (dedos.size === 1 && inicio?.p && mapa.classList.contains("ampliado")) {
      const p = local(e);
      if (Math.hypot(p.x - inicio.p.x, p.y - inicio.p.y) > 8) inicio.moveu = true;
      if (inicio.moveu) { z = { ...z, tx: inicio.tx + p.x - inicio.p.x, ty: inicio.ty + p.y - inicio.p.y }; aplicar(); }
    }
  }, { signal });
  const largar = (e) => {
    if (inicio?.moveu || dedos.size === 2) { mapa.dataset.panou = "1"; setTimeout(() => delete mapa.dataset.panou, 60); }
    dedos.delete(e.pointerId); if (!dedos.size) inicio = null;
  };
  window.addEventListener("pointerup", largar, { signal }); window.addEventListener("pointercancel", largar, { signal });
  mapa.addEventListener("click", (e) => { if (mapa.dataset.panou) { e.stopPropagation(); e.preventDefault(); } }, { capture: true, signal });
}

let pararArrastar = null;
function mapaArrastavel(mapa) {
  pararArrastar?.abort(); pararArrastar = new AbortController();
  const { signal } = pararArrastar;
  const addEventListener = (tipo, fn, opts = {}) => window.addEventListener(tipo, fn, { ...opts, signal });
  let arr = null;
  mapa.addEventListener("contextmenu", (ev) => ev.preventDefault());
  mapa.addEventListener("pointerdown", (ev) => {
    const no = ev.target.closest(".no[data-id]"); if (!no || no.classList.contains("eu") || !ev.isPrimary) return;
    const inicio = { x: ev.clientX, y: ev.clientY };
    const tempo = setTimeout(() => {
      arr = { no, x0: parseFloat(no.style.left), y0: parseFloat(no.style.top), inicio, alvo: null };
      no.classList.add("a-arrastar"); mapa.classList.add("modo-arrastar"); navigator.vibrate?.(25);
    }, 380);
    const fim = () => { clearTimeout(tempo); window.removeEventListener("pointermove", mexeu); window.removeEventListener("pointerup", fim);
      window.removeEventListener("pointercancel", fim); window.removeEventListener("pointerdown", outroDedo); };
    const mexeu = (e) => { if (!arr && (!e.isPrimary || Math.hypot(e.clientX - inicio.x, e.clientY - inicio.y) > 8)) fim(); };
    const outroDedo = (e) => { if (e.pointerId !== ev.pointerId && !arr) fim(); }; // dois dedos = zoom, não arrastar
    window.addEventListener("pointerdown", outroDedo);
    window.addEventListener("pointermove", mexeu); window.addEventListener("pointerup", fim); window.addEventListener("pointercancel", fim);
  });
  mapa.addEventListener("touchmove", (ev) => { if (arr) ev.preventDefault(); }, { passive: false });
  addEventListener("pointermove", (ev) => {
    if (!arr || !mapa.isConnected) return;
    const s = parseFloat(mapa.dataset.escala) || 1;
    arr.no.style.left = arr.x0 + (ev.clientX - arr.inicio.x) / s + "px"; arr.no.style.top = arr.y0 + (ev.clientY - arr.inicio.y) / s + "px";
    arr.no.style.pointerEvents = "none";
    const sob = document.elementFromPoint(ev.clientX, ev.clientY)?.closest("[data-id]");
    mapa.querySelectorAll(".alvo").forEach((x) => x.classList.remove("alvo"));
    arr.alvo = sob && mapa.contains(sob) && sob.dataset.id !== arr.no.dataset.id ? sob : null;
    arr.alvo?.classList.add("alvo");
  });
  const largar = () => {
    if (!arr) return;
    const { no, alvo, x0, y0 } = arr; arr = null;
    mapa.classList.remove("modo-arrastar"); no.classList.remove("a-arrastar"); no.style.pointerEvents = "";
    mapa.querySelectorAll(".alvo").forEach((x) => x.classList.remove("alvo"));
    no.dataset.arrastou = "1"; setTimeout(() => delete no.dataset.arrastou, 60);
    no.style.left = x0 + "px"; no.style.top = y0 + "px";
    if (alvo) folhaJuntarOuLigar(porId(no.dataset.id), porId(alvo.dataset.id));
  };
  addEventListener("pointerup", largar); addEventListener("pointercancel", largar);
  mapa.addEventListener("click", (ev) => { if (ev.target.closest("[data-arrastou]")) { ev.stopPropagation(); ev.preventDefault(); } }, true);
}

const TIPOS_LIGACAO = {
  pessoas: ["conhece", "amigo de", "família de", "trabalha com", "sócio de"],
  pessoaOrg: ["trabalha em", "dono de", "trabalhou em", "cliente de", "membro de"],
  orgs: ["parceira de", "cliente de", "fornecedora de", "pertence a"],
};
function contextoCurto(e) {
  if (e.e_eu) return "";
  return vizinhos(rede, e.id).filter((v) => !v.e.e_eu).slice(0, 2).map((v) => v.rels[0] + " " + nomeCurto(v.e)).join(" · ") || e.descricao || nomeTipo[e.tipo];
}
function folhaJuntarOuLigar(a, b, seguintes = []) {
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
  const opcao = (ic, titulo, sub, onclick) => h("button", { type: "button", class: "opcao", onclick }, h("span", { class: "ico" }, ic),
    h("span", { class: "corpo" }, h("b", {}, titulo), h("span", { class: "sub" }, sub)));
  junta(f.caixa,
    h("div", { class: "par" }, mini(a), h("span", { class: "elo" }, "⟷"), mini(b)),
    mesma && opcao("⧉", { pessoa: "São a mesma pessoa", empresa: "São a mesma empresa", grupo: "São o mesmo grupo", local: "São o mesmo local" }[a.tipo],
      "Junta as duas numa só, com todas as ligações e notas.", () => { f.fechar(); juntarComDesfazer(a, b, seguintes); }),
    opcao("↔", "Criar ligação entre eles", "Escolhe o tipo de ligação.", (ev) => { formLigar.hidden = false; ev.currentTarget.hidden = true; }),
    formLigar,
    seguintes.length > 0 || duplicados([a, b]).length > 0
      ? h("button", { class: "texto largo", onclick: () => { dupIgnorados.juntar(chavePar(a, b)); f.fechar(); redesenharAtual();
          if (seguintes.length) folhaJuntarOuLigar(seguintes[0][0], seguintes[0][1], seguintes.slice(1)); } }, seguintes.length ? "Não são · ver o próximo" : "Não são a mesma")
      : null);
}

/** Junta logo no ecrã; só grava passados uns segundos, para dar para desfazer. */
function juntarComDesfazer(a, b, seguintes = []) {
  const grauDe = (x) => rede.relacoes.filter((r) => r.origem_id === x.id || r.destino_id === x.id).length;
  const [fica, sai] = grauDe(a) >= grauDe(b) ? [a, b] : [b, a];
  // "Tecelagem Sol" e "Tecelagem Sol Lda": fica o nome mais curto.
  const nome = chaveNome(fica.nome) === chaveNome(sai.nome) && sai.nome.length < fica.nome.length ? sai.nome : fica.nome;
  const antes = structuredClone(rede);
  for (const r of rede.relacoes) { if (r.origem_id === sai.id) r.origem_id = fica.id; if (r.destino_id === sai.id) r.destino_id = fica.id; }
  rede.relacoes = rede.relacoes.filter((r) => r.origem_id !== r.destino_id);
  for (const x of rede.factos) if (x.entidade_id === sai.id) x.entidade_id = fica.id;
  rede.entidades = rede.entidades.filter((e) => e.id !== sai.id);
  fica.nome = nome;
  NIVEL = niveis(rede.relacoes, euId);
  redesenharAtual(sai.id, fica.id);
  let gravado = false;
  const gravar = async () => {
    if (gravado) return; gravado = true;
    removeEventListener("pagehide", gravar);
    const { error } = await sb.rpc("fundir_entidades", { manter: fica.id, remover: sai.id });
    if (!error && nome !== antes.entidades.find((e) => e.id === fica.id)?.nome) await sb.from("entidades").update({ nome }).eq("id", fica.id);
    if (error) aviso("Erro a juntar: " + error.message, true);
    await carregarRede(); if (!document.querySelector(".folha-fundo")) redesenharAtual();
  };
  addEventListener("pagehide", gravar);
  const t = setTimeout(gravar, 5000);
  avisoComAcao("Juntado em " + nome, "Desfazer", () => {
    if (gravado) return; gravado = true; clearTimeout(t); removeEventListener("pagehide", gravar);
    rede = antes; NIVEL = niveis(rede.relacoes, euId); redesenharAtual();
  });
  if (seguintes.length) setTimeout(() => folhaJuntarOuLigar(seguintes[0][0], seguintes[0][1], seguintes.slice(1)), 700);
}
function avisoComAcao(msg, rotulo, acao) {
  const a = document.getElementById("aviso");
  a.replaceChildren(h("span", {}, msg), h("button", { type: "button", onclick: () => { a.hidden = true; acao(); } }, rotulo));
  a.className = "com-acao"; a.hidden = false;
  clearTimeout(avisoT); avisoT = setTimeout(() => (a.hidden = true), 5000);
}

// ---------- ficha ----------
function vFicha(id) {
  const e = porId(id);
  if (!e) { location.hash = "procurar"; return; }
  titulo(e.e_eu ? "O meu perfil" : nomeTipo[e.tipo] ?? "Ficha", true);
  const factos = rede.factos.filter((f) => f.entidade_id === id);
  const rels = ligacoesDe(id);
  const comigo = e.e_eu ? [] : rels.filter((r) => r.origem_id === euId || r.destino_id === euId);
  const outras = rels.filter((r) => !comigo.includes(r));
  const ordemTempo = { atual: 0, futuro: 1, passado: 2 };
  outras.sort((a, b) => ordemTempo[a.tempo] - ordemTempo[b.tempo] || (PESO[b.forca] - PESO[a.forca]));

  const linhaRel = (r) => {
    const o = porId(r.origem_id), d = porId(r.destino_id);
    const n = (x) => ({ id: x.id === id ? null : x.id, nome: x.id === id ? (e.e_eu ? euNome : primeiroNome(e)) : nomeCurto(x) });
    return h("div", { class: "linha-item rel" + (r.tempo === "passado" ? " passado" : "") },
      h("span", { class: "corpo" }, fraseRelacao(n(o), r.tipo, n(d), { ligar: true }),
        metaRelacao(r) && h("span", { class: "sub" }, metaRelacao(r))),
      h("button", { class: "icone editar", "aria-label": "Editar ligação", onclick: () => editarRelacaoGravada(r, () => vFicha(id)) }, "✎"));
  };

  const novaNota = h("input", { placeholder: "Nova nota", enterkeyhint: "done" });
  const gravarNota = async () => {
    const texto = novaNota.value.trim();
    if (!texto) return;
    const { error } = await sb.from("factos").insert({ entidade_id: id, texto });
    if (error) return aviso("Erro: " + error.message, true);
    await carregarRede(); aviso("Nota guardada"); vFicha(id);
  };
  novaNota.addEventListener("keydown", (ev) => { if (ev.key === "Enter") { ev.preventDefault(); gravarNota(); } });

  const caminhos = e.e_eu || comigo.length ? [] : caminhosUteis(id);

  mostrar(
    h("div", { class: "cabeca" }, avatar(e),
      h("div", {}, h("h2", {}, e.e_eu ? euNome : e.nome, e.sem_nome && h("span", { class: "etiqueta" }, "sem nome"), !e.e_eu && grau(e.id)),
        [e.descricao, e.sector].filter(Boolean).length > 0 && h("p", { class: "sub" }, [e.descricao, e.sector].filter(Boolean).join(" · ")))),
    h("div", { class: "acoes-ficha" },
      h("button", { class: "sec", onclick: () => {
        sessionStorage.setItem("rascunho", (e.e_eu ? "Eu " : e.nome + " ")); location.hash = "captar";
      } }, "＋ Registar sobre " + (e.e_eu ? "mim" : primeiroNome(e))),
      !e.e_eu && h("button", { class: "sec", onclick: () => escolherParaJuntar(e) }, "Juntar com…"),
      h("button", { class: "sec", onclick: () => editarEntidadeGravada(e) }, "Editar")),

    !e.e_eu && h("section", {},
      h("h3", {}, "Como chegas lá"),
      comigo.length ? h("div", { class: "lista" }, comigo.map(linhaRel))
        : caminhos.length ? [cartaoCaminho(caminhos[0]), caminhos.length > 1 && h("details", { class: "mais-caminhos" },
            h("summary", {}, `Outros caminhos (${caminhos.length - 1})`), caminhos.slice(1).map(cartaoCaminho))]
        : h("p", { class: "pequeno" }, "Ainda sem ligação a ti. Regista como o conheces ou quem o conhece.")),

    h("section", {},
      h("h3", {}, "Notas"),
      (factos.length > 0 || e.notas) && h("ul", { class: "notas" },
        e.notas && h("li", {}, h("span", { class: "texto-nota" }, e.notas)),
        factos.map((f) => h("li", {}, h("span", { class: "texto-nota" }, f.texto),
          h("button", { class: "icone", "aria-label": "Apagar nota", onclick: async () => {
            await sb.from("factos").delete().eq("id", f.id); await carregarRede(); aviso("Nota apagada"); vFicha(id);
          } }, "✕")))),
      h("div", { class: "linha" }, novaNota, h("button", { class: "sec fixo", onclick: gravarNota }, "Guardar"))),

    outras.length > 0 && h("section", {},
      h("h3", {}, e.e_eu ? "As minhas ligações" : "Ligações"),
      h("div", { class: "lista" }, outras.map(linhaRel))),
  );
}
const PESO = { forte: 3, media: 2, fraca: 1 };
const primeiroNome = (e) => e.tipo === "pessoa" && !e.sem_nome ? e.nome.split(/\s+/)[0] : e.nome;

/** Primeira pessoa do caminho (a quem pedir a apresentação). */
function aQuemPedir(c) { return c.nos.slice(1, -1).map(porId).find((x) => x?.tipo === "pessoa") ?? porId(c.nos[1]); }
function caminhosUteis(id, max = 3) {
  const vistos = new Set();
  return encontrarCaminhos(rede, euId, [id], { porAlvo: 6 }).filter((c) => {
    const p = aQuemPedir(c)?.id; if (vistos.has(p)) return false; vistos.add(p); return true;
  }).slice(0, max);
}
function cartaoCaminho(c) {
  const pedir = aQuemPedir(c);
  return h("div", { class: "cartao caminho" },
    h("p", { class: "pedir" }, "Pede a ", h("a", { href: "#ficha/" + pedir.id }, pedir.nome)),
    h("p", { class: "cadeia" }, c.nos.map((no, i) => {
      const x = porId(no), rel = c.arestas[i - 1];
      return [
        i > 0 && h("span", { class: "elo" }, rel.tipo, rel.tempo !== "atual" ? ` (${rel.tempo})` : "", " ›"),
        h("span", { class: "no" }, no === euId ? euNome : i === c.nos.length - 1 ? x?.nome : h("a", { href: "#ficha/" + no }, x?.nome)),
      ];
    })));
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
  // Duplicados: sugere quem partilha um nome; pesquisa para o resto.
  const palavrasNome = normalizar(e.nome).split(/\s+/).filter((p) => p.length > 2);
  const parecidos = rede.entidades.filter((x) => x.id !== e.id && !x.e_eu && x.tipo === e.tipo &&
    normalizar(x.nome).split(/\s+/).some((p) => palavrasNome.includes(p)));
  const listaDup = h("div", { class: "lista" });
  const procuraDup = h("input", { type: "search", placeholder: "Procurar a entrada duplicada", autocomplete: "off" });
  const desenharDup = () => {
    const q = procuraDup.value.trim();
    const l = q ? procurarLocal(q).filter((x) => x.id !== e.id) : parecidos;
    listaDup.hidden = !l.length;
    listaDup.replaceChildren(...l.slice(0, 5).map((x) => h("button", { class: "linha-item", onclick: async () => {
      if (!confirm(`Juntar «${x.nome}» a «${e.nome}»? Tudo o que «${x.nome}» tem passa para aqui.`)) return;
      const { error } = await sb.rpc("fundir_entidades", { manter: e.id, remover: x.id });
      if (error) return aviso("Erro: " + error.message, true);
      f.fechar(); await carregarRede(); aviso("Juntado"); vFicha(e.id);
    } }, avatar(x), h("span", { class: "corpo" }, h("b", {}, x.nome), h("span", { class: "sub" }, x.descricao ?? nomeTipo[x.tipo])), h("span", { class: "etiqueta" }, "Juntar"))));
  };
  procuraDup.addEventListener("input", desenharDup);
  desenharDup();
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
      h("p", { class: "pequeno" }, parecidos.length ? "Pode ser uma destas? Toca para juntar." : "Procura a outra entrada para juntar as duas."),
      listaDup, h("div", { style: "height:8px" }), procuraDup,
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
document.getElementById("btn-feedback").addEventListener("click", abrirFeedback);
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js");
sb.auth.onAuthStateChange((ev) => { if (ev === "SIGNED_OUT") ecraLogin(); });
arrancar().catch((e) => mostrar(h("p", { class: "erro" }, "Erro: " + e.message)));
