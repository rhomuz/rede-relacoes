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
    h("div", { class: "cartao" }, h("h2", {}, "Entrar"), h("div", { class: "acoes" }, google),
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
  document.getElementById("btn-feedback").hidden = false;
  atualizarEstadoRede();
  router();
}

// ---------- rotas ----------
function router() {
  if (document.getElementById("menu").hidden) return;
  const [v, arg] = location.hash.slice(1).split("/");
  for (const a of document.querySelectorAll("#menu a")) a.classList.toggle("ativo", a.dataset.v === (v || "captar"));
  const vistas = { captar: vCaptar, confirmar: vConfirmar, lista: vLista, ficha: vFicha, pesquisar: vPesquisar, mais: vMais, feedback: vFeedback, importar: vImportar };
  (vistas[v] ?? vCaptar)(arg);
}
addEventListener("hashchange", router);

// ---------- captar ----------
function vCaptar() {
  const caixa = h("textarea", { placeholder: "Ex.: O Hugo Martins, que anda comigo de bicicleta, conhece o Bruno Costa, dono da Pedal Clube." });
  caixa.value = sessionStorage.getItem("rascunho") ?? "";
  caixa.addEventListener("input", () => sessionStorage.setItem("rascunho", caixa.value));
  const estado = h("p", { class: "pequeno" });
  const analisar = h("button", { onclick: () => enviar(caixa.value) }, "Analisar");

  async function enviar(texto, daFila) {
    texto = texto.trim();
    if (!texto) return;
    if (!navigator.onLine) {
      if (!daFila) { fila.juntar(texto); caixa.value = ""; sessionStorage.removeItem("rascunho"); }
      atualizarEstadoRede(); aviso("Sem rede: guardado para analisar depois."); return vCaptar();
    }
    analisar.disabled = true; estado.textContent = "A analisar…";
    try {
      const dados = await chamarFuncao("extrair", { texto });
      proposta = { texto, dados, respostas: [], daFila };
      if (!daFila) sessionStorage.removeItem("rascunho");
      location.hash = "confirmar";
    } catch (e) {
      if (e.rede && !daFila) { fila.juntar(texto); caixa.value = ""; sessionStorage.removeItem("rascunho"); atualizarEstadoRede(); aviso("Sem ligação: guardado na fila."); vCaptar(); }
      else { estado.textContent = ""; aviso("Erro: " + e.message, true); }
    } finally { analisar.disabled = false; }
  }

  // Ditado: Web Speech API quando existe; senão o microfone do teclado funciona sempre.
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  let ouvir = null;
  const mic = SR && h("button", { class: "sec", onclick: () => {
    if (ouvir) { ouvir.stop(); return; }
    ouvir = new SR(); ouvir.lang = "pt-PT"; ouvir.interimResults = false; ouvir.continuous = true;
    const base = caixa.value ? caixa.value.trimEnd() + " " : "";
    let dito = "";
    ouvir.onresult = (ev) => {
      for (let i = ev.resultIndex; i < ev.results.length; i++) if (ev.results[i].isFinal) dito += ev.results[i][0].transcript + " ";
      caixa.value = base + dito; sessionStorage.setItem("rascunho", caixa.value);
    };
    ouvir.onend = () => { ouvir = null; mic.textContent = "🎤 Ditar"; };
    ouvir.onerror = (ev) => aviso("Ditado: " + ev.error + ". Usa o microfone do teclado.", true);
    ouvir.start(); mic.textContent = "■ Parar";
  } }, "🎤 Ditar");

  const pendentes = fila.ler();
  mostrar(
    h("h2", {}, "Nova captura"),
    h("p", { class: "pequeno" }, "Escreve ou dita quem conheceste, onde, e quem essa pessoa conhece."),
    caixa,
    h("div", { class: "acoes" }, analisar, mic),
    estado,
    pendentes.length > 0 && [
      h("h3", {}, `Por analisar (${pendentes.length})`),
      pendentes.map((p) => h("div", { class: "cartao" },
        h("p", {}, p.texto),
        h("p", { class: "pequeno" }, new Date(p.em).toLocaleString("pt-PT")),
        h("div", { class: "acoes" },
          h("button", { class: "peq", onclick: () => enviar(p.texto, p.id) }, "Analisar"),
          h("button", { class: "peq perigo", onclick: () => { fila.tirar(p.id); atualizarEstadoRede(); vCaptar(); } }, "Apagar")),
      )),
    ],
  );
}

