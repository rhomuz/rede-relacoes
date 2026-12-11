// Rede fictícia grande (~1000 pessoas) para testar a app à escala real. Todos os nomes são inventados
// e os primeiros nomes não coincidem com os da rede pequena (rede-semente.js), para os casos continuarem certos.
// Formato igual ao da semente: entidades [ref, tipo, nome, descricao, sector, factos?, sem_nome?];
// relações [origem, tipo, destino, tempo, forca, contexto?, nota?].
import { SEMENTE } from "./rede-semente.js";
import { parecidos } from "../../web/lib/mapa.js";

const PRIMEIROS = ["Gonçalo", "Filipa", "Igor", "Mariana", "Olga", "Xavier", "Beatriz", "Catarina", "João", "Cláudia", "Fábio", "Teresa",
  "Raquel", "Diogo", "Bárbara", "Simão", "Lara", "Afonso", "Matilde", "Rodrigo", "Carolina", "Henrique", "Margarida", "Gustavo",
  "Patrícia", "Renato", "Susana", "Válter", "Yara", "Lourenço", "Madalena", "Salvador", "Benedita", "Martim", "Íris", "Rafael",
  "Leandro", "Mafalda", "Cristiano", "Noémia"];
const APELIDOS = ["Silva", "Santos", "Pereira", "Oliveira", "Rodrigues", "Fernandes", "Gonçalves", "Marques", "Alves", "Pinto", "Carvalho",
  "Moreira", "Correia", "Soares", "Vieira", "Monteiro", "Cardoso", "Neves", "Coelho", "Cruz", "Cunha", "Ramos", "Simões", "Matos", "Barros",
  "Faria", "Tavares", "Magalhães", "Fonseca", "Azevedo", "Brito", "Campos", "Castro", "Machado", "Valente", "Rebelo", "Morais", "Leite", "Freitas", "Sá"];
const PREFIXOS = [["Calçados", "calçado"], ["Têxteis", "têxtil"], ["Vinhos", "vinho"], ["Construções", "construção"], ["Metalúrgica", "metalomecânica"],
  ["Software", "software"], ["Seguros", "seguros"], ["Clínica", "saúde"], ["Transportes", "logística"], ["Energias", "energia"],
  ["Imobiliária", "imobiliário"], ["Restaurante", "restauração"]];
const CARGOS = ["Diretor comercial", "Diretora financeira", "CEO", "Responsável de compras", "Gestor de produto", "Engenheira de processo",
  "Diretor de operações", "Sócia-gerente", "Responsável de marketing", "Técnico comercial"];

