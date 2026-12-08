import { test } from "node:test";
import assert from "node:assert/strict";
import { candidatos } from "../supabase/functions/_shared/candidatos.js";

const E = (id, nome, extra = {}) => ({ id, nome, ...extra });
// Rede grande: 1000 entidades de enchimento + as que interessam.
const rede = [
  E("eu", "Eu", { e_eu: true }),
  E("nuno", "Nuno Reis"), E("solar", "Solar Norte"), E("ceo_solar", "CEO da Solar Norte"),
  E("vima", "Lusotrama"), E("donos", "Donos da Lusotrama"), E("lumio", "Lumio"), E("kpr", "KPR Automotive"),
  ...Array.from({ length: 1000 }, (_, i) => E("x" + i, `Pessoa Aleatória ${i}`)),
];
const ids = (t, max) => candidatos(rede, t, max).map((e) => e.id);

test("encontra nomes em minúsculas e sem acentos (ditado)", () => {
  const r = ids("o nuno reis conhece malta na tecelvale");
  assert.equal(r[0], "nuno");
});
test("nome colado ('solarnorte') bate com 'Solar Norte'", () => {
  const r = ids("Conheci o CEO da solarnorte no jantar");
  assert.ok(r.includes("solar") && r.includes("ceo_solar"));
});
test("entidade sem nome aparece quando o texto fala da empresa", () => {
  assert.ok(ids("o CEO da lusotrama é o Manuel Pinto").includes("donos"));
});
test("não envia a rede toda e nunca o próprio utilizador", () => {
  const r = ids("o nuno conhece a KPR automative e trabalhou comigo na lumio");
  assert.ok(r.length < 10, `enviou ${r.length}`);
  assert.ok(r.includes("kpr") && r.includes("lumio") && r.includes("nuno"));
  assert.ok(!r.includes("eu"));
});
test("respeita o máximo", () => {
  assert.equal(ids("pessoa aleatória", 40).length, 40);
});

import { mencionadas } from "../supabase/functions/_shared/candidatos.js";
import fs from "node:fs";
test("pergunta com nome resolve sem IA", () => {
  const r = mencionadas(rede, "quem é que eu conheço que me faça chegar à solar norte").map((e) => e.id);
  assert.deepEqual(r.sort(), ["ceo_solar", "solar"]);
  assert.deepEqual(mencionadas(rede, "quem me faz chegar à lusotrama?").map((e) => e.id).sort(), ["donos", "vima"]);
  assert.deepEqual(mencionadas(rede, "quem me apresenta a empresas de calçado?"), []);
});
test("cópia web igual ao original", () => {
  const a = fs.readFileSync(new URL("../supabase/functions/_shared/candidatos.js", import.meta.url), "utf8");
  const b = fs.readFileSync(new URL("../web/lib/candidatos.js", import.meta.url), "utf8");
  assert.equal(b.split("\n").slice(1).join("\n"), a);
});