// ---------- confirmar ----------
function vConfirmar() {
  if (!proposta) { location.hash = "captar"; return; }
  const d = proposta.dados;
  // Estado editável inicial
  for (const e of d.entidades) {
    e._incluir ??= true;
    e._fundir ??= !!e.corresponde_a && e.certeza === "alta";
  }
  for (const r of d.relacoes) r._incluir ??= true;

  const nomeRef = (ref) => ref === "eu" ? "Eu" : (d.entidades.find((e) => e.ref === ref)?.nome ?? ref);
  const refIncluida = (ref) => ref === "eu" || d.entidades.find((e) => e.ref === ref)?._incluir;

  const cartaoEntidade = (e) => {
    const c = h("div", { class: "cartao" + (e._incluir ? "" : " off") });
    const redesenhar = () => c.replaceWith(cartaoEntidade(e));
    const factos = h("ul", { class: "fatos" }, e.factos.map((f, i) => h("li", {}, f,
      h("button", { class: "peq sec", onclick: () => { e.factos.splice(i, 1); redesenhar(); } }, "×"))));
    junta(c,
      h("label", { class: "check" }, h("input", { type: "checkbox", checked: e._incluir, onchange: (ev) => { e._incluir = ev.target.checked; vConfirmar(); } }), h("b", {}, "Incluir")),
      e.corresponde_a && h("label", { class: "check" },
        h("input", { type: "checkbox", checked: e._fundir, onchange: (ev) => { e._fundir = ev.target.checked; } }),
        h("span", {}, "É a mesma que ", h("b", {}, e.corresponde_nome), " (já na rede)",
          e.certeza === "baixa" ? h("span", { class: "etiqueta media" }, "confirma") : null)),
      h("div", { class: "linha" },
        h("div", {}, h("label", {}, "Nome"), h("input", { value: e.nome, oninput: (ev) => (e.nome = ev.target.value) })),
        h("div", { class: "fixo" }, h("label", {}, "Tipo"), h("select", { onchange: (ev) => { e.tipo = ev.target.value; redesenhar(); } }, opcoesSelect(TIPOS, e.tipo)))),
      h("label", { class: "check" }, h("input", { type: "checkbox", checked: e.sem_nome, onchange: (ev) => (e.sem_nome = ev.target.checked) }), "Ainda sem nome (ex.: CEO da X)"),
      h("label", {}, "Descrição"), h("input", { value: e.descricao ?? "", oninput: (ev) => (e.descricao = ev.target.value) }),
      e.tipo === "empresa" && [h("label", {}, "Sector"), h("input", { value: e.sector ?? "", oninput: (ev) => (e.sector = ev.target.value) })],
      e.factos.length > 0 && [h("label", {}, "Factos"), factos],
    );
    return c;
  };

  const cartaoRelacao = (r) => {
    const ok = refIncluida(r.origem) && refIncluida(r.destino);
    return h("div", { class: "cartao" + (r._incluir && ok ? "" : " off") },
      h("label", { class: "check" }, h("input", { type: "checkbox", checked: r._incluir && ok, disabled: !ok, onchange: (ev) => (r._incluir = ev.target.checked) }),
        h("b", {}, nomeRef(r.origem)), " → ", h("b", {}, nomeRef(r.destino))),
      h("label", {}, "Relação"), h("input", { value: r.tipo, oninput: (ev) => (r.tipo = ev.target.value) }),
      h("div", { class: "linha" },
        h("div", {}, h("label", {}, "Tempo"), h("select", { onchange: (ev) => (r.tempo = ev.target.value) }, opcoesSelect(TEMPOS, r.tempo))),
        h("div", {}, h("label", {}, "Força"), h("select", { onchange: (ev) => (r.forca = ev.target.value) }, opcoesSelect(FORCAS, r.forca)))),
      h("label", {}, "Contexto (onde/como)"), h("input", { value: r.contexto ?? "", oninput: (ev) => (r.contexto = ev.target.value) }),
      h("label", {}, "Nota"), h("input", { value: r.nota ?? "", oninput: (ev) => (r.nota = ev.target.value) }),
    );
  };

  const respostas = d.perguntas.map((p) => {
    const campo = h("input", { placeholder: "Resposta" });
    return { p, campo, el: h("div", { class: "cartao" }, h("b", {}, p.pergunta),
      p.opcoes.length > 0 && h("div", { class: "opcoes" }, p.opcoes.map((o) => h("button", { class: "peq sec", onclick: () => (campo.value = o) }, o))),
      campo) };
  });

  const reanalisar = h("button", { class: "sec", onclick: async () => {
    const novas = respostas.filter((x) => x.campo.value.trim()).map((x) => ({ pergunta: x.p.pergunta, resposta: x.campo.value.trim() }));
    if (!novas.length) return aviso("Responde a pelo menos uma pergunta.");
    reanalisar.disabled = true; reanalisar.textContent = "A reanalisar…";
    try {
      proposta.respostas = [...proposta.respostas, ...novas];
      proposta.dados = await chamarFuncao("extrair", { texto: proposta.texto, respostas: proposta.respostas });
      vConfirmar();
    } catch (e) { aviso("Erro: " + e.message, true); reanalisar.disabled = false; reanalisar.textContent = "Responder e reanalisar"; }
  } }, "Responder e reanalisar");

  const gravar = h("button", { onclick: async () => {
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
    gravar.disabled = true;
    const { error } = await sb.rpc("gravar_captura", { p });
    if (error) { gravar.disabled = false; return aviso("Erro a gravar: " + error.message, true); }
    if (proposta.daFila) fila.tirar(proposta.daFila);
    proposta = null; atualizarEstadoRede();
    await carregarRede();
    aviso("Gravado ✓");
    location.hash = "captar";
  } }, "Gravar");

  mostrar(
    h("h2", {}, "Confirmar"),
    h("p", { class: "pequeno" }, "“" + proposta.texto + "”"),
    respostas.length > 0 && [h("h3", {}, "Perguntas"), respostas.map((x) => x.el), reanalisar],
    h("h3", {}, `Entidades (${d.entidades.length})`),
    d.entidades.map(cartaoEntidade),
    h("h3", {}, `Ligações (${d.relacoes.length})`),
    d.relacoes.length ? d.relacoes.map(cartaoRelacao) : h("p", { class: "pequeno" }, "Nenhuma ligação proposta."),
    h("div", { class: "acoes gravar" }, gravar,
      h("button", { class: "sec", onclick: () => { sessionStorage.setItem("rascunho", proposta.texto); proposta = null; location.hash = "captar"; } }, "Cancelar")),
  );
}

