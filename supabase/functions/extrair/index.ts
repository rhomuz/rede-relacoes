// Recebe { texto, respostas?: [{pergunta, resposta}] } e devolve a proposta de entidades,
// relações e perguntas para o ecrã de confirmação. Não grava nada.
import { withSupabase } from "npm:@supabase/server@1";
import { enumDe, lista, obj, pedirJSON, str, strOuNull } from "../_shared/claude.ts";
import { catalogo, lerRede, relacoesDe } from "../_shared/rede.ts";
import { candidatos } from "../_shared/candidatos.js";
import { PROMPT_EXTRACAO } from "./prompt.ts";

const ESQUEMA = obj({
  entidades: lista(obj({
    ref: str,
    tipo: enumDe("pessoa", "empresa", "grupo", "local"),
    nome: str,
    sem_nome: { type: "boolean" },
    descricao: strOuNull,
    sector: strOuNull,
    factos: lista(str),
    corresponde_a: strOuNull,
    certeza: enumDe("alta", "baixa"),
  })),
  relacoes: lista(obj({
    origem: str,
    destino: str,
    tipo: str,
    tempo: enumDe("passado", "atual", "futuro"),
    data: strOuNull,
    forca: enumDe("forte", "media", "fraca"),
    contexto: strOuNull,
    nota: strOuNull,
  })),
  perguntas: lista(obj({ pergunta: str, opcoes: lista(str) })),
});

interface Proposta {
  entidades: {
    ref: string; tipo: string; nome: string; sem_nome: boolean; descricao: string | null;
    sector: string | null; factos: string[]; corresponde_a: string | null; certeza: string;
  }[];
  relacoes: { origem: string; destino: string }[];
  perguntas: { pergunta: string; opcoes: string[] }[];
}

export default {
  fetch: withSupabase({ auth: "user" }, async (req: Request, ctx: { supabase: unknown }) => {
    try {
      const { texto, respostas } = await req.json();
      if (typeof texto !== "string" || !texto.trim()) {
        return Response.json({ erro: "Texto vazio." }, { status: 400 });
      }
      if (texto.length > 4000) {
        return Response.json({ erro: "Texto demasiado longo (máx. 4000 caracteres)." }, { status: 400 });
      }

      const rede = await lerRede(ctx.supabase);
      const eu = rede.entidades.find((e) => e.e_eu);
      // Só as entidades que o texto (e as respostas) parecem mencionar: custo constante.
      const tudo = texto + " " + (Array.isArray(respostas) ? respostas.map((r: { resposta: string }) => r.resposta).join(" ") : "");
      const { texto: cat, curto } = catalogo(rede, { entidades: candidatos(rede.entidades, tudo, 40) });
      const perfil = eu ? relacoesDe(rede, eu.id) : "";

      let pedido = `<rede_existente>\n${cat || "(nenhuma entidade parecida)"}\n</rede_existente>\n\n` +
        `<perfil_do_utilizador>\n${perfil || "(sem informação)"}\n</perfil_do_utilizador>\n\n` +
        `<texto>\n${texto.trim()}\n</texto>`;
      if (Array.isArray(respostas) && respostas.length) {
        pedido += "\n\n<respostas_do_utilizador>\n" +
          respostas.map((r: { pergunta: string; resposta: string }) =>
            `P: ${r.pergunta}\nR: ${r.resposta}`).join("\n") +
          "\n</respostas_do_utilizador>";
      }

      const p = await pedirJSON<Proposta>({ system: PROMPT_EXTRACAO, user: pedido, schema: ESQUEMA });

      // Traduz ids curtos (E12) para uuid e descarta correspondências inventadas.
      const nomes = new Map(rede.entidades.map((e) => [e.id, e.nome]));
      for (const e of p.entidades) {
        const id = e.corresponde_a ? curto.get(e.corresponde_a) : undefined;
        (e as Record<string, unknown>).corresponde_a = id ?? null;
        (e as Record<string, unknown>).corresponde_nome = id ? nomes.get(id) : null;
      }
      // Relações têm de apontar para refs existentes na proposta (ou "eu").
      const refs = new Set(["eu", ...p.entidades.map((e) => e.ref)]);
      p.relacoes = p.relacoes.filter((r) => refs.has(r.origem) && refs.has(r.destino) && r.origem !== r.destino);

      return Response.json(p);
    } catch (e) {
      console.error(e);
      return Response.json({ erro: (e as Error).message }, { status: 500 });
    }
  }),
};
