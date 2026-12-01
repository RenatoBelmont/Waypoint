/* global GDC */
(function (global) {
  'use strict';

  var GDC = global.GDC = global.GDC || {};
  GDC.ui = GDC.ui || {};

  var root, toolsState, skillTreeRef, codexRef, onGotoCodexEntry, onToolChange, onOpen, openTool, activeProjectType;

  // `types: null` (ausente) = disponível pra qualquer tipo de projeto. Uma lista restringe a
  // ferramenta àqueles tipos — assim XP Balancer/Loot Simulator/etc. (pensadas pra progressão e
  // economia de jogo digital) não aparecem num projeto de boardgame, e vice-versa.
  var TOOL_DEFS = [
    { key: 'cardDesigner', intro: 'Crie layouts de cartas, organize informações e gere folhas prontas para impressão. Ideal para prototipar cartas de jogos de tabuleiro e card games.', label: 'Designer de Cartas', types: null, description: 'Monte o modelo das cartas e gere uma folha pronta para impressão.', icon: 'square', color: '#ec4899',
      note: 'Defina o tamanho da carta e escolha os campos que ela terá, como texto, imagens e ícones. Depois, preencha uma linha por carta na tabela e gere as páginas para imprimir ou salvar em PDF.' },
    { key: 'xpBalancer', intro: 'Defina curvas de experiência, ajuste a quantidade de XP necessária por nível e acompanhe a progressão do jogador.', label: 'XP Balancer', types: ['jogo-digital'], description: 'Defina a quantidade de XP necessária por nível e acompanhe a progressão do jogador.', icon: 'trending-up', color: '#3b82f6',
      note: 'A curva de XP é calculada por uma fórmula (XP base × nível ^ expoente). Ajuste os valores e veja como mudam o XP necessário em cada nível e o total acumulado.' },
    { key: 'lootSimulator', intro: 'Configure as chances de obtenção de itens e simule milhares de sorteios para analisar as taxas de drop e a distribuição dos resultados.', label: 'Loot Simulator', types: ['jogo-digital'], description: 'Simule as taxas de drop para conferir com que frequência cada item pode aparecer.', icon: 'dices', color: '#84cc16',
      note: 'A simulação repete os sorteios com as taxas de drop que você definiu. Assim, você compara as probabilidades esperadas com a frequência com que os itens aparecem nos resultados.' },
    { key: 'economySimulator', intro: 'Acompanhe a economia do jogo ao longo dos níveis. Compare ganhos, gastos e recompensas para entender como o jogador acumula e utiliza sua moeda.', label: 'Economy Simulator', types: ['jogo-digital'], description: 'Acompanhe quanto o jogador ganha, gasta e acumula em cada nível.', icon: 'sliders', color: '#f59e0b',
      note: 'Os valores de drop vêm do Loot Simulator. Defina quanto cada item vale em moeda e adicione outras fontes e custos. O nível máximo vem do XP Balancer. Com esses dados, a ferramenta compara o saldo acumulado com o custo das habilidades e mostra em que nível o jogador terá moeda suficiente para desbloqueá-las.' },
    { key: 'combatBalance', intro: 'Compare o poder do jogador com diferentes inimigos. Analise quantos golpes são necessários para derrotar ou ser derrotado e ajuste o ritmo dos combates.', label: 'Combat Balance', types: ['jogo-digital'], description: 'Compare o dano causado e recebido para avaliar a duração dos combates em cada nível.', icon: 'crosshair', color: '#f43f5e',
      note: 'Defina o ataque e os pontos de vida do jogador por nível usando a mesma fórmula do XP Balancer. Depois, cadastre inimigos e indique o nível de cada um. A ferramenta calcula quantos golpes o jogador precisa para derrotá-los (TTK) e quantos golpes suporta receber. Os resultados ajudam a identificar combates fáceis demais, longos ou difíceis.' },
    { key: 'questDesigner', intro: 'Crie e organize quests com objetivos, personagens responsáveis e recompensas. Acompanhe cada etapa do desenvolvimento.', label: 'Quest Designer', types: ['jogo-digital'], description: 'Crie quests, organize objetivos e recompensas e acompanhe o status de cada uma.', icon: 'flag', color: '#8b5cf6',
      note: 'Cada quest pode ter tipo, personagem responsável, objetivos em ordem, recompensas e um status de produção: Rascunho, Disponível, Em teste ou Pronta. Esse status acompanha o desenvolvimento da quest, não o progresso do jogador. Selecione uma quest para editar seus detalhes.' },
    { key: 'dialogues', intro: 'Crie conversas com falas, expressões e escolhas. Defina condições para cada diálogo e simule os caminhos que o jogador pode seguir.', label: 'Diálogos', types: ['jogo-digital'], description: 'Escreva diálogos com falas, expressões e escolhas. Depois, simule a conversa para testar seus caminhos e condições.', icon: 'message-square', color: '#06b6d4',
      note: 'Cadastre os personagens e, se quiser, vincule cada um a uma entrada do Codex. Monte a conversa fala por fala: adicione condições para controlar quando uma fala aparece e efeitos para ativar ou desativar flags. Nas escolhas, defina para qual fala cada opção leva ou se encerra a conversa. A tabela de flags mostra onde cada uma é usada e aponta condições sem definição. Use “Simular” para percorrer a conversa com as flags iniciais que escolher.' },
    { key: 'probabilityCalc', label: 'Calculadora de Probabilidade', types: ['boardgame'], description: 'Defina os resultados possíveis e o peso de cada um para calcular suas probabilidades.', icon: 'dices', color: '#3b82f6',
      note: 'Adicione os resultados possíveis, por exemplo, as faces de um dado, os segmentos de uma roleta ou as cartas de um baralho, e atribua um peso a cada um. A ferramenta calcula as probabilidades automaticamente. Use os valores para conferir se a distribuição corresponde ao que você planejou.' },
    { key: 'deckBalancer', label: 'Balanceador de Baralho/Componentes', types: ['boardgame'], description: 'Defina quantas cópias de cada carta ou componente são necessárias para cada número de jogadores.', icon: 'layers', color: '#8b5cf6',
      note: 'Cada baralho ou conjunto de componentes pode ter uma quantidade fixa e outra que varia conforme o número de jogadores. Defina esses valores e veja o total necessário para cada tamanho de grupo.' },
  ];

  function toolDefsForType(type) {
    var list = TOOL_DEFS.filter(function (t) { return !t.types || t.types.indexOf(type) !== -1; });
    // Ferramentas de conteúdo (cartas, diálogos, quests) primeiro — são as de uso diário; as
    // calculadoras de balanceamento vêm depois, na ordem de TOOL_DEFS (pedido do Renato).
    var FIRST = ['cardDesigner', 'dialogues', 'questDesigner'];
    list.sort(function (a, b) {
      var ia = FIRST.indexOf(a.key), ib = FIRST.indexOf(b.key);
      if (ia === -1) ia = FIRST.length + TOOL_DEFS.indexOf(a);
      if (ib === -1) ib = FIRST.length + TOOL_DEFS.indexOf(b);
      return ia - ib;
    });
    return list;
  }

  function escapeHtml(str) {
    return String(str).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  // Uma ferramenta por vez, com o espaço todo. A escolha fica na sub-lista de "Ferramentas" do
  // trilho lateral (app.js, tabsMarkup) — antes eram abas no topo da página. A ferramenta aberta é
  // lembrada por tipo de projeto (preferência de interface, fica no localStorage, não no documento).
  var ACTIVE_TOOL_KEY = 'gdc:activeTool:';

  function readActiveTool(defs) {
    var key = openTool;
    if (!key) { try { key = localStorage.getItem(ACTIVE_TOOL_KEY + activeProjectType); } catch (e) { key = null; } }
    return defs.some(function (d) { return d.key === key; }) ? key : (defs[0] && defs[0].key);
  }

  // Texto do topo da página: o `intro` de cada ferramenta (planilha de revisão); as que não têm um
  // próprio usam o texto geral da seção.
  var INTRO_DEFAULT = 'Utilitários para apoiar decisões do game design. Ferramentas para criar, testar e ajustar os sistemas do jogo.';

  function render() {
    var wrap = root.querySelector('#gdc-tools-list');
    var defs = toolDefsForType(activeProjectType);
    var activeKey = readActiveTool(defs);
    openTool = activeKey;
    if (onOpen) onOpen(activeKey);
    var tool = defs.filter(function (d) { return d.key === activeKey; })[0];
    var introEl = root.querySelector('#gdc-tools-intro');
    if (introEl) introEl.textContent = (tool && tool.intro) || INTRO_DEFAULT;
    if (!tool) { wrap.innerHTML = ''; return; }
    wrap.innerHTML =
      '<div class="tool-column tool-column-wide">' +
      '  <div class="card-surface tool-panel">' +
      '    <div class="tool-panel-header">' +
      '      <span class="tool-icon-wrap">' + GDC.icon(tool.icon, { size: 16, className: 'tool-icon' }) + '</span>' +
      '      <div class="min-w-0 flex-1">' +
      '        <h3 class="font-display text-sm font-bold text-primary">' + escapeHtml(tool.label) + '</h3>' +
      '        <p class="mt-0.5 text-xs text-muted">' + escapeHtml(tool.description) + '</p>' +
      '      </div>' +
      '    </div>' +
      '    <div class="tool-panel-body" data-tool-body="' + tool.key + '"></div>' +
      '  </div>' +
      '  <div class="tab-help-note">' + GDC.icon('info', { size: 16 }) +
      '    <p><strong>Como funciona:</strong> ' + escapeHtml(tool.note) + '</p>' +
      '  </div>' +
      '</div>';

    var bodyEl = wrap.querySelector('[data-tool-body="' + tool.key + '"]');
    bodyEl.setAttribute('data-value', toolsState[tool.key] || '');
    var handler = function (value) {
      toolsState[tool.key] = value;
      if (onToolChange) onToolChange(tool.key, value);
    };
    if (tool.key === 'xpBalancer') GDC.ui.xpBalancer.render(bodyEl, handler);
    else if (tool.key === 'lootSimulator') GDC.ui.lootSimulator.render(bodyEl, handler);
    else if (tool.key === 'economySimulator') GDC.ui.economySimulator.render(bodyEl, handler, { toolsState: toolsState, skillTree: skillTreeRef });
    else if (tool.key === 'combatBalance') GDC.ui.combatBalance.render(bodyEl, handler);
    else if (tool.key === 'questDesigner') GDC.ui.questDesigner.render(bodyEl, handler, { codex: codexRef, onGotoCodexEntry: onGotoCodexEntry });
    else if (tool.key === 'dialogues') GDC.ui.dialogues.render(bodyEl, handler, { codex: codexRef, onGotoCodexEntry: onGotoCodexEntry });
    else if (tool.key === 'probabilityCalc') GDC.ui.probabilityCalc.render(bodyEl, handler);
    else if (tool.key === 'deckBalancer') GDC.ui.deckBalancer.render(bodyEl, handler);
    else if (tool.key === 'cardDesigner') GDC.ui.cardDesigner.render(bodyEl, handler);
  }

  function open(key) {
    openTool = key;
    try { localStorage.setItem(ACTIVE_TOOL_KEY + activeProjectType, key); } catch (e) { /* sem storage: só não lembra */ }
    render();
  }

  function mount(container, opts) {
    root = container;
    toolsState = opts.tools;
    skillTreeRef = opts.skillTree || { nodes: [], branches: [] };
    codexRef = opts.codex || { types: [], entries: [] };
    onGotoCodexEntry = opts.onGotoCodexEntry;
    onToolChange = opts.onToolChange;
    activeProjectType = opts.projectType;
    onOpen = opts.onOpen;
    root.innerHTML =
      '<section id="ferramentas" class="builder-section">' +
      '  <div class="mb-8 text-center">' +
      '    <div class="hero-badge">' + GDC.icon('wrench', { size: 14, className: 'text-blue-400' }) + 'Design &amp; Balanceamento</div>' +
      '    <h2 class="font-display text-3xl font-bold text-primary">Ferramentas</h2>' +
      '    <p class="mt-2 text-secondary" id="gdc-tools-intro"></p>' +
      '  </div>' +
      '  <div class="tools-grid" id="gdc-tools-list"></div>' +
      '</section>';

    render();
  }

  function reset(toolsVal, skillTreeVal, projectTypeVal, codexVal) {
    toolsState = toolsVal;
    if (codexVal) codexRef = codexVal;
    if (skillTreeVal) skillTreeRef = skillTreeVal;
    if (projectTypeVal) activeProjectType = projectTypeVal;
    render();
  }

  function active() { return openTool; }
  function activeLabel() {
    var d = TOOL_DEFS.filter(function (t) { return t.key === openTool; })[0];
    return d ? d.label : '';
  }

  GDC.ui.tools = { mount: mount, reset: reset, open: open, active: active, activeLabel: activeLabel, defsFor: toolDefsForType };
}(window));