// ---------- lista ----------
let filtroLista = { termo: "", tipo: "" };
function vLista() {
  const contagem = new Map();
  for (const r of rede.relacoes) for (const id of [r.origem_id, r.destino_id]) contagem.set(id, (contagem.get(id) ?? 0) + 1);
  const resultados = h("div");
  const desenhar = () => {
    let l = filtrarEntidades(rede.entidades.filter((e) => !e.e_eu), rede.factos, filtroLista.termo);
    if (filtroLista.tipo) l = l.filter((e) => e.tipo === filtroLista.tipo);
    resultados.replaceChildren(...nos([
      l.length ? l.map((e) => h("a", { class: "item", href: "#ficha/" + e.id },
        h("b", {}, e.nome, e.sem_nome && h("span", { class: "etiqueta" }, "sem nome")),
        h("span", { class: "pequeno" }, [TIPOS.find((t) => t[0] === e.tipo)?.[1], e.descricao, e.sector].filter(Boolean).join(" · "),
          ` · ${contagem.get(e.id) ?? 0} ligações`)))
        : h("p", { class: "centro" }, rede.entidades.length > 1 ? "Nada encontrado." : "A rede está vazia. Começa por captar alguém.")]));
  };
  const termo = h("input", { type: "search", placeholder: "Procurar nome, empresa, sector, notas…", value: filtroLista.termo,
    oninput: (ev) => { filtroLista.termo = ev.target.value; desenhar(); } });
  const filtros = h("div", { class: "filtros" }, [["", "Todos"], ...TIPOS].map(([v, t]) =>
    h("button", { class: "peq " + (filtroLista.tipo === v ? "" : "sec"), onclick: () => { filtroLista.tipo = v; vLista(); } }, t)));
  mostrar(h("h2", {}, `Rede (${rede.entidades.length - 1})`), termo, filtros, resultados);
  desenhar();
}