export function gerarSementeGrande() {
  let s = 7;
  const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const escolhe = (l) => l[Math.floor(rnd() * l.length)];
  const usados = new Set();
  const porPrimeiro = new Map(); // para não criar duplicados por acaso (só os plantados no fim)
  const nomeNovo = () => {
    for (;;) {
      const p = escolhe(PRIMEIROS);
      const n = `${p} ${rnd() < 0.3 ? escolhe(APELIDOS) + " " : ""}${escolhe(APELIDOS)}`;
      const irmaos = porPrimeiro.get(p) ?? [];
      if (usados.has(n) || irmaos.some((x) => parecidos({ tipo: "pessoa", nome: x }, { tipo: "pessoa", nome: n }))) continue;
      usados.add(n); porPrimeiro.set(p, [...irmaos, n]);
      return n;
    }
  };
  const entidades = [], relacoes = [];
  let k = 0;
  const ent = (tipo, nome, descricao = null, sector = null) => { const ref = "g" + ++k; entidades.push([ref, tipo, nome, descricao, sector]); return ref; };
  const liga = (o, tipo, d, tempo = "atual", forca = "media", contexto = null) => relacoes.push([o, tipo, d, tempo, forca, contexto]);

  // 60 empresas inventadas, com sector.
  const empresas = [];
  const nomesEmp = new Set();
  while (empresas.length < 60) {
    const [pref, sector] = PREFIXOS[empresas.length % PREFIXOS.length];
    const nome = `${pref} ${escolhe(APELIDOS)}${rnd() < 0.3 ? " & Filhos" : ""}`;
    if (nomesEmp.has(nome)) continue;
    nomesEmp.add(nome);
    empresas.push({ ref: ent("empresa", nome, null, sector), nome });
  }
  const fiacao = ent("empresa", "Fiação Alvorada", "Fiação e tinturaria", "têxtil");
  const uni = ent("grupo", "Universidade do Lima", null, null);
  liga("eu", "trabalhou em", fiacao, "passado");
  liga("eu", "estudou em", uni, "passado");

  /** Pessoa que (às vezes) está agora numa empresa, com o cargo na descrição. */
  const pessoa = (prob = 0.6) => {
    const nome = nomeNovo();
    if (rnd() >= prob) return { ref: ent("pessoa", nome), nome };
    const emp = escolhe(empresas), cargo = escolhe(CARGOS);
    const ref = ent("pessoa", nome, `${cargo} na ${emp.nome}`);
    liga(ref, cargo === "CEO" ? "CEO de" : "trabalha em", emp.ref, "atual", "forte");
    return { ref, nome };
  };
  const diretos = [];
  const circulo = (n, rel, tempo, org, relOrg, contexto = null, forca = "media") => {
    for (let i = 0; i < n; i++) {
      const p = pessoa();
      liga("eu", rel, p.ref, tempo, forca, contexto);
      if (org) liga(p.ref, relOrg, org, tempo, "media");
      diretos.push(p);
    }
  };
  circulo(240, "trabalhou com", "passado", "modanet", "trabalhou em", "Modanet");
  circulo(120, "trabalhou com", "passado", fiacao, "trabalhou em", "Fiação Alvorada");
  circulo(22, "trabalha com", "atual", "lumio", "trabalha em", "Lumio", "forte");
  circulo(70, "estudou com", "passado", uni, "estudou em", "Universidade do Lima");
  circulo(18, "conhece", "atual", "cnn", "membro de", "Clube Negócios Norte");
  for (const rel of ["primo de", "prima de", "tio de", "cunhado de", "primo de", "prima de", "tia de", "cunhada de"]) {
    const p = pessoa(0.5); liga("eu", rel, p.ref, "atual", "forte"); diretos.push(p);
  }
  circulo(40, "conhece", "atual", null, null, null, "fraca");

  // 2.º nível: 380 pessoas que os contactos conhecem; 3.º nível: 40.
  const segundo = [];
  for (let i = 0; i < 380; i++) {
    const p = pessoa(1);
    liga(escolhe(diretos).ref, ["conhece", "trabalhou com", "amigo de", "cliente de"][i % 4], p.ref, "atual", ["media", "fraca", "forte"][i % 3]);
    segundo.push(p);
  }
  for (let i = 0; i < 40; i++) { const p = pessoa(1); liga(escolhe(segundo).ref, "conhece", p.ref); }

  // Duplicados plantados: "(LinkedIn)" e nome do meio a mais.
  for (let i = 0; i < 4; i++) {
    const b = diretos[30 + i * 41];
    liga("eu", "conhece", ent("pessoa", `${b.nome} (LinkedIn)`), "atual", "fraca", "importação de contactos");
  }
  for (let i = 0; i < 4; i++) {
    const b = diretos[50 + i * 37], partes = b.nome.split(" ");
    if (partes.length !== 2) continue;
    const nome = `${partes[0]} ${APELIDOS[(i * 11 + 3) % APELIDOS.length]} ${partes[1]}`;
    if (usados.has(nome)) continue;
    usados.add(nome);
    liga("eu", "conhece", ent("pessoa", nome), "atual", "fraca", "evento");
  }
  return { entidades, relacoes };
}

/** Semente pequena (casos de teste) + rede grande. */
export function sementeGrande() {
  const g = gerarSementeGrande();
  return { entidades: [...SEMENTE.entidades, ...g.entidades], relacoes: [...SEMENTE.relacoes, ...g.relacoes] };
}

/** Para testes em Node: a rede grande já expandida em objetos (ids = refs). */
export function gerarRedeGrande() {
  const s = sementeGrande();
  const entidades = [{ id: "eu", tipo: "pessoa", nome: "Eu", e_eu: true, sem_nome: false }];
  const factos = [];
  for (const [ref, tipo, nome, descricao, sector, fs, semNome] of s.entidades) {
    entidades.push({ id: ref, tipo, nome, descricao, sector, sem_nome: !!semNome, e_eu: false });
    for (const f of fs ?? []) factos.push({ entidade_id: ref, texto: f });
  }
  const relacoes = s.relacoes.map(([o, tipo, d, tempo, forca, contexto], i) =>
    ({ id: "r" + i, origem_id: o, destino_id: d, tipo, tempo, forca, contexto: contexto ?? null }));
  return { entidades, relacoes, factos, euId: "eu" };
}
