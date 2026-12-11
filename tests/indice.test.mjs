import test from "node:test";
import assert from "node:assert/strict";
import { criarIndice } from "../web/lib/indice.js";
import { gerarRedeGrande } from "./ux/rede-grande.js";

// Rede fictícia pequena.
const E = (id, tipo, nome, extra = {}) => ({ id, tipo, nome, e_eu: id === "eu", sem_nome: false, ...extra });
const R = (o, tipo, d, tempo = "atual", forca = "media") => ({ id: o + d + tipo, origem_id: o, destino_id: d, tipo, tempo, forca });
const rede = {
  entidades: [E("eu", "pessoa", "Eu"), E("ana", "pessoa", "Ana Lima"), E("rui", "pessoa", "Rui Mota"), E("ze", "pessoa", "José Cruz"),
    E("tex", "empresa", "Tecelagem Sol", { sector: "têxtil" }), E("ceo", "pessoa", "Vera Dias"), E("solto", "pessoa", "Sem Ligação")],
  relacoes: [R("eu", "conhece", "ana", "atual", "fraca"), R("eu", "trabalhou com", "rui", "passado", "forte"), R("eu", "trabalhou em", "tex", "passado"),
    R("ana", "conhece", "ze"), R("rui", "amigo de", "ze", "atual", "forte"), R("ze", "trabalha em", "tex"), R("ceo", "CEO de", "tex")],
  factos: [{ entidade_id: "ze", texto: "faz fagotes" }],
};

test("níveis, caminho e a quem pedir", () => {
  const ix = criarIndice(rede, "eu");
  assert.equal(ix.nivel.get("ze"), 2);
  assert.equal(ix.nivel.has("solto"), false);
  // Rui (forte) ganha à Ana (fraca) como ponte para o José.
  assert.equal(ix.aQuemPedir("ze").id, "rui");
  assert.deepEqual(ix.caminho("ze").nos, ["eu", "rui", "ze"]);
  // Vera chega-se pela empresa: não há pessoa a quem pedir.
  assert.equal(ix.nivel.get("ceo"), 2);
  assert.equal(ix.aQuemPedir("ceo"), null);
  assert.equal(ix.aQuemPedir("ana"), null);
  assert.deepEqual(ix.pontes("ze").map((v) => v.e.id), ["rui", "ana"]);
});

test("contactos, vizinhos e texto", () => {
  const ix = criarIndice(rede, "eu");
  assert.equal(ix.contactos("tex"), 2);
  assert.equal(ix.vizinhos("tex").find((v) => v.e.id === "eu").tempo, "passado");
  assert.ok(ix.texto("ze").includes("fagotes"));
  assert.ok(ix.texto("tex").includes("textil"));
});

test("rede de 1000: índice e duplicados rápidos", () => {
  const r = gerarRedeGrande();
  assert.ok(r.entidades.filter((e) => e.tipo === "pessoa").length >= 900);
  const t0 = performance.now();
  const ix = criarIndice(r, r.euId);
  const dups = ix.duplicados();
  ix.circulos();
  for (const e of r.entidades) ix.aQuemPedir(e.id);
  const ms = performance.now() - t0;
  assert.ok(dups.length >= 6, "duplicados plantados: " + dups.length);
  assert.ok(ms < 400, `demorou ${ms.toFixed(0)} ms`);
});
