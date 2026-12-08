import { test } from "node:test";
import assert from "node:assert/strict";
import { encontrarCaminhos, filtrarEntidades } from "../web/lib/caminhos.js";

// Rede montada a partir das frases de exemplo (fictícias).
const E = (id, tipo, nome, extra = {}) => ({ id, tipo, nome, ...extra });
const entidades = [
  E("eu", "pessoa", "Eu"),
  E("nuno", "pessoa", "Nuno Reis"), E("modanet", "empresa", "Modanet"),
  E("tecelvale", "empresa", "Tecelvale", { sector: "têxtil" }),
  E("ceo_tmg", "pessoa", "CEO da KPR Automotive"), E("kpr", "empresa", "KPR Automotive"),
  E("hugo", "pessoa", "Hugo Martins"), E("bruno", "pessoa", "Bruno Costa"),
  E("pedal", "empresa", "Pedal Clube", { sector: "ciclismo" }),
  E("sara", "pessoa", "Sara Lopes"), E("donos_vima", "pessoa", "Donos da Lusotrama"),
  E("vima", "empresa", "Lusotrama"), E("carla", "pessoa", "Carla Neves", { notas: "prima" }),
  E("camara", "grupo", "Câmara Municipal de Braga"),
];
const R = (origem_id, destino_id, tipo, forca, tempo = "atual") => ({ origem_id, destino_id, tipo, forca, tempo });
const relacoes = [
  R("eu", "nuno", "trabalhou com", "media", "passado"),
  R("eu", "modanet", "trabalhou em", "media", "passado"),
  R("nuno", "modanet", "trabalhou em", "media", "passado"),
  R("nuno", "tecelvale", "conhece pessoas em", "fraca"),
  R("nuno", "ceo_tmg", "conhece", "media"), R("ceo_tmg", "kpr", "CEO de", "forte"),
  R("eu", "hugo", "anda de bicicleta com", "forte"),
  R("hugo", "modanet", "trabalhou em", "media", "passado"),
  R("hugo", "bruno", "conhece", "media"), R("bruno", "pedal", "dono de", "forte"),
  R("eu", "sara", "membro do mesmo clube de networking", "media"),
  R("sara", "donos_vima", "conhece", "media"), R("donos_vima", "vima", "donos de", "forte"),
  R("eu", "carla", "primo de", "forte"), R("carla", "camara", "trabalha em", "forte"),
];
const rede = { entidades, relacoes };

test("ciclismo: Hugo → Bruno → Pedal Clube primeiro", () => {
  const c = encontrarCaminhos(rede, "eu", ["pedal"]);
  assert.deepEqual(c[0].nos, ["eu", "hugo", "bruno", "pedal"]);
});

test("Câmara de Braga via Carla (forte) é o melhor", () => {
  const c = encontrarCaminhos(rede, "eu", ["camara", "kpr"]);
  assert.equal(c[0].alvo, "camara");
  assert.deepEqual(c[0].nos, ["eu", "carla", "camara"]);
});

test("KPR via Nuno e CEO, dentro de 3 saltos", () => {
  const c = encontrarCaminhos(rede, "eu", ["kpr"]);
  assert.deepEqual(c[0].nos, ["eu", "nuno", "ceo_tmg", "kpr"]);
});

test("caminho por pessoa vale mais que por empresa", () => {
  const c = encontrarCaminhos(rede, "eu", ["hugo"], { maxArestas: 3 });
  assert.deepEqual(c[0].nos, ["eu", "hugo"]);
  // via Modanet existe mas fica atrás
  assert.ok(c.some((x) => x.nos[1] === "modanet"));
  assert.ok(c.findIndex((x) => x.nos[1] === "modanet") > 0);
});

test("respeita limite de arestas", () => {
  const c = encontrarCaminhos(rede, "eu", ["kpr"], { maxArestas: 2 });
  assert.equal(c.length, 0);
});

test("pesquisa simples sem acentos e por notas", () => {
  assert.deepEqual(filtrarEntidades(entidades, [], "sara").map((e) => e.id), ["sara"]);
  assert.deepEqual(filtrarEntidades(entidades, [], "prima").map((e) => e.id), ["carla"]);
  assert.deepEqual(filtrarEntidades(entidades, [{ entidade_id: "hugo", texto: "faz fagotes" }], "fagote").map((e) => e.id), ["hugo"]);
});
