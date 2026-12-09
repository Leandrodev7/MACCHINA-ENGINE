"use strict";

const API = "/api";
const LIMITE = 50;

const ROTULOS_REFERENCIA = {
  categorias: "Categorias",
  marcas: "Marcas",
  fabricantes: "Fabricantes",
  fornecedores: "Fornecedores",
};

const SINGULAR_REFERENCIA = {
  categorias: "categoria",
  marcas: "marca",
  fabricantes: "fabricante",
  fornecedores: "fornecedor",
};

const ROTULOS_STATUS = {
  rascunho: "Rascunho",
  enviado: "Enviado",
  aprovado: "Aprovado",
  cancelado: "Cancelado",
};

const estado = {
  token: null,
  usuario: null,
  referencias: {
    categorias: [],
    marcas: [],
    fabricantes: [],
    fornecedores: [],
  },
  referenciasCarregadas: false,
  referenciaEntidade: "categorias",
};

let contadorIds = 0;
let renderizacaoAtual = 0;
let temporizadorMensagem = null;

function novoId(prefixo) {
  contadorIds += 1;
  return `${prefixo}-${contadorIds}`;
}

/* ------------------------------------------------------------------ */
/* DOM                                                                 */
/* ------------------------------------------------------------------ */

function anexarFilhos(elemento, filhos) {
  for (const filho of filhos) {
    if (filho === null || filho === undefined || filho === false) {
      continue;
    }
    if (Array.isArray(filho)) {
      anexarFilhos(elemento, filho);
    } else if (filho instanceof Node) {
      elemento.append(filho);
    } else {
      elemento.append(document.createTextNode(String(filho)));
    }
  }
}

function criar(tag, opcoes = {}, ...filhos) {
  const elemento = document.createElement(tag);

  for (const [chave, valor] of Object.entries(opcoes)) {
    if (valor === null || valor === undefined || valor === false) {
      continue;
    }
    if (chave === "classe") {
      elemento.className = valor;
    } else if (chave === "texto") {
      elemento.textContent = String(valor);
    } else if (chave === "dataset") {
      Object.assign(elemento.dataset, valor);
    } else if (chave === "eventos") {
      for (const [evento, ouvinte] of Object.entries(valor)) {
        elemento.addEventListener(evento, ouvinte);
      }
    } else if (chave === "atributos") {
      for (const [nome, atributo] of Object.entries(valor)) {
        if (atributo !== null && atributo !== undefined && atributo !== false) {
          elemento.setAttribute(nome, String(atributo));
        }
      }
    } else if (chave === "htmlFor") {
      elemento.htmlFor = valor;
    } else if (chave === "html" || chave === "style" || /^on/i.test(chave)) {
      throw new Error("Conteúdo ou handler inline não é permitido.");
    } else if (chave in elemento) {
      elemento[chave] = valor;
    } else {
      elemento.setAttribute(chave, String(valor));
    }
  }

  anexarFilhos(elemento, filhos);
  return elemento;
}

function entrada(opcoes = {}) {
  const { tipo = "text", ...resto } = opcoes;
  return criar("input", { type: tipo, ...resto });
}

function selecao(nome, opcoes, valorAtual, configuracoes = {}) {
  const select = criar("select", { name: nome, ...configuracoes });
  for (const opcao of opcoes) {
    const item = criar("option", {
      value: opcao.valor,
      texto: opcao.rotulo,
    });
    if (String(opcao.valor) === String(valorAtual)) {
      item.selected = true;
    }
    select.append(item);
  }
  return select;
}

function campo(rotulo, controle, ajuda) {
  if (!controle.id) {
    controle.id = novoId("campo");
  }
  return criar(
    "div",
    { classe: "campo" },
    criar("label", { htmlFor: controle.id, texto: rotulo }),
    controle,
    ajuda ? criar("p", { classe: "ajuda", texto: ajuda }) : null
  );
}

function campoCaixa(rotulo, controle) {
  if (!controle.id) {
    controle.id = novoId("caixa");
  }
  return criar(
    "div",
    { classe: "campo campo--caixa" },
    controle,
    criar("label", { htmlFor: controle.id, texto: rotulo })
  );
}

function botao(rotulo, opcoes = {}) {
  const { classeExtra = "", tipo = "button", ...resto } = opcoes;
  return criar("button", {
    type: tipo,
    classe: `botao ${classeExtra}`.trim(),
    texto: rotulo,
    ...resto,
  });
}

function botaoEnviar(rotulo, formulario, classeExtra = "botao--principal") {
  return botao(rotulo, {
    classeExtra,
    eventos: {
      click: () => formulario.requestSubmit(),
    },
  });
}

function etiquetaStatus(status) {
  const classe = `etiqueta etiqueta--${String(status).toLowerCase()}`;
  return criar("span", {
    classe,
    texto: ROTULOS_STATUS[status] || status,
  });
}

function etiquetaAtivo(ativo) {
  return criar("span", {
    classe: `etiqueta etiqueta--${ativo ? "ativo" : "inativo"}`,
    texto: ativo ? "Ativo" : "Inativo",
  });
}

function alerta(texto, tipo = "erro") {
  return criar("div", { classe: `alerta alerta--${tipo}`, texto });
}

function carregandoBloco(texto = "Carregando…") {
  return criar("p", { classe: "carregando", texto });
}

function cabecalhoTela(titulo, descricao, acoes = []) {
  return criar(
    "div",
    { classe: "cabecalho-tela" },
    criar(
      "div",
      {},
      criar("h1", { texto: titulo }),
      descricao ? criar("p", { texto: descricao }) : null
    ),
    acoes.length
      ? criar("div", { classe: "acoes-tabela" }, ...acoes)
      : null
  );
}

function painel(titulo, corpo, acoes = []) {
  return criar(
    "section",
    { classe: "painel" },
    criar(
      "div",
      { classe: "painel__titulo" },
      criar("h2", { texto: titulo }),
      acoes.length
        ? criar("div", { classe: "acoes-tabela" }, ...acoes)
        : null
    ),
    criar("div", { classe: "painel__corpo" }, corpo)
  );
}

function definicoes(pares) {
  const lista = criar("dl", { classe: "lista-definicao" });
  for (const [rotulo, valor] of pares) {
    if (valor === null || valor === undefined) {
      continue;
    }
    lista.append(
      criar("dt", { texto: rotulo }),
      criar("dd", {}, valor instanceof Node ? valor : String(valor))
    );
  }
  return lista;
}

function tabela(colunas, linhas, mensagemVazia = "Nenhum registro encontrado.") {
  const tabelaEl = criar("table", { classe: "tabela" });
  const cabecalho = criar(
    "thead",
    {},
    criar(
      "tr",
      {},
      ...colunas.map((coluna) => criar("th", { scope: "col", texto: coluna }))
    )
  );
  const corpo = criar("tbody");

  if (!linhas.length) {
    corpo.append(
      criar(
        "tr",
        {},
        criar("td", {
          classe: "vazio",
          colSpan: colunas.length,
          texto: mensagemVazia,
        })
      )
    );
  } else {
    for (const celulas of linhas) {
      const linha = criar("tr");
      for (const celula of celulas) {
        if (celula instanceof Node) {
          linha.append(criar("td", {}, celula));
        } else if (celula && typeof celula === "object") {
          const td = criar("td", {
            classe: celula.classe,
            colSpan: celula.colspan,
          });
          anexarFilhos(td, [celula.conteudo]);
          linha.append(td);
        } else {
          linha.append(criar("td", { texto: celula }));
        }
      }
      corpo.append(linha);
    }
  }

  tabelaEl.append(cabecalho, corpo);
  return criar("div", { classe: "tabela-rolagem" }, tabelaEl);
}

function mensagemDeErro(erro) {
  if (erro && erro.mensagem) {
    return erro.mensagem;
  }
  return "Não foi possível concluir a operação.";
}

function avisar(texto, tipo = "ok") {
  const area = document.getElementById("mensagens");
  area.textContent = texto;
  area.dataset.tipo = tipo;
  if (temporizadorMensagem) {
    window.clearTimeout(temporizadorMensagem);
  }
  temporizadorMensagem = window.setTimeout(() => {
    area.textContent = "";
    delete area.dataset.tipo;
  }, 6000);
}

function formatarData(valor) {
  if (!valor) {
    return "—";
  }
  const data = new Date(valor);
  if (Number.isNaN(data.getTime())) {
    return String(valor);
  }
  return data.toLocaleString("pt-BR", {
    dateStyle: "short",
    timeStyle: "short",
  });
}

