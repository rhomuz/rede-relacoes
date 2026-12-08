// Recebe { pergunta } e devolve { interpretacao, alvos: [{ id, motivo }] }.
// Os caminhos até aos alvos são calculados na app (web/lib/caminhos.js).
import { withSupabase } from "npm:@supabase/server@1";
import { lista, obj, pedirJSON, str } from "../_shared/claude.ts";
import { catalogo, lerRede } from "../_shared/rede.ts";

const PROMPT = `És o motor de pesquisa de uma app pessoal de rede de contactos profissionais (português de Portugal). O utilizador faz uma pergunta como "quem me pode fazer chegar a empresas de calçado?", "quem me apresenta ao CEO da Tecelvale?" ou "quem faz fagotes?". A app calcula depois os caminhos na rede entre o utilizador e cada alvo.

A tua tarefa: escolher na <rede> as entidades-ALVO da pergunta, isto é, aquilo a que o utilizador quer chegar (não os intermediários).
- Pergunta por sector ou tipo de empresa: alvos são as empresas desse sector (usa o campo sector e conhecimento geral sobre o nome da empresa) e pessoas cujos factos ou descrição encaixam.
- Pergunta por uma pessoa ou papel ("CEO da Tecelvale"): o alvo é essa entidade; se não existir mas existir a empresa, o alvo é a empresa.
- Pergunta por um facto ou competência ("quem percebe de AVAC?"): alvos são as entidades cujos factos, notas ou descrição encaixam.
- Inclui correspondências razoáveis mas não forçadas. Ordena da mais relevante para a menos. Máximo 15.
- motivo: meia frase a explicar porque é alvo ("empresa de calçado", "facto: instalou AVAC").
- interpretacao: uma frase curta a dizer o que procuraste.
- Se nada encaixar, alvos vazio.

Responde apenas com o JSON pedido.`;

const ESQUEMA = obj({
  interpretacao: str,
  alvos: lista(obj({ id: str, motivo: str })),
});

export default {
  fetch: withSupabase({ auth: "user" }, async (req: Request, ctx: { supabase: unknown }) => {
    try {
      const { pergunta } = await req.json();
      if (typeof pergunta !== "string" || !pergunta.trim()) {
        return Response.json({ erro: "Pergunta vazia." }, { status: 400 });
      }
      const rede = await lerRede(ctx.supabase);
      const { texto, curto } = catalogo(rede, { comNotas: true });
      if (!texto) return Response.json({ interpretacao: "A rede ainda está vazia.", alvos: [] });

      const r = await pedirJSON<{ interpretacao: string; alvos: { id: string; motivo: string }[] }>({
        system: PROMPT,
        user: `<rede>\n${texto}\n</rede>\n\n<pergunta>${pergunta.trim()}</pergunta>`,
        schema: ESQUEMA,
      });
      r.alvos = r.alvos
        .map((a) => ({ ...a, id: curto.get(a.id) ?? "" }))
        .filter((a) => a.id);
      return Response.json(r);
    } catch (e) {
      console.error(e);
      return Response.json({ erro: (e as Error).message }, { status: 500 });
    }
  }),
};
