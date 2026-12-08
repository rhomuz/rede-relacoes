import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from "./config.js";
import { encontrarCaminhos, filtrarEntidades } from "./lib/caminhos.js";
import { mencionadas, normalizar } from "./lib/candidatos.js";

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
  a.textContent = msg; a.className = erro ? "erro" : ""; a.hidden = false;
  clearTimeout(avisoT); avisoT = setTimeout(() => (a.hidden = true), erro ? 6000 : 2500);
}
const opcoesSelect = (valores, atual) =>
  valores.map(([v, t]) => h("option", { value: v, selected: v === atual }, t));
const TIPOS = [["pessoa", "Pessoa"], ["empresa", "Empresa"], ["grupo", "Grupo / organização"], ["local", "Local"]];
const TEMPOS = [["atual", "Atual"], ["passado", "Passado"], ["futuro", "Futuro"]];
const FORCAS = [["forte", "Forte"], ["media", "Média"], ["fraca", "Fraca"]];
const nomeForca = { forte: "forte", media: "média", fraca: "fraca" };
const etiquetaForca = (f) => h("span", { class: "etiqueta " + f }, nomeForca[f] ?? f);

// ---------- estado ----------
let rede = { entidades: [], relacoes: [], factos: [] };
let euId = null;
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
  e?.e_eu ? "Eu" : e?.tipo === "pessoa" ? iniciais(e?.nome) : ({ empresa: "🏢", grupo: "👥", local: "📍" })[e?.tipo] ?? "•");
const pontoForca = (f) => h("span", { class: "ponto " + f, title: "ligação " + (nomeForca[f] ?? f) });
function icone(svgInterior, tam = 24) {
  const span = document.createElement("span");
  span.className = "svg"; span.setAttribute("aria-hidden", "true");
  span.innerHTML = `<svg viewBox="0 0 24 24" width="${tam}" height="${tam}">${svgInterior}</svg>`;
  return span;
}
const nomeCurto = (e) => e?.e_eu ? "Eu" : e?.nome ?? "?";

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

  const ent = (ref) => ref === "eu" ? { nome: "Eu", e_eu: true, tipo: "pessoa" } : d.entidades.find((e) => e.ref === ref);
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
      h("div", { class: "campo" }, h("span", {}, "Quão próxima"), segmentos(FORCAS, ed.forca, (v) => (ed.forca = v))),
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
        pontoForca(r.forca),
        h("span", { class: "corpo" }, fraseRelacao(ent(r.origem), r.tipo, ent(r.destino)),
          h("span", { class: "sub" }, ["ligação " + nomeForca[r.forca], metaRelacao(r)].filter(Boolean).join(" · "))),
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
  if (dir) return h("span", { class: "via direto" }, pontoForca(dir.forca), "Conheces diretamente");
  const c = melhorCaminho(id);
  if (!c) return h("span", { class: "via nenhum" }, "Sem caminho até ti");
  const meio = c.nos.slice(1, -1).map(porId).filter((x) => x?.tipo === "pessoa").map(nomeCurto);
  return h("span", { class: "via" }, pontoForca(c.arestas[0].forca), "Pede a ", h("b", {}, meio.join(" → ") || nomeCurto(porId(c.nos[1]))));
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