// ---------- ficha ----------
function vFicha(id) {
  const e = porId(id);
  if (!e) { location.hash = "lista"; return; }
  const ed = { nome: e.nome, tipo: e.tipo, descricao: e.descricao ?? "", sector: e.sector ?? "", notas: e.notas ?? "", sem_nome: e.sem_nome };
  const guardar = h("button", { onclick: async () => {
    const { error } = await sb.from("entidades").update({ ...ed, descricao: ed.descricao || null, sector: ed.sector || null,
      notas: ed.notas || null, atualizado_em: new Date().toISOString() }).eq("id", id);
    if (error) return aviso("Erro: " + error.message, true);
    await carregarRede(); aviso("Guardado ✓"); vFicha(id);
  } }, "Guardar");

  const factos = rede.factos.filter((f) => f.entidade_id === id);
  const novoFacto = h("input", { placeholder: "Novo facto (ex.: faz fagotes)" });

  const rels = rede.relacoes.filter((r) => r.origem_id === id || r.destino_id === id);
  const grupos = { atual: [], futuro: [], passado: [] };
  for (const r of rels) grupos[r.tempo]?.push(r);

  const cartaoRel = (r) => {
    const lig = (x) => x.id === id ? h("b", {}, x.e_eu ? "Eu" : x.nome) : h("a", { href: "#ficha/" + x.id }, x.e_eu ? "Eu" : x.nome);
    const frase = [lig(porId(r.origem_id)), ` — ${r.tipo} → `, lig(porId(r.destino_id))];
    const detalhes = h("div", { hidden: true });
    const ed2 = { tipo: r.tipo, tempo: r.tempo, forca: r.forca, contexto: r.contexto ?? "", nota: r.nota ?? "", data: r.data ?? "" };
    junta(detalhes,
      h("label", {}, "Relação"), h("input", { value: ed2.tipo, oninput: (ev) => (ed2.tipo = ev.target.value) }),
      h("div", { class: "linha" },
        h("div", {}, h("label", {}, "Tempo"), h("select", { onchange: (ev) => (ed2.tempo = ev.target.value) }, opcoesSelect(TEMPOS, ed2.tempo))),
        h("div", {}, h("label", {}, "Força"), h("select", { onchange: (ev) => (ed2.forca = ev.target.value) }, opcoesSelect(FORCAS, ed2.forca))),
        h("div", {}, h("label", {}, "Data"), h("input", { value: ed2.data, oninput: (ev) => (ed2.data = ev.target.value) }))),
      h("label", {}, "Contexto"), h("input", { value: ed2.contexto, oninput: (ev) => (ed2.contexto = ev.target.value) }),
      h("label", {}, "Nota"), h("input", { value: ed2.nota, oninput: (ev) => (ed2.nota = ev.target.value) }),
      h("div", { class: "acoes" },
        h("button", { class: "peq", onclick: async () => {
          const { error } = await sb.from("relacoes").update({ ...ed2, contexto: ed2.contexto || null, nota: ed2.nota || null, data: ed2.data || null }).eq("id", r.id);
          if (error) return aviso("Erro: " + error.message, true);
          await carregarRede(); aviso("Guardado ✓"); vFicha(id);
        } }, "Guardar"),
        h("button", { class: "peq perigo", onclick: async () => {
          if (!confirm("Apagar esta ligação?")) return;
          const { error } = await sb.from("relacoes").delete().eq("id", r.id);
          if (error) return aviso("Erro: " + error.message, true);
          await carregarRede(); vFicha(id);
        } }, "Apagar ligação")));
    return h("div", { class: "cartao" },
      h("div", { class: "linha" }, h("div", {}, frase, etiquetaForca(r.forca)),
        h("button", { class: "peq sec fixo", onclick: () => (detalhes.hidden = !detalhes.hidden) }, "Editar")),
      (r.contexto || r.nota || r.data) && h("p", { class: "pequeno" }, [r.data, r.contexto, r.nota].filter(Boolean).join(" · ")),
      detalhes);
  };

  const outros = rede.entidades.filter((x) => x.id !== id && !x.e_eu);
  const escolha = h("select", {}, h("option", { value: "" }, "Escolher…"), outros.map((x) => h("option", { value: x.id }, x.nome)));

  mostrar(
    h("h2", {}, e.nome, e.e_eu && h("span", { class: "etiqueta" }, "és tu")),
    h("div", { class: "cartao" },
      h("label", {}, "Nome"), h("input", { value: ed.nome, oninput: (ev) => (ed.nome = ev.target.value) }),
      !e.e_eu && h("label", { class: "check" }, h("input", { type: "checkbox", checked: ed.sem_nome, onchange: (ev) => (ed.sem_nome = ev.target.checked) }), "Ainda sem nome"),
      !e.e_eu && [h("label", {}, "Tipo"), h("select", { onchange: (ev) => (ed.tipo = ev.target.value) }, opcoesSelect(TIPOS, ed.tipo))],
      h("label", {}, "Descrição"), h("input", { value: ed.descricao, oninput: (ev) => (ed.descricao = ev.target.value) }),
      e.tipo === "empresa" && [h("label", {}, "Sector"), h("input", { value: ed.sector, oninput: (ev) => (ed.sector = ev.target.value) })],
      h("label", {}, "Notas"), h("textarea", { oninput: (ev) => (ed.notas = ev.target.value) }, ed.notas),
      h("div", { class: "acoes" }, guardar)),
    h("h3", {}, "Factos"),
    h("div", { class: "cartao" },
      factos.length ? h("ul", { class: "fatos" }, factos.map((f) => h("li", {}, f.texto,
        h("button", { class: "peq sec", onclick: async () => { await sb.from("factos").delete().eq("id", f.id); await carregarRede(); vFicha(id); } }, "×"))))
        : h("p", { class: "pequeno" }, "Sem factos."),
      h("div", { class: "linha", style: "margin-top:8px" }, novoFacto,
        h("button", { class: "peq fixo", onclick: async () => {
          if (!novoFacto.value.trim()) return;
          const { error } = await sb.from("factos").insert({ entidade_id: id, texto: novoFacto.value.trim() });
          if (error) return aviso("Erro: " + error.message, true);
          await carregarRede(); vFicha(id);
        } }, "Juntar"))),
    ["atual", "futuro", "passado"].map((t) => grupos[t].length > 0 && [
      h("h3", {}, { atual: "Ligações atuais", futuro: "Futuras", passado: "Passadas" }[t]), grupos[t].map(cartaoRel)]),
    rels.length === 0 && h("p", { class: "pequeno" }, "Sem ligações."),
    !e.e_eu && [
      h("h3", {}, "Duplicado?"),
      h("div", { class: "cartao" },
        h("p", { class: "pequeno" }, "Junta outra entidade a esta: as ligações e factos passam para aqui e a outra desaparece."),
        escolha,
        h("div", { class: "acoes" }, h("button", { class: "sec", onclick: async () => {
          const outra = porId(escolha.value);
          if (!outra || !confirm(`Juntar «${outra.nome}» a «${e.nome}»?`)) return;
          const { error } = await sb.rpc("fundir_entidades", { manter: id, remover: outra.id });
          if (error) return aviso("Erro: " + error.message, true);
          await carregarRede(); aviso("Juntado ✓"); vFicha(id);
        } }, "Juntar"))),
      h("div", { class: "acoes" }, h("button", { class: "perigo", onclick: async () => {
        if (!confirm(`Apagar «${e.nome}» com todas as ligações, factos e notas?`)) return;
        const { error } = await sb.from("entidades").delete().eq("id", id);
        if (error) return aviso("Erro: " + error.message, true);
        await carregarRede(); aviso("Apagado"); location.hash = "lista";
      } }, "Apagar"))],
  );
}