function formatarValor(valor) {
  const numero = Number(valor);
  if (!Number.isFinite(numero)) {
    return "—";
  }
  return numero.toLocaleString("pt-BR", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function decimalTexto(valor) {
  const numero = Number(valor);
  return Number.isFinite(numero) ? numero.toFixed(2) : "0.00";
}

function numeroOuNulo(valor) {
  const texto = String(valor ?? "").trim();
  return texto ? Number(texto) : null;
}

function consulta(parametros) {
  const busca = new URLSearchParams();
  for (const [chave, valor] of Object.entries(parametros)) {
    if (valor === undefined || valor === null || valor === "") {
      continue;
    }
    busca.set(chave, String(valor));
  }
  const texto = busca.toString();
  return texto ? `?${texto}` : "";
}

function pode(permissao) {
  return Boolean(
    estado.usuario && estado.usuario.permissoes.includes(permissao)
  );
}

/* ------------------------------------------------------------------ */
/* API                                                                 */
/* ------------------------------------------------------------------ */

class ErroApi extends Error {
  constructor(mensagem, status, detalhe) {
    super(mensagem);
    this.mensagem = mensagem;
    this.status = status;
    this.detalhe = detalhe;
  }
}

function descreverErro(corpo, status) {
  if (corpo && Array.isArray(corpo.detail)) {
    const mensagens = corpo.detail
      .map((item) => (item && item.msg ? item.msg : null))
      .filter(Boolean);
    if (mensagens.length) {
      return mensagens.join(" ");
    }
  }
  if (corpo && typeof corpo.detail === "string") {
    return corpo.detail;
  }
  if (status === 403) {
    return "Acesso negado.";
  }
  return `Falha na operação (HTTP ${status}).`;
}

async function api(caminho, opcoes = {}) {
  const cabecalhos = {};
  if (opcoes.corpo !== undefined) {
    cabecalhos["Content-Type"] = "application/json";
  }
  if (estado.token) {
    cabecalhos.Authorization = `Bearer ${estado.token}`;
  }

  let resposta;
  try {
    resposta = await fetch(`${API}${caminho}`, {
      method: opcoes.metodo || "GET",
      headers: cabecalhos,
      body:
        opcoes.corpo === undefined ? undefined : JSON.stringify(opcoes.corpo),
      cache: "no-store",
      credentials: "omit",
    });
  } catch (erro) {
    throw new ErroApi("Falha de comunicação com o servidor.", 0, null);
  }

  if (resposta.status === 401 && estado.token) {
    encerrarSessaoLocal();
    throw new ErroApi("Sessão expirada. Entre novamente.", 401, null);
  }

  if (resposta.status === 204) {
    return null;
  }

  const tipo = resposta.headers.get("content-type") || "";
  let corpo = null;
  if (tipo.includes("application/json")) {
    try {
      corpo = await resposta.json();
    } catch (erro) {
      corpo = null;
    }
  }

  if (!resposta.ok) {
    throw new ErroApi(descreverErro(corpo, resposta.status), resposta.status, corpo);
  }
  return corpo;
}

async function comBotao(botaoEl, tarefa) {
  const rotulo = botaoEl.textContent;
  botaoEl.disabled = true;
  botaoEl.textContent = "Aguarde…";
  try {
    return await tarefa();
  } finally {
    botaoEl.disabled = false;
    botaoEl.textContent = rotulo;
  }
}

/* ------------------------------------------------------------------ */
/* Diálogos                                                            */
/* ------------------------------------------------------------------ */

function abrirDialogo(titulo, corpo, acoes = []) {
  const fechar = () => {
    if (dialogo.open) {
      dialogo.close();
    }
    dialogo.remove();
  };

  const dialogo = criar("dialog", { classe: "dialogo" });
  const cabecalho = criar(
    "div",
    { classe: "dialogo__cabecalho" },
    criar("h2", { texto: titulo }),
    botao("Fechar", {
      classeExtra: "botao--secundario botao--pequeno",
      eventos: { click: fechar },
    })
  );
  const corpoEl = criar("div", { classe: "dialogo__corpo" }, corpo);
  dialogo.append(cabecalho, corpoEl);

  if (acoes.length) {
    dialogo.append(criar("div", { classe: "dialogo__acoes" }, ...acoes));
  }

  dialogo.addEventListener("cancel", (evento) => {
    evento.preventDefault();
    fechar();
  });
  dialogo.addEventListener("close", () => dialogo.remove());

  document.body.append(dialogo);
  dialogo.showModal();
  return { dialogo, corpo: corpoEl, fechar };
}

function abrirMotivo(titulo, explicacao, aoConfirmar) {
  const formulario = criar("form");
  const area = criar("textarea", {
    name: "motivo",
    minLength: 3,
    maxLength: 500,
    required: true,
  });
  formulario.append(
    criar("p", { classe: "ajuda", texto: explicacao }),
    campo("Motivo", area)
  );

  const cancelar = botao("Cancelar", {
    classeExtra: "botao--secundario",
    eventos: { click: () => fechar() },
  });
  const confirmar = botao("Confirmar", { classeExtra: "botao--perigo" });
  confirmar.addEventListener("click", () => formulario.requestSubmit());

  const { fechar } = abrirDialogo(titulo, formulario, [cancelar, confirmar]);

  formulario.addEventListener("submit", async (evento) => {
    evento.preventDefault();
    await comBotao(confirmar, async () => {
      try {
        await aoConfirmar(area.value.trim());
        fechar();
      } catch (erro) {
        avisar(mensagemDeErro(erro), "erro");
      }
    });
  });

  area.focus();
}

async function abrirHistorico(titulo, url, colunas) {
  const alvo = criar("div", {}, carregandoBloco("Carregando histórico…"));
  abrirDialogo(titulo, alvo);
  try {
    const itens = await api(url);
    alvo.replaceChildren(
      tabela(
        colunas.map((coluna) => coluna.rotulo),
        itens.map((item) => colunas.map((coluna) => coluna.valor(item))),
        "Sem eventos registrados."
      )
    );
  } catch (erro) {
    alvo.replaceChildren(alerta(mensagemDeErro(erro)));
  }
}

/* ------------------------------------------------------------------ */
/* Sessão e navegação                                                  */
/* ------------------------------------------------------------------ */

const elLogin = document.getElementById("tela-login");
const elAplicacao = document.getElementById("aplicacao");
const elFormLogin = document.getElementById("form-login");
const elLoginUsuario = document.getElementById("login-usuario");
const elLoginSenha = document.getElementById("login-senha");
const elBotaoLogin = document.getElementById("botao-login");
const elBotaoSair = document.getElementById("botao-sair");
const elSessaoUsuario = document.getElementById("sessao-usuario");
const elNavegacao = document.getElementById("navegacao");
const elConteudo = document.getElementById("conteudo");

const SECOES = [
  { id: "visao", rotulo: "Visão geral", permissao: null, render: renderVisao },
  { id: "produtos", rotulo: "Produtos", permissao: "produto:ler", render: renderProdutos },
  { id: "referencias", rotulo: "Referências", permissao: "referencia:ler", render: renderReferencias },
  { id: "estoque", rotulo: "Estoque", permissao: "estoque:ler", render: renderEstoque },
  { id: "veiculos", rotulo: "Veículos", permissao: "veiculo:ler", render: renderVeiculos },
  { id: "orcamentos", rotulo: "Orçamentos", permissao: "orcamento:ler", render: renderOrcamentos },
  { id: "usuarios", rotulo: "Usuários", permissao: "usuario:gerenciar", render: renderUsuarios },
];

function secoesPermitidas() {
  return SECOES.filter(
    (secao) => !secao.permissao || pode(secao.permissao)
  );
}

function rotaAtual() {
  const bruta = window.location.hash.replace(/^#\/?/, "");
  const permitidas = secoesPermitidas();
  const encontrada = permitidas.find((secao) => secao.id === bruta);
  return encontrada ? encontrada.id : permitidas[0].id;
}

function construirNavegacao() {
  const atual = rotaAtual();
  elNavegacao.replaceChildren(
    ...secoesPermitidas().map((secao) =>
      criar("button", {
        type: "button",
        texto: secao.rotulo,
        atributos: {
          "aria-current": secao.id === atual ? "page" : null,
        },
        eventos: {
          click: () => {
            if (window.location.hash === `#/${secao.id}`) {
              renderizarSecao();
            } else {
              window.location.hash = `#/${secao.id}`;
            }
          },
        },
      })
    )
  );
}

async function renderizarSecao() {
  const numero = ++renderizacaoAtual;
  const secao =
    SECOES.find((item) => item.id === rotaAtual()) || SECOES[0];

  construirNavegacao();
  elConteudo.replaceChildren(carregandoBloco());

  try {
    const resultado = await secao.render();
    if (numero !== renderizacaoAtual) {
      return;
    }
    elConteudo.replaceChildren(resultado);
    elConteudo.focus({ preventScroll: true });
  } catch (erro) {
    if (numero !== renderizacaoAtual) {
      return;
    }
    elConteudo.replaceChildren(alerta(mensagemDeErro(erro)));
  }
}

function mostrarLogin() {
  elAplicacao.hidden = true;
  elLogin.hidden = false;
  elNavegacao.replaceChildren();
  elConteudo.replaceChildren();
  elSessaoUsuario.textContent = "";
  elLoginUsuario.focus();
}

function mostrarTrocaSenha() {
  elLogin.hidden = true;
  elAplicacao.hidden = false;
  elSessaoUsuario.textContent = `${estado.usuario.login} · troca de senha obrigatória`;
  elNavegacao.replaceChildren();
  const atual = entrada({ tipo: "password", name: "senha_atual", autocomplete: "current-password", required: true, maxLength: 128 });
  const nova = entrada({ tipo: "password", name: "senha_nova", autocomplete: "new-password", required: true, minLength: 8, maxLength: 128 });
  const confirmar = entrada({ tipo: "password", name: "confirmar_senha", autocomplete: "new-password", required: true, minLength: 8, maxLength: 128 });
  const formulario = criar("form", { classe: "formulario" });
  formulario.append(
    criar("p", { texto: "Antes de continuar, substitua a senha inicial por uma senha própria." }),
    campo("Senha atual", atual),
    campo("Nova senha", nova),
    campo("Confirmar nova senha", confirmar),
    criar("p", { classe: "ajuda", texto: "Use pelo menos 8 caracteres, com letras, números e caractere especial." }),
    botao("Atualizar senha", { tipo: "submit", classeExtra: "botao--principal" })
  );
  formulario.addEventListener("submit", async (evento) => {
    evento.preventDefault();
    if (nova.value !== confirmar.value) {
      avisar("A confirmação da nova senha não confere.", "erro");
      confirmar.focus();
      return;
    }
    const enviar = formulario.querySelector('button[type="submit"]');
    await comBotao(enviar, async () => {
      try {
        const resultado = await api("/auth/trocar-senha", {
          metodo: "POST",
          corpo: { senha_atual: atual.value, senha_nova: nova.value },
        });
        estado.token = resultado.token;
        estado.usuario = await api("/auth/me");
        mostrarAplicacao();
        avisar("Senha atualizada.", "ok");
      } catch (erro) {
        avisar(mensagemDeErro(erro), "erro");
      }
    });
  });
  elConteudo.replaceChildren(
    painel("Nova senha", formulario)
  );
}

function mostrarAplicacao() {
  if (estado.usuario && estado.usuario.deve_trocar_senha) {
    mostrarTrocaSenha();
    return;
  }
  elLogin.hidden = true;
  elAplicacao.hidden = false;
  elSessaoUsuario.textContent = `${estado.usuario.login} · ${estado.usuario.papel}`;
  construirNavegacao();
  renderizarSecao();
}

function encerrarSessaoLocal() {
  estado.token = null;
  estado.usuario = null;
  estado.referencias = {
    categorias: [],
    marcas: [],
    fabricantes: [],
    fornecedores: [],
  };
  estado.referenciasCarregadas = false;
  mostrarLogin();
}

async function sair() {
  try {
    if (estado.token) {
      await api("/auth/logout", { metodo: "POST" });
    }
  } catch (erro) {
    /* A sessão local é encerrada mesmo se o servidor não responder. */
  }
  encerrarSessaoLocal();
  avisar("Sessão encerrada.", "ok");
}

elFormLogin.addEventListener("submit", async (evento) => {
  evento.preventDefault();
  const login = elLoginUsuario.value.trim();
  const senha = elLoginSenha.value;

  await comBotao(elBotaoLogin, async () => {
    try {
      const dados = await api("/auth/login", {
        metodo: "POST",
        corpo: { login, senha },
      });
      estado.token = dados.token;
      estado.usuario = await api("/auth/me");
      elLoginSenha.value = "";
      mostrarAplicacao();
      if (estado.usuario.deve_trocar_senha) {
        avisar("Antes de continuar, atualize sua senha inicial.", "erro");
      } else {
        avisar(`Bem-vindo, ${estado.usuario.login}.`, "ok");
      }
    } catch (erro) {
      avisar(mensagemDeErro(erro), "erro");
    }
  });
});

elBotaoSair.addEventListener("click", () => {
  sair();
});

window.addEventListener("hashchange", () => {
  if (estado.token && !estado.usuario?.deve_trocar_senha) {
    renderizarSecao();
  }
});

/* ------------------------------------------------------------------ */
/* Referências auxiliares                                              */
/* ------------------------------------------------------------------ */

async function garantirReferencias(forcar = false) {
  if (estado.referenciasCarregadas && !forcar) {
    return;
  }
  const entidades = Object.keys(estado.referencias);
  const respostas = await Promise.all(
    entidades.map((entidade) =>
      api(`/${entidade}${consulta({ limit: 100, incluir_inativos: false })}`)
    )
  );
  entidades.forEach((entidade, indice) => {
    estado.referencias[entidade] = respostas[indice].itens;
  });
  estado.referenciasCarregadas = true;
}

function opcoesReferencia(entidade) {
  return estado.referencias[entidade].map((item) => ({
    valor: item.id,
    rotulo: item.nome,
  }));
}

function mapaReferencia(entidade) {
  const mapa = new Map();
  for (const item of estado.referencias[entidade]) {
    mapa.set(item.id, item.nome);
  }
  return mapa;
}

async function carregarProdutosAtivos(limite = 100) {
  const dados = await api(
    `/produtos/${consulta({ limit: limite, incluir_inativos: false })}`
  );
  return dados.itens;
}

function opcoesProdutos(produtos) {
  return produtos.map((produto) => ({
    valor: produto.id,
    rotulo:
      produto.ativo === false
        ? `${produto.sku} — ${produto.nome} (inativo)`
        : `${produto.sku} — ${produto.nome}`,
  }));
}

/* ------------------------------------------------------------------ */
/* Visão geral                                                         */
/* ------------------------------------------------------------------ */

async function renderVisao() {
  const pedidos = {
    estoque: pode("estoque:ler") ? api("/estoque/resumo") : null,
    produtos: pode("produto:ler")
      ? api(`/produtos/${consulta({ limit: 1 })}`)
      : null,
    orcamentos: pode("orcamento:ler")
      ? api(`/orcamentos/${consulta({ limit: 5 })}`)
      : null,
  };

  const resultados = await Promise.allSettled(
    Object.values(pedidos).map((promessa) => promessa || Promise.resolve(null))
  );
  const chaves = Object.keys(pedidos);
  const dados = {};
  chaves.forEach((chave, indice) => {
    const resultado = resultados[indice];
    dados[chave] = resultado.status === "fulfilled" ? resultado.value : null;
  });

  const resumoEstoque = dados.estoque;
  const resumoProdutos = dados.produtos;
  const resumoOrcamentos = dados.orcamentos;

  const metricas = [
    {
      rotulo: "Produtos ativos",
      valor: resumoProdutos ? resumoProdutos.total : "—",
    },
    {
      rotulo: "Produtos com saldo",
      valor: resumoEstoque ? resumoEstoque.produtos_com_saldo : "—",
    },
    {
      rotulo: "Saldo total",
      valor: resumoEstoque ? resumoEstoque.saldo_total : "—",
    },
    {
      rotulo: "Orçamentos",
      valor: resumoOrcamentos ? resumoOrcamentos.total : "—",
    },
  ];

  const faixa = criar(
    "div",
    { classe: "faixa-metricas" },
    ...metricas.map((metrica) =>
      criar(
        "div",
        { classe: "metrica" },
        criar("span", { classe: "metrica__rotulo", texto: metrica.rotulo }),
        criar("span", { classe: "metrica__valor", texto: metrica.valor })
      )
    )
  );

  const blocos = [cabecalhoTela(
    "Visão geral",
    "Catálogo, estoque, compatibilidade e orçamentos da loja em um único painel."
  ), faixa];

  if (resumoEstoque) {
    const movimentos = resumoEstoque.movimentacoes_recentes || [];
    blocos.push(
      painel(
        "Movimentações recentes",
        tabela(
          ["Data", "Produto", "Tipo", "Qtd.", "Saldo", "Motivo"],
          movimentos.map((movimento) => [
            formatarData(movimento.criado_em),
            String(movimento.produto_id),
            movimento.tipo,
            movimento.quantidade,
            movimento.saldo_posterior,
            movimento.motivo,
          ]),
          "Sem movimentações registradas."
        )
      )
    );
  }

  if (resumoOrcamentos) {
    blocos.push(
      painel(
        "Últimos orçamentos",
        tabela(
          ["Nº", "Cliente", "Status", "Versão", "Total"],
          resumoOrcamentos.itens.map((orcamento) => [
            String(orcamento.id),
            orcamento.cliente_nome,
            etiquetaStatus(orcamento.status),
            String(orcamento.versao),
            formatarValor(orcamento.total),
          ]),
          "Sem orçamentos registrados."
        )
      )
    );
  }

  return criar("div", {}, ...blocos);
}

/* ------------------------------------------------------------------ */
/* Produtos                                                            */
/* ------------------------------------------------------------------ */

function montarTabelaProdutos(dados, recarregar) {
  const mapaCategorias = mapaReferencia("categorias");
  const mapaMarcas = mapaReferencia("marcas");
  const mapaFabricantes = mapaReferencia("fabricantes");

  const linhas = dados.itens.map((produto) => {
    const acoes = [];

    if (pode("produto:atualizar")) {
      acoes.push(
        botao("Editar", {
          classeExtra: "botao--secundario botao--pequeno",
          eventos: {
            click: () => abrirFormularioProduto(produto, recarregar),
          },
        })
      );
    }

    if (pode("produto:excluir") && produto.ativo) {
      acoes.push(
        botao("Desativar", {
          classeExtra: "botao--perigo botao--pequeno",
          eventos: {
            click: () =>
              abrirMotivo(
                "Desativar produto",
                "O produto deixa de aparecer nas listas ativas e nas novas compatibilidades. O histórico é preservado.",
                async (motivo) => {
                  await api(`/produtos/${produto.id}`, {
                    metodo: "DELETE",
                    corpo: { motivo },
                  });
                  avisar("Produto desativado.", "ok");
                  recarregar();
                }
              ),
          },
        })
      );
    }

    if (pode("produto:atualizar") && !produto.ativo) {
      acoes.push(
        botao("Reativar", {
          classeExtra: "botao--secundario botao--pequeno",
          eventos: {
            click: async () => {
              try {
                await api(`/produtos/${produto.id}/reativar`, {
                  metodo: "POST",
                });
                avisar("Produto reativado.", "ok");
                recarregar();
              } catch (erro) {
                avisar(mensagemDeErro(erro), "erro");
              }
            },
          },
        })
      );
    }

    acoes.push(
      botao("Histórico", {
        classeExtra: "botao--secundario botao--pequeno",
        eventos: {
          click: () =>
            abrirHistorico(
              `Histórico do produto ${produto.sku}`,
              `/produtos/${produto.id}/historico`,
              [
                { rotulo: "Data", valor: (item) => formatarData(item.criado_em) },
                { rotulo: "Ação", valor: (item) => item.acao },
                { rotulo: "Usuário", valor: (item) => String(item.usuario_id) },
                {
                  rotulo: "Observação",
                  valor: (item) => item.observacao || "—",
                },
              ]
            ),
        },
      })
    );

    return [
      produto.sku,
      produto.nome,
      mapaCategorias.get(produto.categoria_id) || "—",
      mapaMarcas.get(produto.marca_id) || "—",
      mapaFabricantes.get(produto.fabricante_id) || "—",
      etiquetaAtivo(produto.ativo),
      { conteudo: criar("div", { classe: "acoes-tabela" }, ...acoes) },
    ];
  });

  return tabela(
    ["SKU", "Nome", "Categoria", "Marca", "Fabricante", "Situação", "Ações"],
    linhas,
    "Nenhum produto encontrado."
  );
}

async function renderProdutos() {
  await garantirReferencias();

  const containerTabela = criar("div", {}, carregandoBloco());
  const filtros = { nome: "", sku: "", incluir_inativos: false };

  const campoNome = entrada({ name: "nome", placeholder: "Nome ou parte" });
  const campoSku = entrada({ name: "sku", placeholder: "SKU exato" });
  const caixaInativos = criar("input", {
    type: "checkbox",
    name: "incluir_inativos",
  });

  const formularioFiltro = criar(
    "form",
    { classe: "filtro" },
    campo("Nome", campoNome),
    campo("SKU", campoSku),
    campoCaixa("Incluir inativos", caixaInativos),
    botao("Filtrar", { classeExtra: "botao--secundario", tipo: "submit" })
  );

  const novo = pode("produto:criar")
    ? botao("Novo produto", {
        classeExtra: "botao--principal",
        eventos: {
          click: () => abrirFormularioProduto(null, carregar),
        },
      })
    : null;

  const cabecalho = cabecalhoTela(
    "Produtos",
    "Cadastro de peças com SKU, código de barras e vínculos de catálogo. Desativação preserva histórico.",
    novo ? [novo] : []
  );

  let deslocamento = 0;

  async function carregar() {
    containerTabela.replaceChildren(carregandoBloco());
    try {
      const dados = await api(
        `/produtos/${consulta({
          nome: filtros.nome,
          sku: filtros.sku,
          incluir_inativos: filtros.incluir_inativos ? "true" : "",
          limit: LIMITE,
          offset: deslocamento,
        })}`
      );
      const navegacao = criar(
        "div",
        { classe: "acoes-tabela" },
        criar("span", {
          classe: "ajuda",
          texto: `${dados.total} produto(s) · exibindo ${dados.itens.length}`,
        }),
        deslocamento > 0
          ? botao("Anterior", {
              classeExtra: "botao--secundario botao--pequeno",
              eventos: {
                click: () => {
                  deslocamento = Math.max(0, deslocamento - LIMITE);
                  carregar();
                },
              },
            })
          : null,
        deslocamento + LIMITE < dados.total
          ? botao("Próximos", {
              classeExtra: "botao--secundario botao--pequeno",
              eventos: {
                click: () => {
                  deslocamento += LIMITE;
                  carregar();
                },
              },
            })
          : null
      );
      containerTabela.replaceChildren(
        montarTabelaProdutos(dados, carregar),
        navegacao
      );
    } catch (erro) {
      containerTabela.replaceChildren(alerta(mensagemDeErro(erro)));
    }
  }

  formularioFiltro.addEventListener("submit", (evento) => {
    evento.preventDefault();
    filtros.nome = campoNome.value.trim();
    filtros.sku = campoSku.value.trim();
    filtros.incluir_inativos = caixaInativos.checked;
    deslocamento = 0;
    carregar();
  });

  await carregar();

  return criar(
    "div",
    {},
    cabecalho,
    formularioFiltro,
    containerTabela
  );
}

function abrirFormularioProduto(produto, aoSalvar) {
  const formulario = criar("form");
  const campoNome = entrada({
    name: "nome",
    value: produto ? produto.nome : "",
    minLength: 2,
    maxLength: 150,
    required: true,
  });
  const campoSku = entrada({
    name: "sku",
    value: produto ? produto.sku : "",
    minLength: 3,
    maxLength: 40,
    required: true,
  });
  const campoCodigo = entrada({
    name: "codigo_barras",
    value: produto && produto.codigo_barras ? produto.codigo_barras : "",
    maxLength: 50,
  });
  const campoDescricao = criar("textarea", {
    name: "descricao",
    maxLength: 1000,
    texto: produto && produto.descricao ? produto.descricao : "",
  });
  const selectCategoria = selecao(
    "categoria_id",
    [{ valor: "", rotulo: "—" }, ...opcoesReferencia("categorias")],
    produto ? produto.categoria_id : ""
  );
  const selectMarca = selecao(
    "marca_id",
    [{ valor: "", rotulo: "—" }, ...opcoesReferencia("marcas")],
    produto ? produto.marca_id : ""
  );
  const selectFabricante = selecao(
    "fabricante_id",
    [{ valor: "", rotulo: "—" }, ...opcoesReferencia("fabricantes")],
    produto ? produto.fabricante_id : ""
  );

  formulario.append(
    criar(
      "div",
      { classe: "grade-campos" },
      campo("Nome", campoNome),
      campo("SKU", campoSku),
      campo("Código de barras", campoCodigo)
    ),
    campo("Descrição", campoDescricao),
    criar(
      "div",
      { classe: "grade-campos" },
      campo("Categoria", selectCategoria),
      campo("Marca", selectMarca),
      campo("Fabricante", selectFabricante)
    )
  );

  const cancelar = botao("Cancelar", {
    classeExtra: "botao--secundario",
    eventos: { click: () => fechar() },
  });
  const salvar = botao("Salvar produto", { classeExtra: "botao--principal" });
  salvar.addEventListener("click", () => formulario.requestSubmit());

  const { fechar } = abrirDialogo(
    produto ? `Editar produto ${produto.sku}` : "Novo produto",
    formulario,
    [cancelar, salvar]
  );

  formulario.addEventListener("submit", async (evento) => {
    evento.preventDefault();
    const dados = {
      nome: campoNome.value.trim(),
      sku: campoSku.value.trim(),
      codigo_barras: campoCodigo.value.trim() || null,
      descricao: campoDescricao.value.trim() || null,
      categoria_id: numeroOuNulo(selectCategoria.value),
      marca_id: numeroOuNulo(selectMarca.value),
      fabricante_id: numeroOuNulo(selectFabricante.value),
    };

    await comBotao(salvar, async () => {
      try {
        if (produto) {
          await api(`/produtos/${produto.id}`, {
            metodo: "PUT",
            corpo: dados,
          });
          avisar("Produto atualizado.", "ok");
        } else {
          await api("/produtos/", { metodo: "POST", corpo: dados });
          avisar("Produto cadastrado.", "ok");
        }
        fechar();
        aoSalvar();
      } catch (erro) {
        avisar(mensagemDeErro(erro), "erro");
      }
    });
  });

  campoNome.focus();
}

/* ------------------------------------------------------------------ */
/* Referências                                                         */
/* ------------------------------------------------------------------ */

function abrirFormularioReferencia(entidade, registro, aoSalvar) {
  const formulario = criar("form");
  const campoNome = entrada({
    name: "nome",
    value: registro ? registro.nome : "",
    minLength: 2,
    maxLength: 120,
    required: true,
  });

  formulario.append(campo("Nome", campoNome));

  const cancelar = botao("Cancelar", {
    classeExtra: "botao--secundario",
    eventos: { click: () => fechar() },
  });
  const salvar = botao("Salvar", { classeExtra: "botao--principal" });
  salvar.addEventListener("click", () => formulario.requestSubmit());

  const { fechar } = abrirDialogo(
    `${registro ? "Editar" : "Novo"} registro de ${SINGULAR_REFERENCIA[entidade]}`,
    formulario,
    [cancelar, salvar]
  );

  formulario.addEventListener("submit", async (evento) => {
    evento.preventDefault();
    await comBotao(salvar, async () => {
      try {
        if (registro) {
          await api(`/${entidade}/${registro.id}`, {
            metodo: "PUT",
            corpo: { nome: campoNome.value.trim() },
          });
          avisar("Registro atualizado.", "ok");
        } else {
          await api(`/${entidade}`, {
            metodo: "POST",
            corpo: { nome: campoNome.value.trim() },
          });
          avisar("Registro cadastrado.", "ok");
        }
        estado.referenciasCarregadas = false;
        fechar();
        aoSalvar();
      } catch (erro) {
        avisar(mensagemDeErro(erro), "erro");
      }
    });
  });

  campoNome.focus();
}

async function renderReferencias() {
  const entidade = estado.referenciaEntidade;
  const podeGerenciar = pode("referencia:gerenciar");
  const containerTabela = criar("div", {}, carregandoBloco());
  const filtros = { nome: "", incluir_inativos: false };

  const abas = criar(
    "div",
    { classe: "filtro" },
    ...Object.keys(ROTULOS_REFERENCIA).map((chave) =>
      botao(ROTULOS_REFERENCIA[chave], {
        classeExtra:
          chave === entidade ? "botao--principal" : "botao--secundario",
        eventos: {
          click: () => {
            estado.referenciaEntidade = chave;
            renderizarSecao();
          },
        },
      })
    )
  );

  const campoNome = entrada({ name: "nome", placeholder: "Nome ou parte" });
  const caixaInativos = criar("input", {
    type: "checkbox",
    name: "incluir_inativos",
  });
  const formularioFiltro = criar(
    "form",
    { classe: "filtro" },
    campo("Nome", campoNome),
    campoCaixa("Incluir inativos", caixaInativos),
    botao("Filtrar", { classeExtra: "botao--secundario", tipo: "submit" })
  );

  async function carregar() {
    containerTabela.replaceChildren(carregandoBloco());
    try {
      const dados = await api(
        `/${entidade}${consulta({
          nome: filtros.nome,
          incluir_inativos: filtros.incluir_inativos ? "true" : "",
          limit: LIMITE,
        })}`
      );

      const linhas = dados.itens.map((registro) => {
        const acoes = [];
        if (podeGerenciar) {
          acoes.push(
            botao("Editar", {
              classeExtra: "botao--secundario botao--pequeno",
              eventos: {
                click: () =>
                  abrirFormularioReferencia(entidade, registro, carregar),
              },
            })
          );

          if (registro.ativo) {
            acoes.push(
              botao("Desativar", {
                classeExtra: "botao--perigo botao--pequeno",
                eventos: {
                  click: () =>
                    abrirMotivo(
                      "Desativar registro",
                      entidade === "fornecedores"
                        ? "Fornecedores podem ser desativados mesmo com produtos vinculados. O histórico é preservado."
                        : "A desativação é bloqueada se existirem produtos ativos vinculados. O histórico é preservado.",
                      async (motivo) => {
                        await api(`/${entidade}/${registro.id}`, {
                          metodo: "DELETE",
                          corpo: { motivo },
                        });
                        avisar("Registro desativado.", "ok");
                        carregar();
                      }
                    ),
                },
              })
            );
          } else {
            acoes.push(
              botao("Reativar", {
                classeExtra: "botao--secundario botao--pequeno",
                eventos: {
                  click: async () => {
                    try {
                      await api(`/${entidade}/${registro.id}/reativar`, {
                        metodo: "POST",
                      });
                      avisar("Registro reativado.", "ok");
                      carregar();
                    } catch (erro) {
                      avisar(mensagemDeErro(erro), "erro");
                    }
                  },
                },
              })
            );
          }
        }

        acoes.push(
          botao("Histórico", {
            classeExtra: "botao--secundario botao--pequeno",
            eventos: {
              click: () =>
                abrirHistorico(
                  `Histórico de ${SINGULAR_REFERENCIA[entidade]} ${registro.nome}`,
                  `/${entidade}/${registro.id}/historico`,
                  [
                    {
                      rotulo: "Data",
                      valor: (item) => formatarData(item.criado_em),
                    },
                    { rotulo: "Ação", valor: (item) => item.acao },
                    {
                      rotulo: "Usuário",
                      valor: (item) => String(item.usuario_id),
                    },
                    {
                      rotulo: "Observação",
                      valor: (item) => item.observacao || "—",
                    },
                  ]
                ),
            },
          })
        );

        return [
          String(registro.id),
          registro.nome,
          etiquetaAtivo(registro.ativo),
          { conteudo: criar("div", { classe: "acoes-tabela" }, ...acoes) },
        ];
      });

      containerTabela.replaceChildren(
        tabela(
          ["ID", "Nome", "Situação", "Ações"],
          linhas,
          "Nenhum registro encontrado."
        )
      );
    } catch (erro) {
      containerTabela.replaceChildren(alerta(mensagemDeErro(erro)));
    }
  }

  formularioFiltro.addEventListener("submit", (evento) => {
    evento.preventDefault();
    filtros.nome = campoNome.value.trim();
    filtros.incluir_inativos = caixaInativos.checked;
    carregar();
  });

  const novo = podeGerenciar
    ? botao("Novo registro", {
        classeExtra: "botao--principal",
        eventos: {
          click: () => abrirFormularioReferencia(entidade, null, carregar),
        },
      })
    : null;

  await carregar();

  return criar(
    "div",
    {},
    cabecalhoTela(
      "Referências",
      "Categorias, marcas, fabricantes e fornecedores usados no catálogo.",
      novo ? [novo] : []
    ),
    abas,
    formularioFiltro,
    containerTabela
  );
}

/* ------------------------------------------------------------------ */
/* Estoque                                                             */
/* ------------------------------------------------------------------ */

function gerarChaveOperacao() {
  if (window.crypto && typeof window.crypto.randomUUID === "function") {
    return window.crypto.randomUUID();
  }
  return `op-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
}

function opcoesTipoMovimentacao() {
  return [
    { valor: "entrada", rotulo: "Entrada" },
    { valor: "saida", rotulo: "Saída" },
    { valor: "ajuste", rotulo: "Ajuste" },
    { valor: "inventario", rotulo: "Inventário inicial" },
  ];
}

async function renderEstoque() {
  let resumo = null;
  let produtos = [];
  const avisos = [];

  try {
    resumo = await api("/estoque/resumo");
  } catch (erro) {
    avisos.push(alerta(mensagemDeErro(erro)));
  }

  try {
    produtos = await carregarProdutosAtivos();
  } catch (erro) {
    avisos.push(
      alerta("Não foi possível carregar os produtos para os formulários.")
    );
  }

  const mapaProdutos = new Map(produtos.map((produto) => [produto.id, produto]));
  const nomeProduto = (id) => {
    const produto = mapaProdutos.get(id);
    return produto ? `${produto.sku} — ${produto.nome}` : `Produto ${id}`;
  };

  const faixa = resumo
    ? criar(
        "div",
        { classe: "faixa-metricas" },
        ...[
          ["Produtos ativos", resumo.produtos_ativos],
          ["Com saldo", resumo.produtos_com_saldo],
          ["Saldo total", resumo.saldo_total],
          ["Movimentações recentes", (resumo.movimentacoes_recentes || []).length],
        ].map(([rotulo, valor]) =>
          criar(
            "div",
            { classe: "metrica" },
            criar("span", { classe: "metrica__rotulo", texto: rotulo }),
            criar("span", { classe: "metrica__valor", texto: valor })
          )
        )
      )
    : null;

  const selectProdutoMov = selecao(
    "produto_id",
    [{ valor: "", rotulo: "Selecione o produto" }, ...opcoesProdutos(produtos)],
    ""
  );
  const selectTipo = selecao(
    "tipo",
    opcoesTipoMovimentacao(),
    "entrada"
  );
  const campoQuantidade = entrada({
    name: "quantidade",
    tipo: "number",
    min: 0,
    step: 1,
    required: true,
  });
  const campoMotivo = entrada({
    name: "motivo",
    minLength: 3,
    maxLength: 500,
    required: true,
  });
  const campoChave = entrada({
    name: "chave_operacao",
    minLength: 8,
    maxLength: 80,
    required: true,
    value: gerarChaveOperacao(),
  });
  const campoOrigem = entrada({
    name: "movimentacao_origem_id",
    tipo: "number",
    min: 1,
    step: 1,
  });

  const formularioMovimento = criar(
    "form",
    {},
    criar(
      "div",
      { classe: "grade-campos" },
      campo("Produto", selectProdutoMov),
      campo("Tipo", selectTipo),
      campo("Quantidade", campoQuantidade),
      campo("Motivo", campoMotivo)
    ),
    criar(
      "div",
      { classe: "grade-campos" },
      campo(
        "Chave de operação",
        campoChave,
        "Chave idempotente; repita a mesma chave apenas para repetir a operação."
      ),
      campo(
        "Movimentação de origem",
        campoOrigem,
        "Opcional; usada para vincular estornos."
      )
    ),
    criar(
      "div",
      { classe: "acoes-formulario" },
      botao("Gerar nova chave", {
        classeExtra: "botao--secundario",
        eventos: { click: () => (campoChave.value = gerarChaveOperacao()) },
      }),
      botao("Registrar movimentação", {
        classeExtra: "botao--principal",
        tipo: "submit",
      })
    )
  );

  formularioMovimento.addEventListener("submit", async (evento) => {
    evento.preventDefault();
    const botaoEnvio = formularioMovimento.querySelector(
      'button[type="submit"]'
    );
    await comBotao(botaoEnvio, async () => {
      try {
        const movimentacao = await api("/estoque/movimentacoes", {
          metodo: "POST",
          corpo: {
            produto_id: Number(selectProdutoMov.value),
            tipo: selectTipo.value,
            quantidade: Number(campoQuantidade.value),
            motivo: campoMotivo.value.trim(),
            chave_operacao: campoChave.value.trim(),
            movimentacao_origem_id: numeroOuNulo(campoOrigem.value),
          },
        });
        avisar(
          `Movimentação registrada. Saldo posterior: ${movimentacao.saldo_posterior}.`,
          "ok"
        );
        renderizarSecao();
      } catch (erro) {
        avisar(mensagemDeErro(erro), "erro");
      }
    });
  });

  const selectProdutoConsulta = selecao(
    "produto_consulta",
    [{ valor: "", rotulo: "Selecione o produto" }, ...opcoesProdutos(produtos)],
    ""
  );
  const resultadoConsulta = criar("div", { classe: "resultado-consulta" });

  async function consultarSaldo() {
    const produtoId = selectProdutoConsulta.value;
    if (!produtoId) {
      avisar("Selecione um produto.", "erro");
      return;
    }
    resultadoConsulta.replaceChildren(carregandoBloco());
    try {
      const saldo = await api(`/estoque/produto/${produtoId}`);
      resultadoConsulta.replaceChildren(
        definicoes([
          ["Produto", nomeProduto(Number(produtoId))],
          ["Saldo", String(saldo.saldo)],
          ["Atualizado em", formatarData(saldo.atualizado_em)],
        ])
      );
    } catch (erro) {
      resultadoConsulta.replaceChildren(alerta(mensagemDeErro(erro)));
    }
  }

  async function conferirEstoque() {
    const produtoId = selectProdutoConsulta.value;
    if (!produtoId) {
      avisar("Selecione um produto.", "erro");
      return;
    }
    resultadoConsulta.replaceChildren(carregandoBloco());
    try {
      const conferencia = await api(
        `/estoque/produto/${produtoId}/conferencia`
      );
      resultadoConsulta.replaceChildren(
        definicoes([
          ["Produto", nomeProduto(Number(produtoId))],
          ["Saldo atual", String(conferencia.saldo_atual)],
          ["Saldo reconstruído", String(conferencia.saldo_reconstruido)],
          ["Consistente", conferencia.consistente ? "Sim" : "Não"],
          ["Movimentações", String(conferencia.total_movimentacoes)],
          [
            "Divergências",
            conferencia.divergencias.length
              ? conferencia.divergencias.join("; ")
              : "Nenhuma",
          ],
        ])
      );
    } catch (erro) {
      resultadoConsulta.replaceChildren(alerta(mensagemDeErro(erro)));
    }
  }

  const acoesConsulta = [
    botao("Consultar saldo", {
      classeExtra: "botao--secundario",
      eventos: { click: consultarSaldo },
    }),
  ];
  if (pode("estoque:conferir")) {
    acoesConsulta.push(
      botao("Conferir", {
        classeExtra: "botao--secundario",
        eventos: { click: conferirEstoque },
      })
    );
  }

  const painelConsulta = painel(
    "Saldo e conferência",
    criar(
      "div",
      {},
      criar(
        "div",
        { classe: "grade-campos" },
        campo("Produto", selectProdutoConsulta)
      ),
      criar("div", { classe: "acoes-formulario" }, ...acoesConsulta),
      resultadoConsulta
    )
  );

  const containerMovimentos = criar("div", {}, carregandoBloco());
  const filtroProduto = selecao(
    "produto_filtro",
    [{ valor: "", rotulo: "Todos os produtos" }, ...opcoesProdutos(produtos)],
    ""
  );
  const filtroTipo = selecao(
    "tipo_filtro",
    [{ valor: "", rotulo: "Todos os tipos" }, ...opcoesTipoMovimentacao()],
    ""
  );
  const formularioFiltro = criar(
    "form",
    { classe: "filtro" },
    campo("Produto", filtroProduto),
    campo("Tipo", filtroTipo),
    botao("Filtrar", { classeExtra: "botao--secundario", tipo: "submit" })
  );

  async function carregarMovimentos() {
    containerMovimentos.replaceChildren(carregandoBloco());
    try {
      const dados = await api(
        `/estoque/movimentacoes${consulta({
          produto_id: filtroProduto.value,
          tipo: filtroTipo.value,
          limit: LIMITE,
        })}`
      );
      containerMovimentos.replaceChildren(
        tabela(
          ["Data", "Produto", "Tipo", "Qtd.", "Saldo", "Motivo", "Chave"],
          dados.itens.map((movimento) => [
            formatarData(movimento.criado_em),
            nomeProduto(movimento.produto_id),
            movimento.tipo,
            movimento.quantidade,
            `${movimento.saldo_anterior} → ${movimento.saldo_posterior}`,
            movimento.motivo,
            movimento.chave_operacao,
          ]),
          "Sem movimentações para o filtro."
        )
      );
    } catch (erro) {
      containerMovimentos.replaceChildren(alerta(mensagemDeErro(erro)));
    }
  }

  formularioFiltro.addEventListener("submit", (evento) => {
    evento.preventDefault();
    carregarMovimentos();
  });

  await carregarMovimentos();

  return criar(
    "div",
    {},
    cabecalhoTela(
      "Estoque",
      "Movimentações auditáveis com chave idempotente. Nenhuma operação altera saldo sem registro."
    ),
    ...avisos,
    faixa,
    painel("Registrar movimentação", formularioMovimento),
    painelConsulta,
    painel("Movimentações", criar("div", {}, formularioFiltro, containerMovimentos))
  );
}

/* ------------------------------------------------------------------ */
/* Veículos e compatibilidade                                          */
/* ------------------------------------------------------------------ */

function descricaoVeiculo(veiculo) {
  const versao = veiculo.versao ? ` ${veiculo.versao}` : "";
  return `${veiculo.marca} ${veiculo.modelo}${versao} (${veiculo.ano_inicio}–${veiculo.ano_fim})`;
}

function abrirFormularioVeiculo(veiculo, aoSalvar) {
  const formulario = criar("form");
  const campoMarca = entrada({
    name: "marca",
    value: veiculo ? veiculo.marca : "",
    minLength: 2,
    maxLength: 120,
    required: true,
  });
  const campoModelo = entrada({
    name: "modelo",
    value: veiculo ? veiculo.modelo : "",
    minLength: 1,
    maxLength: 120,
    required: true,
  });
  const campoVersao = entrada({
    name: "versao",
    value: veiculo && veiculo.versao ? veiculo.versao : "",
    maxLength: 120,
  });
  const campoAnoInicio = entrada({
    name: "ano_inicio",
    tipo: "number",
    min: 1900,
    max: 2100,
    value: veiculo ? veiculo.ano_inicio : "",
    required: true,
  });
  const campoAnoFim = entrada({
    name: "ano_fim",
    tipo: "number",
    min: 1900,
    max: 2100,
    value: veiculo ? veiculo.ano_fim : "",
    required: true,
  });

  formulario.append(
    criar(
      "div",
      { classe: "grade-campos" },
      campo("Marca", campoMarca),
      campo("Modelo", campoModelo),
      campo("Versão", campoVersao)
    ),
    criar(
      "div",
      { classe: "grade-campos" },
      campo("Ano inicial", campoAnoInicio),
      campo("Ano final", campoAnoFim)
    )
  );

  const cancelar = botao("Cancelar", {
    classeExtra: "botao--secundario",
    eventos: { click: () => fechar() },
  });
  const salvar = botao("Salvar", { classeExtra: "botao--principal" });
  salvar.addEventListener("click", () => formulario.requestSubmit());

  const { fechar } = abrirDialogo(
    veiculo ? "Editar veículo" : "Novo veículo",
    formulario,
    [cancelar, salvar]
  );

  formulario.addEventListener("submit", async (evento) => {
    evento.preventDefault();
    const dados = {
      marca: campoMarca.value.trim(),
      modelo: campoModelo.value.trim(),
      versao: campoVersao.value.trim() || null,
      ano_inicio: Number(campoAnoInicio.value),
      ano_fim: Number(campoAnoFim.value),
    };

    await comBotao(salvar, async () => {
      try {
        if (veiculo) {
          await api(`/veiculos/${veiculo.id}`, {
            metodo: "PUT",
            corpo: dados,
          });
          avisar("Veículo atualizado.", "ok");
        } else {
          await api("/veiculos/", { metodo: "POST", corpo: dados });
          avisar("Veículo cadastrado.", "ok");
        }
        fechar();
        aoSalvar();
      } catch (erro) {
        avisar(mensagemDeErro(erro), "erro");
      }
    });
  });

  campoMarca.focus();
}

async function renderVeiculos() {
  let veiculos = [];
  let produtos = [];
  const avisos = [];

  try {
    const dados = await api(
      `/veiculos/${consulta({ limit: 100, incluir_inativos: true })}`
    );
    veiculos = dados.itens;
  } catch (erro) {
    avisos.push(alerta(mensagemDeErro(erro)));
  }

  try {
    produtos = await carregarProdutosAtivos();
  } catch (erro) {
    avisos.push(alerta("Não foi possível carregar os produtos ativos."));
  }

  const mapaVeiculos = new Map(veiculos.map((item) => [item.id, item]));
  const veiculosAtivos = veiculos.filter((item) => item.ativo);

  const containerTabela = criar("div", {}, carregandoBloco());
  const filtros = { marca: "", modelo: "", incluir_inativos: false };
  const campoMarca = entrada({ name: "marca", placeholder: "Marca" });
  const campoModelo = entrada({ name: "modelo", placeholder: "Modelo" });
  const caixaInativos = criar("input", {
    type: "checkbox",
    name: "incluir_inativos",
  });

  const formularioFiltro = criar(
    "form",
    { classe: "filtro" },
    campo("Marca", campoMarca),
    campo("Modelo", campoModelo),
    campoCaixa("Incluir inativos", caixaInativos),
    botao("Filtrar", { classeExtra: "botao--secundario", tipo: "submit" })
  );

  async function carregarVeiculos() {
    containerTabela.replaceChildren(carregandoBloco());
    try {
      const dados = await api(
        `/veiculos/${consulta({
          marca: filtros.marca,
          modelo: filtros.modelo,
          incluir_inativos: filtros.incluir_inativos ? "true" : "",
          limit: LIMITE,
        })}`
      );

      const linhas = dados.itens.map((veiculo) => {
        const acoes = [];
        if (pode("veiculo:gerenciar")) {
          acoes.push(
            botao("Editar", {
              classeExtra: "botao--secundario botao--pequeno",
              eventos: {
                click: () => abrirFormularioVeiculo(veiculo, recarregarTudo),
              },
            })
          );

          if (veiculo.ativo) {
            acoes.push(
              botao("Desativar", {
                classeExtra: "botao--perigo botao--pequeno",
                eventos: {
                  click: () =>
                    abrirMotivo(
                      "Desativar veículo",
                      "O veículo deixa de aceitar novos vínculos de compatibilidade. O histórico é preservado.",
                      async (motivo) => {
                        await api(`/veiculos/${veiculo.id}`, {
                          metodo: "DELETE",
                          corpo: { motivo },
                        });
                        avisar("Veículo desativado.", "ok");
                        recarregarTudo();
                      }
                    ),
                },
              })
            );
          } else {
            acoes.push(
              botao("Reativar", {
                classeExtra: "botao--secundario botao--pequeno",
                eventos: {
                  click: async () => {
                    try {
                      await api(`/veiculos/${veiculo.id}/reativar`, {
                        metodo: "POST",
                      });
                      avisar("Veículo reativado.", "ok");
                      recarregarTudo();
                    } catch (erro) {
                      avisar(mensagemDeErro(erro), "erro");
                    }
                  },
                },
              })
            );
          }
        }

        acoes.push(
          botao("Histórico", {
            classeExtra: "botao--secundario botao--pequeno",
            eventos: {
              click: () =>
                abrirHistorico(
                  `Histórico do veículo ${veiculo.modelo}`,
                  `/veiculos/${veiculo.id}/historico`,
                  [
                    {
                      rotulo: "Data",
                      valor: (item) => formatarData(item.criado_em),
                    },
                    { rotulo: "Ação", valor: (item) => item.acao },
                    {
                      rotulo: "Usuário",
                      valor: (item) => String(item.usuario_id),
                    },
                    {
                      rotulo: "Observação",
                      valor: (item) => item.observacao || "—",
                    },
                  ]
                ),
            },
          })
        );

        return [
          descricaoVeiculo(veiculo),
          etiquetaAtivo(veiculo.ativo),
          { conteudo: criar("div", { classe: "acoes-tabela" }, ...acoes) },
        ];
      });

      containerTabela.replaceChildren(
        tabela(
          ["Veículo", "Situação", "Ações"],
          linhas,
          "Nenhum veículo encontrado."
        )
      );
    } catch (erro) {
      containerTabela.replaceChildren(alerta(mensagemDeErro(erro)));
    }
  }

  formularioFiltro.addEventListener("submit", (evento) => {
    evento.preventDefault();
    filtros.marca = campoMarca.value.trim();
    filtros.modelo = campoModelo.value.trim();
    filtros.incluir_inativos = caixaInativos.checked;
    carregarVeiculos();
  });

  const novoVeiculo = pode("veiculo:gerenciar")
    ? botao("Novo veículo", {
        classeExtra: "botao--principal",
        eventos: { click: () => abrirFormularioVeiculo(null, recarregarTudo) },
      })
    : null;

  const selectProdutoCompat = selecao(
    "produto_compat",
    [{ valor: "", rotulo: "Selecione o produto" }, ...opcoesProdutos(produtos)],
    ""
  );
  const containerCompat = criar("div", {}, carregandoBloco());

  async function carregarCompatibilidades() {
    const produtoId = selectProdutoCompat.value;
    if (!produtoId) {
      containerCompat.replaceChildren(
        criar("p", {
          classe: "ajuda",
          texto: "Selecione um produto para consultar os veículos compatíveis.",
        })
      );
      return;
    }
    containerCompat.replaceChildren(carregandoBloco());
    try {
      const dados = await api(`/compatibilidade/produtos/${produtoId}`);
      const linhas = dados.itens.map((registro) => {
        const veiculo = mapaVeiculos.get(registro.veiculo_id);
        const acoes = [];
        if (pode("compatibilidade:revogar") && registro.ativo) {
          acoes.push(
            botao("Revogar", {
              classeExtra: "botao--perigo botao--pequeno",
              eventos: {
                click: () =>
                  abrirMotivo(
                    "Revogar compatibilidade",
                    "O vínculo deixa de ser considerado válido. O histórico é preservado.",
                    async (motivo) => {
                      await api(`/compatibilidade/${registro.id}/desativar`, {
                        metodo: "POST",
                        corpo: { motivo },
                      });
                      avisar("Compatibilidade revogada.", "ok");
                      carregarCompatibilidades();
                    }
                  ),
              },
            })
          );
        }
        acoes.push(
          botao("Histórico", {
            classeExtra: "botao--secundario botao--pequeno",
            eventos: {
              click: () =>
                abrirHistorico(
                  "Histórico de compatibilidade",
                  `/compatibilidade/${registro.id}/historico`,
                  [
                    {
                      rotulo: "Data",
                      valor: (item) => formatarData(item.criado_em),
                    },
                    { rotulo: "Ação", valor: (item) => item.acao },
                    {
                      rotulo: "Usuário",
                      valor: (item) => String(item.usuario_id),
                    },
                    {
                      rotulo: "Observação",
                      valor: (item) => item.observacao || "—",
                    },
                  ]
                ),
            },
          })
        );
        return [
          veiculo ? descricaoVeiculo(veiculo) : `Veículo ${registro.veiculo_id}`,
          registro.fonte,
          formatarData(registro.confirmado_em),
          etiquetaAtivo(registro.ativo),
          { conteudo: criar("div", { classe: "acoes-tabela" }, ...acoes) },
        ];
      });

      containerCompat.replaceChildren(
        tabela(
          ["Veículo", "Fonte", "Confirmado em", "Situação", "Ações"],
          linhas,
          "Nenhuma compatibilidade confirmada para este produto."
        )
      );
    } catch (erro) {
      containerCompat.replaceChildren(alerta(mensagemDeErro(erro)));
    }
  }

  selectProdutoCompat.addEventListener("change", carregarCompatibilidades);

  const selectProdutoConfirmar = selecao(
    "produto",
    [{ valor: "", rotulo: "Selecione o produto" }, ...opcoesProdutos(produtos)],
    ""
  );
  const selectVeiculoConfirmar = selecao(
    "veiculo",
    [
      { valor: "", rotulo: "Selecione o veículo" },
      ...veiculosAtivos.map((veiculo) => ({
        valor: veiculo.id,
        rotulo: descricaoVeiculo(veiculo),
      })),
    ],
    ""
  );
  const campoFonte = entrada({
    name: "fonte",
    minLength: 3,
    maxLength: 500,
    required: true,
    placeholder: "Catálogo do fabricante, documento fornecido pelo operador…",
  });
  const campoObservacao = criar("textarea", {
    name: "observacao",
    maxLength: 2000,
  });

  const formularioCompat = criar(
    "form",
    {},
    criar(
      "div",
      { classe: "grade-campos" },
      campo("Produto", selectProdutoConfirmar),
      campo("Veículo", selectVeiculoConfirmar)
    ),
    campo(
      "Fonte da confirmação",
      campoFonte,
      "Nenhum vínculo é inferido automaticamente."
    ),
    campo("Observação", campoObservacao),
    criar(
      "div",
      { classe: "acoes-formulario" },
      botao("Confirmar compatibilidade", {
        classeExtra: "botao--principal",
        tipo: "submit",
      })
    )
  );

  formularioCompat.addEventListener("submit", async (evento) => {
    evento.preventDefault();
    const botaoEnvio = formularioCompat.querySelector(
      'button[type="submit"]'
    );
    if (!selectProdutoConfirmar.value || !selectVeiculoConfirmar.value) {
      avisar("Selecione o produto e o veículo.", "erro");
      return;
    }
    await comBotao(botaoEnvio, async () => {
      try {
        await api(
          `/compatibilidade/produtos/${selectProdutoConfirmar.value}/veiculos/${selectVeiculoConfirmar.value}`,
          {
            metodo: "POST",
            corpo: {
              confirmado: true,
              fonte: campoFonte.value.trim(),
              observacao: campoObservacao.value.trim() || null,
            },
          }
        );
        avisar("Compatibilidade confirmada.", "ok");
        campoFonte.value = "";
        campoObservacao.value = "";
        selectProdutoCompat.value = selectProdutoConfirmar.value;
        carregarCompatibilidades();
      } catch (erro) {
        avisar(mensagemDeErro(erro), "erro");
      }
    });
  });

  function recarregarTudo() {
    renderizarSecao();
  }

  await carregarVeiculos();

  return criar(
    "div",
    {},
    cabecalhoTela(
      "Veículos e compatibilidade",
      "Cadastro manual de veículos e confirmação explícita de compatibilidade com fonte registrada.",
      novoVeiculo ? [novoVeiculo] : []
    ),
    ...avisos,
    painel(
      "Veículos cadastrados",
      criar("div", {}, formularioFiltro, containerTabela)
    ),
    painel(
      "Compatibilidades por produto",
      criar(
        "div",
        {},
        criar(
          "div",
          { classe: "grade-campos" },
          campo("Produto", selectProdutoCompat)
        ),
        containerCompat
      )
    ),
    pode("compatibilidade:confirmar")
      ? painel("Confirmar nova compatibilidade", formularioCompat)
      : null
  );
}

/* ------------------------------------------------------------------ */
/* Orçamentos                                                          */
/* ------------------------------------------------------------------ */

function adicionarLinhaItem(container, produtos, item = {}) {
  const selectProduto = selecao(
    "produto_id",
    [{ valor: "", rotulo: "Selecione o produto" }, ...opcoesProdutos(produtos)],
    item.produto_id ?? ""
  );
  const campoQuantidade = entrada({
    name: "quantidade",
    tipo: "number",
    min: 1,
    max: 1000000,
    step: 1,
    value: item.quantidade ?? 1,
    required: true,
  });
  const campoPreco = entrada({
    name: "preco_unitario",
    tipo: "number",
    min: 0,
    max: 9999999.99,
    step: "0.01",
    value:
      item.preco_unitario !== undefined
        ? decimalTexto(item.preco_unitario)
        : "",
    required: true,
  });
  const campoDescricao = entrada({
    name: "descricao",
    maxLength: 2000,
    value: item.descricao ?? "",
    placeholder: "Opcional; herda a descrição do produto",
  });

  const linha = criar("div", { classe: "linha-item" });
  const remover = botao("Remover", {
    classeExtra: "botao--secundario botao--pequeno",
    eventos: {
      click: () => {
        linha.remove();
        container.dispatchEvent(new Event("input"));
      },
    },
  });

  linha.append(
    campo("Produto", selectProduto),
    campo("Qtd.", campoQuantidade),
    campo("Preço unitário", campoPreco),
    campo("Descrição", campoDescricao),
    remover
  );
  container.append(linha);
  return linha;
}

function abrirFormularioOrcamento(orcamento, produtos, aoSalvar) {
  const formulario = criar("form");
  const campoCliente = entrada({
    name: "cliente_nome",
    value: orcamento ? orcamento.cliente_nome : "",
    minLength: 2,
    maxLength: 150,
    required: true,
  });
  const campoObservacoes = criar("textarea", {
    name: "observacoes",
    maxLength: 2000,
    texto: orcamento && orcamento.observacoes ? orcamento.observacoes : "",
  });
  const campoMotivo = entrada({
    name: "motivo_revisao",
    minLength: 3,
    maxLength: 500,
    value: "",
  });

  const containerItens = criar("div", { classe: "itens-orcamento" });
  const totalEl = criar("p", { classe: "total-orcamento" });

  function atualizarTotal() {
    let total = 0;
    for (const linha of containerItens.querySelectorAll(".linha-item")) {
      const quantidade = Number(
        linha.querySelector('[name="quantidade"]').value || 0
      );
      const preco = Number(
        linha.querySelector('[name="preco_unitario"]').value || 0
      );
      if (Number.isFinite(quantidade) && Number.isFinite(preco)) {
        total += quantidade * preco;
      }
    }
    totalEl.textContent = `Prévia do total: ${formatarValor(total)}`;
  }

  containerItens.addEventListener("input", atualizarTotal);

  const adicionar = botao("Adicionar item", {
    classeExtra: "botao--secundario",
    eventos: {
      click: () => {
        if (containerItens.querySelectorAll(".linha-item").length >= 200) {
          avisar("O orçamento aceita no máximo 200 itens.", "erro");
          return;
        }
        adicionarLinhaItem(containerItens, produtos);
        atualizarTotal();
      },
    },
  });

  formulario.append(
    criar(
      "div",
      { classe: "grade-campos" },
      campo("Cliente", campoCliente)
    ),
    campo("Observações", campoObservacoes),
    orcamento && orcamento.status === "enviado"
      ? campo(
          "Motivo da revisão",
          campoMotivo,
          "Obrigatório para editar um orçamento já enviado; gera uma nova versão."
        )
      : null,
    criar(
      "div",
      { classe: "painel__titulo" },
      criar("h3", { texto: "Itens" }),
      adicionar
    ),
    containerItens,
    totalEl,
    criar("p", {
      classe: "ajuda",
      texto: "Valores sem símbolo monetário: moeda e precisão permanecem pendentes de decisão.",
    })
  );

  if (orcamento && orcamento.itens.length) {
    for (const item of orcamento.itens) {
      const produtosDaLinha = produtos.slice();
      if (!produtosDaLinha.some((produto) => produto.id === item.produto_id)) {
        produtosDaLinha.push({
          id: item.produto_id,
          nome: item.produto_nome,
          sku: item.produto_sku,
          ativo: false,
        });
      }
      adicionarLinhaItem(containerItens, produtosDaLinha, item);
    }
  } else {
    adicionarLinhaItem(containerItens, produtos);
  }
  atualizarTotal();

  const cancelar = botao("Cancelar", {
    classeExtra: "botao--secundario",
    eventos: { click: () => fechar() },
  });
  const salvar = botao("Salvar orçamento", { classeExtra: "botao--principal" });
  salvar.addEventListener("click", () => formulario.requestSubmit());

  const { fechar } = abrirDialogo(
    orcamento ? `Editar orçamento nº ${orcamento.id}` : "Novo orçamento",
    formulario,
    [cancelar, salvar]
  );

  formulario.addEventListener("submit", async (evento) => {
    evento.preventDefault();

    const linhas = Array.from(
      containerItens.querySelectorAll(".linha-item")
    );
    if (!linhas.length) {
      avisar("Inclua ao menos um item no orçamento.", "erro");
      return;
    }

    const itens = [];
    for (const linha of linhas) {
      const produtoId = Number(
        linha.querySelector('[name="produto_id"]').value
      );
      const quantidade = Number(
        linha.querySelector('[name="quantidade"]').value
      );
      const preco = linha.querySelector('[name="preco_unitario"]').value;
      const descricao = linha
        .querySelector('[name="descricao"]')
        .value.trim();

      if (!produtoId) {
        avisar("Selecione o produto em todos os itens.", "erro");
        return;
      }
      if (!Number.isFinite(quantidade) || quantidade < 1) {
        avisar("Cada item exige quantidade maior ou igual a 1.", "erro");
        return;
      }
      if (preco === "" || Number(preco) < 0) {
        avisar("Informe um preço unitário válido em todos os itens.", "erro");
        return;
      }

      itens.push({
        produto_id: produtoId,
        quantidade,
        preco_unitario: decimalTexto(preco),
        descricao: descricao || null,
      });
    }

    const dados = {
      cliente_nome: campoCliente.value.trim(),
      observacoes: campoObservacoes.value.trim() || null,
      status: orcamento ? orcamento.status : "rascunho",
      itens,
    };
    if (dados.status === "enviado") {
      dados.motivo_revisao = campoMotivo.value.trim() || null;
    }

    await comBotao(salvar, async () => {
      try {
        if (orcamento) {
          await api(`/orcamentos/${orcamento.id}`, {
            metodo: "PUT",
            corpo: dados,
          });
          avisar("Orçamento atualizado.", "ok");
        } else {
          await api("/orcamentos/", { metodo: "POST", corpo: dados });
          avisar("Orçamento criado como rascunho.", "ok");
        }
        fechar();
        aoSalvar();
      } catch (erro) {
        avisar(mensagemDeErro(erro), "erro");
      }
    });
  });

  campoCliente.focus();
}

function abrirVersaoOrcamento(orcamentoId, versao) {
  const corpo = criar("div", {}, carregandoBloco());
  abrirDialogo(`Versão ${versao} do orçamento nº ${orcamentoId}`, corpo);

  api(`/orcamentos/${orcamentoId}/versoes/${versao}`)
    .then((registro) => {
      const conteudo = registro.conteudo || {};
      const itens = conteudo.itens || [];
      corpo.replaceChildren(
        definicoes([
          ["Cliente", conteudo.cliente_nome || "—"],
          ["Status", conteudo.status || "—"],
          ["Versão", String(conteudo.versao ?? versao)],
          ["Total", formatarValor(conteudo.total)],
          ["Motivo", registro.motivo],
          ["Gerada em", formatarData(registro.criado_em)],
          ["Observações", conteudo.observacoes || "—"],
        ]),
        tabela(
          ["Produto", "SKU", "Descrição", "Qtd.", "Preço", "Subtotal"],
          itens.map((item) => [
            item.produto_nome,
            item.produto_sku,
            item.descricao || "—",
            String(item.quantidade),
            formatarValor(item.preco_unitario),
            formatarValor(item.subtotal),
          ]),
          "Versão sem itens."
        )
      );
    })
    .catch((erro) => {
      corpo.replaceChildren(alerta(mensagemDeErro(erro)));
    });
}

async function alterarStatusOrcamento(orcamentoId, status, motivo = null) {
  return api(`/orcamentos/${orcamentoId}/status`, {
    metodo: "PATCH",
    corpo: { status, motivo },
  });
}

function acoesOrcamento(registro, opcoes = {}) {
  if (!pode("orcamento:gerenciar")) {
    return [];
  }

  const { compacto = false, aoEditar = null, aoConcluir = null } = opcoes;
  const classeSecundaria = compacto
    ? "botao--secundario botao--pequeno"
    : "botao--secundario";
  const classePerigo = compacto
    ? "botao--perigo botao--pequeno"
    : "botao--perigo";
  const acoes = [];
  const editavel = ["rascunho", "enviado"].includes(registro.status);

  if (editavel && aoEditar) {
    acoes.push(
      botao("Editar", {
        classeExtra: classeSecundaria,
        eventos: { click: aoEditar },
      })
    );
  }

  if (registro.status === "rascunho") {
    acoes.push(
      botao("Enviar", {
        classeExtra: classeSecundaria,
        eventos: {
          click: async () => {
            try {
              await alterarStatusOrcamento(registro.id, "enviado");
              avisar("Orçamento enviado.", "ok");
              if (aoConcluir) {
                aoConcluir();
              }
            } catch (erro) {
              avisar(mensagemDeErro(erro), "erro");
            }
          },
        },
      })
    );
  }

  if (registro.status === "enviado") {
    acoes.push(
      botao("Aprovar", {
        classeExtra: classeSecundaria,
        eventos: {
          click: async () => {
            try {
              await alterarStatusOrcamento(registro.id, "aprovado");
              avisar("Orçamento aprovado.", "ok");
              if (aoConcluir) {
                aoConcluir();
              }
            } catch (erro) {
              avisar(mensagemDeErro(erro), "erro");
            }
          },
        },
      }),
      botao("Devolver", {
        classeExtra: classeSecundaria,
        eventos: {
          click: () =>
            abrirMotivo(
              "Devolver orçamento",
              "A devolução exige justificativa e gera uma nova versão do orçamento.",
              async (motivo) => {
                await alterarStatusOrcamento(registro.id, "rascunho", motivo);
                avisar("Orçamento devolvido para rascunho.", "ok");
                if (aoConcluir) {
                  aoConcluir();
                }
              }
            ),
        },
      })
    );
  }

  if (editavel) {
    acoes.push(
      botao("Cancelar", {
        classeExtra: classePerigo,
        eventos: {
          click: () =>
            abrirMotivo(
              "Cancelar orçamento",
              "O cancelamento exige motivo e não altera estoque nem movimentações.",
              async (motivo) => {
                await api(`/orcamentos/${registro.id}`, {
                  metodo: "DELETE",
                  corpo: { motivo },
                });
                avisar("Orçamento cancelado.", "ok");
                if (aoConcluir) {
                  aoConcluir();
                }
              }
            ),
        },
      })
    );
  }

  return acoes;
}

async function abrirDetalheOrcamento(orcamentoId, produtos, aoSalvar) {
  const corpo = criar("div", {}, carregandoBloco());
  const { fechar } = abrirDialogo(
    `Orçamento nº ${orcamentoId}`,
    corpo
  );

  try {
    const [registro, historico, versoes] = await Promise.all([
      api(`/orcamentos/${orcamentoId}`),
      api(`/orcamentos/${orcamentoId}/historico`),
      api(`/orcamentos/${orcamentoId}/versoes`),
    ]);

    const acoes = acoesOrcamento(registro, {
      aoEditar: () => {
        fechar();
        abrirFormularioOrcamento(registro, produtos, aoSalvar);
      },
      aoConcluir: () => {
        fechar();
        aoSalvar();
      },
    });

    corpo.replaceChildren(
      criar("div", {}, ...acoes),
      definicoes([
        ["Cliente", registro.cliente_nome],
        ["Status", etiquetaStatus(registro.status)],
        ["Versão", String(registro.versao)],
        ["Usuário", String(registro.usuario_id)],
        ["Criado em", formatarData(registro.criado_em)],
        ["Atualizado em", formatarData(registro.atualizado_em)],
        ["Total", formatarValor(registro.total)],
        ["Observações", registro.observacoes || "—"],
      ]),
      criar("h3", { texto: "Itens" }),
      tabela(
        ["Produto", "SKU", "Descrição", "Qtd.", "Preço", "Subtotal"],
        registro.itens.map((item) => [
          item.produto_nome,
          item.produto_sku,
          item.descricao || "—",
          String(item.quantidade),
          formatarValor(item.preco_unitario),
          formatarValor(item.subtotal),
        ]),
        "Orçamento sem itens."
      ),
      criar("h3", { texto: "Histórico" }),
      tabela(
        ["Data", "Ação", "Versão", "Usuário", "Observação"],
        historico.map((evento) => [
          formatarData(evento.criado_em),
          evento.acao,
          String(evento.versao),
          String(evento.usuario_id),
          evento.observacao || "—",
        ]),
        "Sem eventos registrados."
      ),
      criar("h3", { texto: "Versões" }),
      tabela(
        ["Versão", "Status", "Motivo", "Gerada em", "Ações"],
        versoes.map((versao) => [
          String(versao.versao),
          etiquetaStatus(versao.status),
          versao.motivo,
          formatarData(versao.criado_em),
          {
            conteudo: botao("Ver conteúdo", {
              classeExtra: "botao--secundario botao--pequeno",
              eventos: {
                click: () => abrirVersaoOrcamento(orcamentoId, versao.versao),
              },
            }),
          },
        ]),
        "Nenhuma versão anterior registrada."
      )
    );
  } catch (erro) {
    corpo.replaceChildren(alerta(mensagemDeErro(erro)));
  }
}

async function renderOrcamentos() {
  let produtos = [];
  try {
    produtos = await carregarProdutosAtivos();
  } catch (erro) {
    produtos = [];
  }

  const containerTabela = criar("div", {}, carregandoBloco());
  const filtros = { status: "", cliente_nome: "" };

  const campoStatus = selecao(
    "status",
    [
      { valor: "", rotulo: "Todos os status" },
      ...Object.entries(ROTULOS_STATUS).map(([valor, rotulo]) => ({
        valor,
        rotulo,
      })),
    ],
    ""
  );
  const campoCliente = entrada({
    name: "cliente_nome",
    placeholder: "Nome do cliente",
  });

  const formularioFiltro = criar(
    "form",
    { classe: "filtro" },
    campo("Status", campoStatus),
    campo("Cliente", campoCliente),
    botao("Filtrar", { classeExtra: "botao--secundario", tipo: "submit" })
  );

  async function carregar() {
    containerTabela.replaceChildren(carregandoBloco());
    try {
      const dados = await api(
        `/orcamentos/${consulta({
          status: filtros.status,
          cliente_nome: filtros.cliente_nome,
          limit: LIMITE,
        })}`
      );

      const linhas = dados.itens.map((orcamento) => {
        const acoes = [
          botao("Ver", {
            classeExtra: "botao--secundario botao--pequeno",
            eventos: {
              click: () =>
                abrirDetalheOrcamento(orcamento.id, produtos, carregar),
            },
          }),
          ...acoesOrcamento(orcamento, {
            compacto: true,
            aoEditar: () =>
              abrirFormularioOrcamento(orcamento, produtos, carregar),
            aoConcluir: carregar,
          }),
        ];

        return [
          String(orcamento.id),
          orcamento.cliente_nome,
          etiquetaStatus(orcamento.status),
          String(orcamento.versao),
          formatarValor(orcamento.total),
          formatarData(orcamento.criado_em),
          { conteudo: criar("div", { classe: "acoes-tabela" }, ...acoes) },
        ];
      });

      containerTabela.replaceChildren(
        tabela(
          ["Nº", "Cliente", "Status", "Versão", "Total", "Criado em", "Ações"],
          linhas,
          "Nenhum orçamento encontrado."
        )
      );
    } catch (erro) {
      containerTabela.replaceChildren(alerta(mensagemDeErro(erro)));
    }
  }

  formularioFiltro.addEventListener("submit", (evento) => {
    evento.preventDefault();
    filtros.status = campoStatus.value;
    filtros.cliente_nome = campoCliente.value.trim();
    carregar();
  });

  const novo = pode("orcamento:gerenciar")
    ? botao("Novo orçamento", {
        classeExtra: "botao--principal",
        eventos: {
          click: () => abrirFormularioOrcamento(null, produtos, carregar),
        },
      })
    : null;

  await carregar();

  return criar(
    "div",
    {},
    cabecalhoTela(
      "Orçamentos",
      "Rascunho, envio, aprovação, devolução com justificativa e cancelamento. Orçamentos aprovados e cancelados são imutáveis. Nenhuma operação altera o estoque.",
      novo ? [novo] : []
    ),
    formularioFiltro,
    containerTabela
  );
}

/* ------------------------------------------------------------------ */
/* Usuários                                                            */
/* ------------------------------------------------------------------ */

async function atualizarSessaoLocal() {
  if (!estado.token) {
    return;
  }
  try {
    estado.usuario = await api("/auth/me");
    elSessaoUsuario.textContent = `${estado.usuario.login} · ${estado.usuario.papel}`;
  } catch (erro) {
    /* A próxima chamada autenticada trata a sessão inválida. */
  }
}

function abrirFormularioUsuario(usuario, aoSalvar) {
  const formulario = criar("form");

  const campoLogin = entrada({
    name: "login",
    value: usuario ? usuario.login : "",
    minLength: 3,
    maxLength: 80,
    required: true,
    autocomplete: "off",
  });
  const campoSenha = entrada({
    name: "senha",
    tipo: "password",
    minLength: 8,
    maxLength: 128,
    required: true,
    autocomplete: "new-password",
  });
  const selectPapel = selecao(
    "papel",
    [
      { valor: "operador", rotulo: "Operador" },
      { valor: "administrador", rotulo: "Administrador" },
    ],
    usuario ? usuario.papel : "operador"
  );
  const caixaAtivo = criar("input", {
    type: "checkbox",
    name: "ativo",
    checked: usuario ? usuario.ativo : true,
  });

  if (usuario) {
    formulario.append(
      campo(
        "Login",
        criar("input", {
          type: "text",
          value: usuario.login,
          disabled: true,
        })
      ),
      campo("Papel", selectPapel),
      campoCaixa("Ativo", caixaAtivo)
    );
  } else {
    formulario.append(
      criar(
        "div",
        { classe: "grade-campos" },
        campo("Login", campoLogin),
        campo("Senha inicial", campoSenha)
      ),
      campo(
        "Papel",
        selectPapel,
        "A senha deve ter letras, números e caractere especial."
      )
    );
  }

  const cancelar = botao("Cancelar", {
    classeExtra: "botao--secundario",
    eventos: { click: () => fechar() },
  });
  const salvar = botao("Salvar", { classeExtra: "botao--principal" });
  salvar.addEventListener("click", () => formulario.requestSubmit());

  const { fechar } = abrirDialogo(
    usuario ? `Editar usuário ${usuario.login}` : "Novo usuário",
    formulario,
    [cancelar, salvar]
  );

  formulario.addEventListener("submit", async (evento) => {
    evento.preventDefault();

    await comBotao(salvar, async () => {
      try {
        if (usuario) {
          await api(`/usuarios/${usuario.id}`, {
            metodo: "PATCH",
            corpo: {
              ativo: caixaAtivo.checked,
              papel: selectPapel.value,
            },
          });
          avisar("Usuário atualizado.", "ok");
          if (estado.usuario && usuario.id === estado.usuario.id) {
            await atualizarSessaoLocal();
            mostrarAplicacao();
          }
        } else {
          await api("/usuarios/", {
            metodo: "POST",
            corpo: {
              login: campoLogin.value.trim(),
              senha: campoSenha.value,
              papel: selectPapel.value,
            },
          });
          avisar("Usuário cadastrado.", "ok");
        }
        fechar();
        aoSalvar();
      } catch (erro) {
        avisar(mensagemDeErro(erro), "erro");
      }
    });
  });

  if (usuario) {
    selectPapel.focus();
  } else {
    campoLogin.focus();
  }
}

async function renderUsuarios() {
  const containerTabela = criar("div", {}, carregandoBloco());

  async function carregar() {
    containerTabela.replaceChildren(carregandoBloco());
    try {
      const usuarios = await api("/usuarios/");
      const linhas = usuarios.map((usuario) => {
        const acoes = [
          botao("Editar", {
            classeExtra: "botao--secundario botao--pequeno",
            eventos: {
              click: () => abrirFormularioUsuario(usuario, carregar),
            },
          }),
        ];

        if (usuario.ativo) {
          acoes.push(
            botao("Desativar", {
              classeExtra: "botao--perigo botao--pequeno",
              eventos: {
                click: async () => {
                  try {
                    await api(`/usuarios/${usuario.id}`, {
                      metodo: "PATCH",
                      corpo: { ativo: false },
                    });
                    avisar("Usuário desativado.", "ok");
                    carregar();
                  } catch (erro) {
                    avisar(mensagemDeErro(erro), "erro");
                  }
                },
              },
            })
          );
        } else {
          acoes.push(
            botao("Ativar", {
              classeExtra: "botao--secundario botao--pequeno",
              eventos: {
                click: async () => {
                  try {
                    await api(`/usuarios/${usuario.id}`, {
                      metodo: "PATCH",
                      corpo: { ativo: true },
                    });
                    avisar("Usuário ativado.", "ok");
                    carregar();
                  } catch (erro) {
                    avisar(mensagemDeErro(erro), "erro");
                  }
                },
              },
            })
          );
        }

        return [
          String(usuario.id),
          usuario.login,
          usuario.papel,
          etiquetaAtivo(usuario.ativo),
          String(usuario.permissoes.length),
          { conteudo: criar("div", { classe: "acoes-tabela" }, ...acoes) },
        ];
      });

      containerTabela.replaceChildren(
        tabela(
          ["ID", "Login", "Papel", "Situação", "Permissões", "Ações"],
          linhas,
          "Nenhum usuário cadastrado."
        )
      );
    } catch (erro) {
      containerTabela.replaceChildren(alerta(mensagemDeErro(erro)));
    }
  }

  const novo = botao("Novo usuário", {
    classeExtra: "botao--principal",
    eventos: {
      click: () => abrirFormularioUsuario(null, carregar),
    },
  });

  await carregar();

  return criar(
    "div",
    {},
    cabecalhoTela(
      "Usuários",
      "A autorização é decidida no servidor. O último administrador ativo é protegido contra desativação e rebaixamento.",
      [novo]
    ),
    containerTabela
  );
}

/* ------------------------------------------------------------------ */
/* Inicialização                                                       */
/* ------------------------------------------------------------------ */

mostrarLogin();
