// Fotografa os ecrãs principais da app nova (para comparação antes/depois).
import { arrancar } from "./harness.mjs";
const out = process.argv[2];
const { page, url, fechar } = await arrancar({ larg: 2 });
const foto = async (n, full = false) => { await page.waitForTimeout(400); await page.screenshot({ path: `${out}/${n}.png`, fullPage: full }); };
await foto("01-registar");
await page.fill("textarea", "Conheci o Pedro Matos no evento da AEV, é diretor financeiro da Ferragens Avelar");
await page.click("button:has-text('Analisar')"); await page.waitForSelector(".confirmar");
await foto("02-confirmar"); await foto("02-confirmar-inteiro", true);
await page.click(".linha-item:has-text('evento da AEV')"); await foto("02b-editar-ligacao");
await page.click(".folha-topo .icone");
await page.goto(url + "#procurar"); await foto("03-procurar");
await page.fill("input[type=search]", "Rita"); await foto("03b-procurar-rita");
await page.click(".linha-item:has-text('Rita Gomes')"); await foto("04-ficha"); await foto("04-ficha-inteira", true);
await page.goto(url + "#procurar"); await page.fill("input[type=search]", "quem me apresenta à Tecelvale?"); await page.keyboard.press("Enter");
await foto("05-pesquisa");
await page.fill("input[type=search]", "quem me faz chegar a empresas de calçado?"); await foto("05b-calcado", true);
await fechar();