let estadoProcura = { q: "", tipo: "", ia: null };
const recentes = {
  ler: () => JSON.parse(localStorage.getItem("pesquisas") ?? "[]"),
  juntar(q) { q = q.trim(); if (q.length < 2) return; localStorage.setItem("pesquisas", JSON.stringify([q, ...this.ler().filter((x) => x !== q)].slice(0, 6))); },
};
function vProcurar() {
  titulo("Procurar");
  const entrada = h("input", { type: "search", enterkeyhint: "search", "aria-label": "Procurar",
    placeholder: "Nome, empresa, sector ou pergunta", value: estadoProcura.q, autocomplete: "off" });
  const res = h("div", { "aria-live": "polite" });
  let t;
  let tRecente;
  entrada.addEventListener("input", () => {
    clearTimeout(t); t = setTimeout(() => { estadoProcura.q = entrada.value; estadoProcura.ia = null; desenhar(); }, 120);
    clearTimeout(tRecente); tRecente = setTimeout(() => recentes.juntar(entrada.value), 2500);
  });
  res.addEventListener("click", (ev) => { if (ev.target.closest("a.linha-item")) recentes.juntar(entrada.value); });
  const form = h("form", { class: "procura", role: "search", onsubmit: (ev) => {
    ev.preventDefault(); entrada.blur();
    estadoProcura.q = entrada.value; recentes.juntar(entrada.value);
    if (estadoProcura.q.trim() && !procurarLocal(estadoProcura.q).length) perguntarIA(); else desenhar();
  } }, entrada);

  async function perguntarIA() {
    const q = estadoProcura.q.trim();
    if (!q) return;
    res.replaceChildren(h("p", { class: "centro" }, "A perguntar à IA…"));
    try {
      const r = await chamarFuncao("pesquisar", { pergunta: q });
      estadoProcura.ia = { q, ...r };
    } catch (e) { estadoProcura.ia = { q, erro: e.message, alvos: [] }; }
    desenhar();
  }

  function desenhar() {
    const q = estadoProcura.q.trim();
    if (!q) {
      // Sem pesquisa: a rede toda, filtrável por tipo.
      const todas = rede.entidades.filter((e) => !e.e_eu && (!estadoProcura.tipo || e.tipo === estadoProcura.tipo));
      const ultimas = recentes.ler();
      res.replaceChildren(...nos([
        ultimas.length > 0 && [h("h3", {}, "Pesquisas recentes"), h("div", { class: "chips" }, ultimas.map((q) =>
          h("button", { class: "chip recente", onclick: () => { entrada.value = estadoProcura.q = q; desenhar(); } }, "↺ " + q)))],
        h("h3", {}, "A tua rede"),
        h("div", { class: "filtros" }, [["", `Tudo (${rede.entidades.length - 1})`], ["pessoa", "Pessoas"], ["empresa", "Empresas"], ["grupo", "Grupos"], ["local", "Locais"]].map(([v, txt]) =>
          h("button", { class: "chip" + (estadoProcura.tipo === v ? " on" : ""), onclick: () => { estadoProcura.tipo = v; desenhar(); } }, txt))),
        todas.length
          ? h("div", { class: "lista" }, todas.map((e) => linhaEntidade(e)))
          : h("div", { class: "vazio" }, h("p", {}, "A rede ainda está vazia."), h("a", { class: "botao principal", href: "#captar" }, "Registar a primeira pessoa")),
      ]));
      return;
    }
    const ia = estadoProcura.ia?.q === q ? estadoProcura.ia : null;
    const locais = procurarLocal(q);
    const idsLocais = new Set(locais.map((e) => e.id));
    const daIA = ia ? ia.alvos.filter((a) => porId(a.id) && !idsLocais.has(a.id)) : [];
    res.replaceChildren(...nos([
      locais.length > 0 && h("div", { class: "lista" }, locais.slice(0, 30).map((e) => linhaEntidade(e, { caminho: true }))),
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
      locais.length > 0 && h("p", { class: "legenda" }, "Proximidade: ", pontoForca("forte"), " forte ", pontoForca("media"), " média ", pontoForca("fraca"), " fraca"),
    ]));
  }
  mostrar(form, res);
  desenhar();
  if (!estadoProcura.q) setTimeout(() => entrada.focus({ preventScroll: true }), 50);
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
    const n = (x) => ({ id: x.id === id ? null : x.id, nome: x.id === id ? (e.e_eu ? "Eu" : primeiroNome(e)) : nomeCurto(x) });
    return h("div", { class: "linha-item rel" + (r.tempo === "passado" ? " passado" : "") },
      pontoForca(r.forca),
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
      h("div", {}, h("h2", {}, e.e_eu ? "Eu" : e.nome, e.sem_nome && h("span", { class: "etiqueta" }, "sem nome")),
        [e.descricao, e.sector].filter(Boolean).length > 0 && h("p", { class: "sub" }, [e.descricao, e.sector].filter(Boolean).join(" · ")))),
    h("div", { class: "acoes-ficha" },
      h("button", { class: "sec", onclick: () => {
        sessionStorage.setItem("rascunho", (e.e_eu ? "Eu " : e.nome + " ")); location.hash = "captar";
      } }, "＋ Registar sobre " + (e.e_eu ? "mim" : primeiroNome(e))),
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
        i > 0 && h("span", { class: "elo" }, pontoForca(rel.forca), rel.tipo, rel.tempo !== "atual" ? ` (${rel.tempo})` : "", " ›"),
        h("span", { class: "no" }, no === euId ? "Eu" : i === c.nos.length - 1 ? x?.nome : h("a", { href: "#ficha/" + no }, x?.nome)),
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
    h("div", { class: "campo" }, h("span", {}, "Quão próxima"), segmentos(FORCAS, ed.forca, (v) => (ed.forca = v))),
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
  const nome = h("input", { value: e.e_eu ? "Eu" : e.nome, disabled: e.e_eu });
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
