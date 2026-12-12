import test from "node:test";
import assert from "node:assert/strict";
import { niveis, circulos, duplicados, sectorLargo, chaveNome } from "../web/lib/mapa.js";

// Rede fictícia.
const E = (id, tipo, nome, extra = {}) => ({ id, tipo, nome, e_eu: id === "eu", sem_nome: false, ...extra });
const R = (o, tipo, d, tempo = "atual") => ({ origem_id: o, destino_id: d, tipo, tempo, forca: "media" });
const rede = {
  entidades: [E("eu", "pessoa", "Eu"), E("clube", "grupo", "Clube Norte"), E("ana", "pessoa", "Ana Lima"), E("rui", "pessoa", "Rui Mota"),
    E("ze", "pessoa", "José Cruz"), E("prima", "pessoa", "Inês Prego"), E("tex", "empresa", "Tecelagem Sol", { sector: "têxtil" }),
    E("tex2", "empresa", "Tecelagem Sol Lda"), E("dono", "pessoa", "Dono da Tecelagem", { sem_nome: true })],
  relacoes: [R("eu", "membro de", "clube"), R("ana", "membro de", "clube"), R("rui", "membro de", "clube"), R("eu", "conhece", "ana"),
    R("eu", "conhece", "rui"), R("eu", "primos", "prima"), R("eu", "trabalhou com", "ze", "passado"), R("ze", "trabalha em", "tex"),
    R("tex", "tem dono", "dono")],
};

test("níveis = distância a mim", () => {
  const n = niveis(rede.relacoes, "eu");
  assert.equal(n.get("ana"), 1); assert.equal(n.get("tex"), 2); assert.equal(n.get("dono"), 3); assert.equal(n.has("tex2"), false);
});

test("círculos: membros do mesmo grupo juntam-se, com o grupo lá dentro", () => {
  const { circulos: cs, soltos } = circulos(rede, "eu");
  const clube = cs.find((c) => c.nome === "Clube Norte");
  assert.deepEqual(clube.membros.map((m) => m.e.id).sort(), ["ana", "clube", "rui"]);
  // Família com 1 pessoa não chega para círculo.
  assert.ok(soltos.some((v) => v.e.id === "prima"));
});

test("círculos: família que está numa organização aparece nos dois", () => {
  const r = { entidades: [...rede.entidades, E("irma", "pessoa", "Sara Prego")],
    relacoes: [...rede.relacoes, R("eu", "irmã", "irma"), R("prima", "membro de", "clube")] };
  const { circulos: cs, soltos } = circulos(r, "eu");
  const ids = (n) => cs.find((c) => c.nome === n).membros.map((m) => m.e.id).sort();
  assert.deepEqual(ids("Família"), ["irma", "prima"]);
  assert.deepEqual(ids("Clube Norte"), ["ana", "clube", "prima", "rui"]);
  assert.ok(!soltos.some((v) => v.e.id === "prima"));
  // Só na família e num grupo que se desfaz: não aparece também em Outros.
  const r2 = { entidades: rede.entidades, relacoes: [...rede.relacoes, R("prima", "membro de", "clube")] };
  const c2 = circulos(r2, "eu");
  assert.equal([...c2.soltos, ...c2.circulos.flatMap((c) => c.membros)].filter((v) => v.e.id === "prima").length, 1);
  // Família que trabalha numa empresa onde tenho outro contacto (a empresa não está ligada a mim).
  const r3 = { entidades: [...rede.entidades, E("cam", "grupo", "Câmara Fictícia"), E("luis", "pessoa", "Luís Sá")],
    relacoes: [...rede.relacoes, R("prima", "chefe de divisão em", "cam"), R("luis", "trabalha em", "cam"), R("eu", "conhece", "luis")] };
  const c3 = circulos(r3, "eu");
  assert.deepEqual(c3.circulos.find((c) => c.nome === "Câmara Fictícia").membros.map((m) => m.e.id).sort(), ["luis", "prima"]);
});

test("duplicados ignoram Lda e acentos, não as entidades sem nome", () => {
  assert.equal(chaveNome("Tecelagem Sol Lda"), chaveNome("Tecelagem Sol"));
  const d = duplicados(rede.entidades);
  assert.equal(d.length, 1);
  assert.deepEqual(d[0].map((e) => e.id).sort(), ["tex", "tex2"]);
});

test("sector largo a partir do texto livre", () => {
  assert.equal(sectorLargo({ tipo: "empresa", sector: "têxteis técnicos" }), "Indústria e têxtil");
  assert.equal(sectorLargo({ tipo: "empresa", sector: "livestreaming e gravação de eventos" }), "Eventos e media");
  assert.equal(sectorLargo({ tipo: "pessoa", sector: "têxtil" }), null);
});

test("duplicados apanham nomes parecidos", () => {
  const P = (id, nome) => E(id, "pessoa", nome);
  const l = [P("a", "Nuno Teixo (Exemplo)"), P("b", "Nuno Teixo"), P("c", "Ivo Lameiro"), P("d", "Ivo Paulo Lameiro"), P("e", "Nuno Varela"), P("f", "Ivo Barata")];
  const pares = duplicados(l).map((p) => p.map((e) => e.id).sort().join(""));
  assert.deepEqual(pares.sort(), ["ab", "cd"]);
});