// ---------- pesquisar ----------
let ultimaPesquisa = null;
function vPesquisar() {
  const pergunta = h("input", { type: "search", placeholder: "Ex.: quem me apresenta a empresas de calçado?", value: ultimaPesquisa?.pergunta ?? "" });
  const res = h("div");
  const botao = h("button", { type: "submit" }, "Pesquisar");
  const form = h("form", { onsubmit: async (ev) => {
    ev.preventDefault();
    if (!pergunta.value.trim()) return;
    // Pergunta que nomeia alguém da rede: resolve aqui, sem IA nem custo.
    const nomeados = mencionadas(rede.entidades, pergunta.value);
    if (nomeados.length) {
      ultimaPesquisa = { pergunta: pergunta.value, semIA: true,
        interpretacao: "Caminhos até " + nomeados.map((e) => e.nome).join(", ") + ".",
        alvos: nomeados.map((e) => ({ id: e.id, motivo: e.descricao ?? "" })) };
      return desenhar();
    }
    procurarComIA();
  } }, h("div", { class: "linha" }, pergunta, h("div", { class: "fixo" }, botao)));

  async function procurarComIA() {
    botao.disabled = true; res.replaceChildren(h("p", { class: "centro" }, "A procurar…"));
    try {
      const r = await chamarFuncao("pesquisar", { pergunta: pergunta.value });
      ultimaPesquisa = { pergunta: pergunta.value, ...r };
      desenhar();
    } catch (e) { res.replaceChildren(h("p", { class: "erro" }, "Erro: " + e.message)); } finally { botao.disabled = false; }
  }

  function desenhar() {
    const r = ultimaPesquisa;
    if (!r) return;
    const alvos = r.alvos.filter((a) => porId(a.id));
    const caminhos = encontrarCaminhos(rede, euId, alvos.map((a) => a.id));
    const motivo = new Map(alvos.map((a) => [a.id, a.motivo]));
    const semCaminho = alvos.filter((a) => !caminhos.some((c) => c.alvo === a.id));
    res.replaceChildren(...nos([
      h("p", { class: "pequeno" }, r.interpretacao),
      caminhos.length === 0 && alvos.length === 0 && h("p", { class: "centro" }, "Nada na rede responde a isto."),
      caminhos.map((c) => h("div", { class: "cartao caminho" },
        h("p", { class: "pequeno" }, motivo.get(c.alvo) || porId(c.alvo)?.nome),
        c.nos.map((no, i) => [
          i > 0 && (() => {
            const rel = c.arestas[i - 1];
            const sentido = rel.origem_id === c.nos[i - 1] ? `${rel.tipo} →` : `← ${rel.tipo}`;
            return h("div", { class: "aresta" }, sentido, etiquetaForca(rel.forca),
              rel.tempo !== "atual" ? ` (${rel.tempo})` : "", rel.contexto ? ` · ${rel.contexto}` : "", rel.nota ? ` · ${rel.nota}` : "");
          })(),
          h("div", { class: "no" }, no === euId ? "Eu" : h("a", { href: "#ficha/" + no }, porId(no)?.nome)),
        ]))),
      r.semIA && h("button", { class: "peq sec", style: "margin-bottom:10px", onclick: procurarComIA }, "Procurar também com IA"),
      semCaminho.length > 0 && [h("h3", {}, "Sem caminho até ti"),
        semCaminho.map((a) => h("a", { class: "item", href: "#ficha/" + a.id }, h("b", {}, porId(a.id).nome), h("span", { class: "pequeno" }, a.motivo)))],
    ]));
  }
  mostrar(h("h2", {}, "Quem me apresenta a…"), form, res);
  desenhar();
}

