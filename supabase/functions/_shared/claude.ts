import Anthropic from "npm:@anthropic-ai/sdk@^0";

// Modelo configurável pelo segredo CLAUDE_MODEL. Por omissão o Haiku 5.5 (o mais barato);
// se a extração falhar em frases difíceis, mudar para "claude-sonnet-5-5".
export const MODELO = Deno.env.get("CLAUDE_MODEL") ?? "claude-haiku-5-5";
// O Haiku não tem modelo de recurso no servidor em caso de recusa.
const COM_RECURSO = !MODELO.includes("haiku");

const client = new Anthropic(); // lê ANTHROPIC_API_KEY dos segredos

/** Uma chamada com saída JSON validada por esquema. Devolve o objeto. */
export async function pedirJSON<T>(opts: {
  system: string;
  user: string;
  schema: Record<string, unknown>;
  effort?: "low" | "medium" | "high";
}): Promise<T> {
  const resposta = await client.beta.messages.create({
    model: MODELO,
    max_tokens: 16000,
    ...(COM_RECURSO ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {}),
    system: [{ type: "text", text: opts.system, cache_control: { type: "ephemeral" } }],
    messages: [{ role: "user", content: opts.user }],
    output_config: {
      effort: opts.effort ?? "low",
      format: { type: "json_schema", schema: opts.schema },
    },
  });

  if (resposta.stop_reason === "refusal") throw new Error("A IA recusou processar este texto.");
  if (resposta.stop_reason === "max_tokens") throw new Error("Resposta da IA cortada (texto demasiado longo).");
  let texto = "";
  for (const b of resposta.content) if (b.type === "text") texto += b.text;
  return JSON.parse(texto) as T;
}

// Ajudantes de esquema
export const str = { type: "string" };
export const strOuNull = { anyOf: [{ type: "string" }, { type: "null" }] };
export const enumDe = (...v: string[]) => ({ type: "string", enum: v });
export const obj = (props: Record<string, unknown>) => ({
  type: "object",
  properties: props,
  required: Object.keys(props),
  additionalProperties: false,
});
export const lista = (items: unknown) => ({ type: "array", items });
