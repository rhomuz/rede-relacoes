import test from "node:test";
import assert from "node:assert/strict";
import { niveis, circulos, duplicados, sectorLargo, chaveNome, dispor } from "../web/lib/mapa.js";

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

test("dispor: sem sobreposições fortes", () => {
  const itens = Array.from({ length: 20 }, (_, i) => ({ chave: "p" + i, tipo: "pessoa", tamanho: 30, rotulo: 50 }));
  const pos = [...dispor(itens, 400, 440).values()];
  let min = Infinity;
  for (let i = 0; i < pos.length; i++) for (let j = i + 1; j < pos.length; j++) min = Math.min(min, Math.hypot(pos[i].x - pos[j].x, pos[i].y - pos[j].y));
  assert.ok(min > 25, "distância mínima " + min);
});

test("duplicados apanham nomes parecidos", () => {
  const P = (id, nome) => E(id, "pessoa", nome);
  const l = [P("a", "Nuno Teixo (Exemplo)"), P("b", "Nuno Teixo"), P("c", "Ivo Lameiro"), P("d", "Ivo Paulo Lameiro"), P("e", "Nuno Varela"), P("f", "Ivo Barata")];
  const pares = duplicados(l).map((p) => p.map((e) => e.id).sort().join(""));
  assert.deepEqual(pares.sort(), ["ab", "cd"]);
});

test("disporGrupos: membros do mesmo grupo ficam juntos", async () => {
  const { disporGrupos } = await import("../web/lib/mapa.js");
  const itens = [...Array.from({ length: 12 }, (_, i) => ({ chave: "a" + i, tipo: "pessoa", tamanho: 24, rotulo: 40, grupo: "A" })),
    ...Array.from({ length: 12 }, (_, i) => ({ chave: "b" + i, tipo: "pessoa", tamanho: 24, rotulo: 40, grupo: "B" })),
    ...Array.from({ length: 6 }, (_, i) => ({ chave: "s" + i, tipo: "pessoa", tamanho: 30, rotulo: 40 }))];
  const { pos, manchas } = disporGrupos(itens, 500, 550);
  const A = manchas.find((m) => m.grupo === "A"), B = manchas.find((m) => m.grupo === "B");
  const dentro = (m, k) => Math.hypot(pos.get(k).x - m.x, pos.get(k).y - m.y) <= m.r;
  for (let i = 0; i < 12; i++) { assert.ok(dentro(A, "a" + i)); assert.ok(dentro(B, "b" + i)); }
  assert.ok(Math.hypot(A.x - B.x, A.y - B.y) > 40, "manchas separadas");
});