// ---------- mais ----------
function vMais() {
  mostrar(
    h("h2", {}, "Mais"),
    h("a", { class: "item", href: "#ficha/" + euId }, h("b", {}, "O meu perfil"), h("span", { class: "pequeno" }, "Onde trabalhas e trabalhaste. Ajuda a IA a perceber “comigo na Lumio”.")),
    h("a", { class: "item", href: "#importar" }, h("b", {}, "Importar"), h("span", { class: "pequeno" }, "Carregar um ficheiro de importação preparado pelo Claude.")),
    h("a", { class: "item", href: "#feedback" }, h("b", {}, "Feedback"), h("span", { class: "pequeno" }, "Ver, marcar como tratado e copiar as notas sobre a app.")),
    h("a", { class: "item", href: "#", onclick: async (ev) => {
      ev.preventDefault();
      await carregarRede();
      const blob = new Blob([JSON.stringify({ exportado_em: new Date().toISOString(), ...rede }, null, 2)], { type: "application/json" });
      const a = h("a", { href: URL.createObjectURL(blob), download: `rede-${new Date().toISOString().slice(0, 10)}.json` });
      a.click();
    } }, h("b", {}, "Exportar tudo (JSON)"), h("span", { class: "pequeno" }, "Cópia completa da tua rede.")),
    h("a", { class: "item", href: "#", onclick: (ev) => { ev.preventDefault(); sair(); } }, h("b", {}, "Sair")),
  );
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
  mostrar(h("h2", {}, "Importar"),
    h("p", { class: "pequeno" }, "Escolhe um ficheiro de importação (.json). Pessoas e empresas que já tens, com o mesmo nome, não são duplicadas."),
    ficheiro, h("div", { style: "height:8px" }), caixa, h("div", { class: "acoes" }, botao), estado);
}

