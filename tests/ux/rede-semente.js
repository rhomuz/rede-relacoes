// Rede fictícia de partida (todos os nomes são inventados).
// Formato compacto: entidades [ref, tipo, nome, descricao, sector, factos?, sem_nome?]
// relações [origem, tipo, destino, tempo, forca, contexto?, nota?]
export const SEMENTE = {
  entidades: [
    ["lumio", "empresa", "Lumio", "Software de gestão de energia", "software"],
    ["modanet", "empresa", "Modanet", "Loja online de moda", "comércio eletrónico de moda"],
    ["codexa", "empresa", "Codexa", "Consultoria de software", "software"],
    ["tecelvale", "empresa", "Tecelvale", "Tecelagem", "têxtil"],
    ["lusotrama", "empresa", "Lusotrama", "Fios e malhas", "têxtil"],
    ["ribamar", "empresa", "Calçados Ribamar", "Fábrica de calçado", "calçado"],
    ["passo", "empresa", "Passo Firme", "Marca de calçado de trabalho", "calçado"],
    ["solar", "empresa", "Solar Norte", "Instalação de painéis solares", "energia solar"],
    ["pedal", "empresa", "Pedal Clube", "Loja e oficina de bicicletas", "ciclismo"],
    ["brisa", "empresa", "Brisa Lab", "Estúdio de design de produto", "design"],
    ["lameiro", "empresa", "Quinta do Lameiro", "Produtor de vinho", "vinho"],
    ["cnn", "grupo", "Clube Negócios Norte", "Grupo de networking empresarial", null],
    ["camara", "grupo", "Câmara Municipal de Vale Alto", null, null],
    ["parque", "local", "Parque Tecnológico do Ave", null, null],
    ["nuno", "pessoa", "Nuno Reis", "Diretor de produto na Codexa", null, ["gosta de trail running"]],
    ["sara", "pessoa", "Sara Lopes", "Advogada", null],
    ["ines", "pessoa", "Inês Lopes", "Designer na Brisa Lab", null],
    ["hugo", "pessoa", "Hugo Martins", "Engenheiro civil", null],
    ["bruno", "pessoa", "Bruno Costa", "Dono da Pedal Clube", null],
    ["rita", "pessoa", "Rita Gomes", "CEO da Tecelvale", null, ["filhos: Tomás e Leonor"]],
    ["paulo", "pessoa", "Paulo Viana", "Presidente do Clube Negócios Norte", null],
    ["marta", "pessoa", "Marta Sousa", "Contabilista", null, ["faz contabilidade para várias fábricas de calçado"]],
    ["ceosolar", "pessoa", "CEO da Solar Norte", null, null, [], true],
    ["joana", "pessoa", "Joana Ferreira", "Diretora comercial na Calçados Ribamar", null],
    ["rui", "pessoa", "Rui Teixeira", "Gestor de projetos na Lumio", null],
    ["carla", "pessoa", "Carla Mendes", "Chefe de divisão de desenvolvimento económico", null],
    ["filipe", "pessoa", "Filipe Antunes", "Técnico de AVAC", null, ["instalou AVAC em muitas empresas do Parque Tecnológico do Ave"]],
    ["andre", "pessoa", "André Pires", "Músico", null, ["faz fagotes"]],
    ["daniel", "pessoa", "Daniel Almeida", "Dono da Lusotrama", null],
    ["helena", "pessoa", "Helena Duarte", "Enóloga na Quinta do Lameiro", null],
  ],
  relacoes: [
    ["eu", "trabalha em", "lumio", "atual", "forte"],
    ["eu", "trabalhou em", "modanet", "passado", "media"],
    ["eu", "membro de", "cnn", "atual", "media"],
    ["eu", "trabalhou com", "nuno", "passado", "media", "Modanet"],
    ["nuno", "trabalhou em", "modanet", "passado", "media"],
    ["nuno", "trabalha em", "codexa", "atual", "forte"],
    ["eu", "conhece", "sara", "atual", "forte", "amiga da faculdade"],
    ["sara", "irmã de", "ines", "atual", "forte"],
    ["ines", "trabalha em", "brisa", "atual", "forte"],
    ["eu", "anda de bicicleta com", "hugo", "atual", "forte"],
    ["hugo", "conhece", "bruno", "atual", "media"],
    ["bruno", "dono de", "pedal", "atual", "forte"],
    ["eu", "conhece", "paulo", "atual", "media", "Clube Negócios Norte"],
    ["paulo", "membro de", "cnn", "atual", "forte"],
    ["paulo", "conhece", "rita", "atual", "media", "Clube Negócios Norte"],
    ["rita", "CEO de", "tecelvale", "atual", "forte"],
    ["eu", "conhece", "marta", "atual", "fraca", "jantar de Natal do Clube Negócios Norte"],
    ["marta", "conhece", "joana", "atual", "media"],
    ["joana", "trabalha em", "ribamar", "atual", "forte"],
    ["ceosolar", "CEO de", "solar", "atual", "forte"],
    ["rui", "conhece", "ceosolar", "atual", "fraca"],
    ["eu", "trabalha com", "rui", "atual", "forte", "Lumio"],
    ["rui", "trabalha em", "lumio", "atual", "forte"],
    ["eu", "conhece", "carla", "atual", "media", "reunião na câmara"],
    ["carla", "trabalha em", "camara", "atual", "forte"],
    ["eu", "conhece", "filipe", "atual", "fraca"],
    ["lumio", "escritório em", "parque", "atual", "media"],
    ["eu", "conhece", "andre", "atual", "fraca"],
    ["paulo", "conhece", "daniel", "atual", "fraca"],
    ["daniel", "dono de", "lusotrama", "atual", "forte"],
    ["eu", "conhece", "helena", "passado", "fraca", "prova de vinhos"],
    ["helena", "trabalha em", "lameiro", "atual", "forte"],
  ],
};

export function semearNoNavegador(semente) {
  const uid = () => crypto.randomUUID();
  const t = new Date(Date.now() - 86400e3 * 10).toISOString();
  const ids = { eu: uid() };
  const entidades = [{ id: ids.eu, tipo: "pessoa", nome: "Eu", e_eu: true, sem_nome: false, criado_em: t }];
  const factos = [];
  for (const [ref, tipo, nome, descricao, sector, fs, semNome] of semente.entidades) {
    ids[ref] = uid();
    entidades.push({ id: ids[ref], tipo, nome, descricao, sector, sem_nome: !!semNome, e_eu: false, notas: null, criado_em: t });
    for (const f of fs ?? []) factos.push({ id: uid(), entidade_id: ids[ref], texto: f, criado_em: t });
  }
  const relacoes = semente.relacoes.map(([o, tipo, d, tempo, forca, contexto, nota]) =>
    ({ id: uid(), origem_id: ids[o], destino_id: ids[d], tipo, tempo, forca, contexto: contexto ?? null, nota: nota ?? null, data: null, criado_em: t }));
  localStorage.setItem("mock-db", JSON.stringify({ entidades, relacoes, factos, feedback: [], capturas: [] }));
}