// ---------- feedback ----------
function abrirFeedback() {
  const ecra = location.hash.slice(1).split("/")[0] || "captar";
  const caixa = h("textarea", { placeholder: "O que está mal, o que falta, ideias…" });
  const fundo = h("div", { class: "modal-fundo", onclick: (ev) => { if (ev.target === fundo) fundo.remove(); } },
    h("div", { class: "cartao modal" },
      h("h2", {}, "Feedback"),
      h("p", { class: "pequeno" }, "Fica guardado com o ecrã onde estás (" + ecra + ")."),
      caixa,
      h("div", { class: "acoes" },
        h("button", { onclick: async () => {
          if (!caixa.value.trim()) return;
          const { error } = await sb.from("feedback").insert({ texto: caixa.value.trim(), ecra });
          if (error) return aviso("Erro: " + error.message, true);
          fundo.remove(); aviso("Obrigado, guardado ✓");
        } }, "Guardar"),
        h("button", { class: "sec", onclick: () => fundo.remove() }, "Cancelar"))));
  document.body.append(fundo);
  caixa.focus();
}

async function vFeedback() {
  const { data, error } = await sb.from("feedback").select("*").order("criado_em", { ascending: false });
  if (error) return mostrar(h("p", { class: "erro" }, error.message));
  const abertos = data.filter((f) => !f.resolvido);
  const texto = abertos.map((f) => `- [${f.ecra ?? ""}] ${f.texto} (${new Date(f.criado_em).toLocaleDateString("pt-PT")})`).join("\n");
  mostrar(
    h("h2", {}, `Feedback (${abertos.length} por tratar)`),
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
