# Waypoint — visão geral do app e convenções

Waypoint é um conjunto de ferramentas para devs indie (GDC/GDD, Kanban, Codex, Notas, Mural, Árvore de
Habilidades, Mapas, Ferramentas de balanceamento, Saúde do projeto). Vanilla JS, sem build system, tudo
carregado via `<script>` clássico em `index.html`, na ordem de dependência.

Bibliotecas externas (decisão do Renato: ele quase nunca está offline, então vale usar biblioteca pronta
quando simplifica) — carregadas por CDN com versão fixa no topo do `index.html`, todas OPCIONAIS (o app
funciona sem internet, com fallback): Lucide 0.460.0 (ícones), marked 12.0.2 + DOMPurify 3.1.6 (Markdown
renderizado no preview do GDD, via `GDC.renderMarkdown`). Avaliadas e mantidas como código próprio por
já funcionarem e estarem testadas, sem ganho pro usuário na troca: `pdfWriter.js` (vs jsPDF),
`zipWriter.js` (vs JSZip), seletor de cor do Designer de Cartas.

## Convenções de arquitetura

- Cada aba/ferramenta é um módulo `js/ui/<nome>.js` que expõe `GDC.ui.<nome> = { mount, reset, ... }`
  (ou `{ render }` para as calculadoras simples dentro de "Ferramentas").
- `mount(container, opts)` monta a aba uma vez; `reset(...)` refaz tudo (import/reset de projeto);
  módulos com estado mutável ao vivo (Mural, Árvore de Habilidades) também expõem `syncState(...)` para
  re-render leve após uma mutação local, sem reconstruir o DOM inteiro.
- Estado do projeto inteiro vive em `state.doc` (um objeto grande, `js/app.js`), mutado in-place e
  passado por referência aos módulos no mount — atualizações se propagam sem re-wiring.
- Normalização/validação do schema do documento fica em `js/data.js` (`normalizeDocument`,
  `createEmptyDocument`, e uma função `normalizeX`/`isValidX` por entidade).
- Ferramentas soltas dentro da aba "Ferramentas" (XP Balancer, Loot Simulator, Economy Simulator,
  Combat Balance, Quest Designer, Designer de Cartas) gravam seu estado como uma STRING JSON solta em
  `doc.tools.<chave>` (não são entidades de 1ª classe) — cada uma faz seu próprio `parseStored()`
  defensivo. Módulos que precisam ler dados de outra ferramenta (ex.: Economy Simulator lendo o Loot
  Simulator) fazem esse parse ao vivo, na hora de renderizar — nunca escrevem no namespace de outra
  ferramenta. Um valor default só existe na memória até o usuário mexer no controle — se outro módulo
  precisa enxergar esse default antes disso, o módulo dono precisa exportar os defaults
  (`GDC.LOOT_SIMULATOR_DEFAULT_ITEMS`) pro outro cair de volta neles.
- Mídia (imagens no IndexedDB `waypoint-media`/`images`, fontes customizadas em `fonts`) é referenciada
  por id. `GDC.collectUsedImageIds` / `GDC.collectUsedFontIds` (data.js) são a fonte ÚNICA de "o que
  está em uso" — usadas tanto pela limpeza de órfãs (Saúde) quanto pelo backup completo (storage.js).
  Qualquer módulo novo que guarde id de imagem/fonte precisa ser incluído ali, senão a mídia dele some
  do backup e pode ser apagada como órfã (bug real corrigido no Designer de Cartas).
- Tela cheia: padrão ÚNICO em `js/telaCheia.js` (nome neutro: `fullscreen.js` era bloqueado por bloqueadores de anúncio no GitHub Pages; `GDC.fullscreen.toggle(stageEl)`, evento
  `wpfullscreenchange` no palco, botão via `GDC.fullscreen.buttonMarkup`). É tela cheia dentro da
  página (classe `.wp-fullscreen`, position:fixed cobrindo a janela), NÃO a Fullscreen API do
  navegador/F11 — decisão do Renato, a partir do comportamento de Mapas. Esc sai, a menos que a
  ferramenta já tenha consumido o Esc (fechar menu/desselecionar) com `preventDefault()` — o módulo
  escuta no `window`, depois dos listeners de `document`. Ao entrar, neutraliza ancestrais com
  transform/filter/backdrop-filter (`.wp-fs-ancestor`), que prenderiam o position:fixed dentro deles
  (bug real: Designer de Cartas dentro de `.card-surface`). z-index 70: acima do cabeçalho (50),
  abaixo dos modais (80) e dos popovers do Designer de Cartas (220).
- **Design system Bancada** (padrão visual dos sistemas do Renato; fonte: o artifact "Bancada" no design
  system dele, substituiu o layout do 3D Workbench em nov/2026). Tokens no topo de `css/style.css`
  (`--bg --srf --srf-2 --line --ctl --ink --ink-2 --ink-3 --acc --on-acc --acc-soft --mat --mat-line
  --mat-major --ok --bad --warn` + `-soft`, raios `--r-sm/md/lg`, `--shadow`/`--shadow-lift`), em `:root`
  e `.dark` (o tema continua na classe `.dark`; `applyTheme` também grava `data-theme`). As variáveis
  antigas (`--bg-app`, `--text-primary`... em trinca RGB) apontam para os mesmos valores — CSS novo usa
  os tokens do Bancada. Regras: **um acento só** (carmim, para ação principal, item ativo, seleção e
  foco; ícones decorativos ficam neutros), cor de categoria do usuário só como quadradinho de 10px
  (`.cat-swatch`), caixa alta só no grupo do trilho (`.nav-h`), sem vidro/blur, sem barra colorida na
  lateral de caixas, sem selo/etiqueta acima de título. Fontes do Google Fonts: Schibsted Grotesk
  (`--font-ui`) e IBM Plex Mono (`--font-num`, só números e medidas — `.font-mono`), com pilha de reserva.
- Layout (`header.js` + `buildShell` em app.js): grade `.wp-app` = trilho lateral `.rail` (marca 44px com
  o 2×2 do Waypoint em tom único, abas `.main-tab-btn.nav-item` com `aria-current="page"`, Projetos e
  tema no rodapé) + cabeçalho fixo `.topbar` (trilha "Projetos / nome", título da aba vindo de
  `PAGE_TITLES` em app.js, status de salvamento em pílula `.status-badge`, que abre o painel do Drive)
  + `.wp-main`. Abaixo de 1100px o trilho fica só com ícones; abaixo de 640px vira barra inferior com 4
  abas + "Mais" (folha `.rail-sheet` com as demais, Projetos e tema) — limite de 5 itens da barra.
- Abertura de cada aba: os módulos ainda geram `mb-8 text-center` com `.hero-badge` + h2 + `<p>`; o CSS
  esconde selo e h2 (o título está no cabeçalho) e deixa a frase alinhada à esquerda.
- Palco das ferramentas de quadro/canvas (Mural, Habilidades, Mapas): `.wp-stage` (painel) +
  `.wp-stage-bar` (barra de ferramentas) + área de trabalho. Mural e Habilidades usam o **tapete de
  corte** (`--mat`, grade fina 10px e grossa 50px); no Mural a grade acompanha pan/zoom
  (`applySurfaceTransform`, 4 camadas de background). Exportar + tela cheia sempre à direita
  (`.wp-stage-spacer`). Ferramenta ligada: fundo `--acc-soft` + ícone `--acc` (`.wp-btn-on`, `-active`).
- Barras de ações das abas: filtros/busca à esquerda, ações à direita. Largura máxima do conteúdo: 100rem.
- Reuso de CSS: primitivos genéricos (`.input-field`, `.btn-primary`, `.btn-ghost`, `.card-surface`,
  `.wp-stage*`, `.wp-icon-btn`, `.mural-tbtn`, `.kanban-color-swatch(es)`, `.xp-bar-wrap`, `.xp-stat`)
  são reaproveitados entre módulos; áreas de trabalho específicas (board-wrap de cada ferramenta)
  ganham cópia própria por módulo, pra não acoplar ferramentas que podem divergir.
- Listeners em elementos que NÃO são recriados (containers, botões fixos) devem ser ligados uma única
  vez no mount, com delegação de eventos pro conteúdo que é re-renderizado — religar a cada render
  empilha listeners (bug real no Designer de Cartas: um drop criava 12 campos).
- Ícones: `GDC.icon(nome)` usa o Lucide (qualquer nome do lucide.dev, em kebab-case) e cai pro
  `PATHS` local de `js/icons.js` offline ou pros 3 desenhos próprios (select-area, dashed-line, door).
  Nome inexistente gera `console.warn('[Waypoint] ícone inexistente: ...')`. Não precisa mais desenhar
  ícone à mão — só conferir que o nome existe no Lucide 0.460 (e, de preferência, adicionar o fallback
  offline em `PATHS`).
- Cuidado com condições de corrida em checagens assíncronas disparadas de vários lugares sem
  sequenciamento (ex.: `GDC.imageStore.listAll()` chamado pelo debounce do autosave, por export, por
  limpeza de órfãs e por troca de aba) — padrão usado: contador monotônico de "request id" capturado
  antes da chamada async, cujo callback só aplica o resultado se o id ainda for o mais recente (visto
  em `health.js`, `refreshNotifyDot`).

## Abas / ferramentas existentes

- **GDC/GDD**: fichas de design por seção, templates de gênero; preview do GDD com Markdown renderizado.
  Seções/grupos personalizáveis por projeto ("Personalizar seções" no builder): `doc.gddLayout =
  { groups: [{ id, label, sections: [{ id, label, placeholder, minChars, color }] }] }` guarda a
  ESTRUTURA inteira (null = padrão do tipo; campo aditivo, sem bump de schema). `GDC.sectionsFor /
  sectionMapFor / groupsFor` aceitam o TIPO ou o DOCUMENTO — quem renderiza o GDD (builder, preview,
  markdown, Saúde, Codex) passa sempre o doc. O resultado é cacheado por objeto de layout (WeakMap):
  toda edição cria um layout NOVO, nunca muta o atual. Remover seção apaga o texto dela de
  `doc.sections` (com confirmação). Grupo "Narrativa" é oferecido como botão, nunca injetado no padrão
  (mudaria a % da Saúde de todo projeto existente). Aplicar template MESCLA as seções (preserva as
  personalizadas).
- **Kanban**: cards, marcos (milestones), prioridade, checklist.
- **Codex**: entradas de worldbuilding tipadas, com grafo de vínculos (`codexGraph.js`). Tipos e campos
  definidos pelo usuário (10 tipos de campo: text, longtext, select, tags, reference, reference-multi,
  stats, number, checkbox, image). Barra de filtros acima da lista: filtro por valor de campo
  select/tags/checkbox/reference (com opção "(vazio)") e ordenação por nome, edição recente ou campo
  number/text/select (vazios sempre por último); busca olha nome, resumo e conteúdo dos campos. Estado
  de filtro/ordenação é só da sessão (`fieldFilters`/`sortState` em codex.js), não vai pro documento.
  Entrada aberta tem modo LEITURA (campos curtos primeiro, depois resumo e textos longos; Markdown
  renderizado, `[[Nome]]` clicável, campos vazios escondidos, ficha técnica em tabela) e EDIÇÃO; abre em leitura se já tem conteúdo, em edição se nova/vazia.
  Linha do tempo: por tipo, quando ele tem campo Número (botão lista/linha do tempo na barra de
  filtros); campos de início/fim/rótulo são adivinhados pelo nome ("Ano", "Fim", "Data aproximada") e
  podem ser trocados; espaço vertical proporcional ao intervalo (escala log em torno da mediana); sem
  data vai pra "A definir"; respeita os filtros. Também só da sessão (`viewByType`/`timelineCfg`).
- **Direção de arte** (aba "Arte", `artDirection.js`): `doc.artDirection = { overview, palettes,
  styles }` (normalizeArtDirection em data.js). Paleta = cores {name, hex, role ∈ ART_COLOR_ROLES} +
  notas + codexIds; estilo = conceito, elementos/materiais (vírgula), interfaces, faça/evite (linha),
  paletteId, imageIds (imageStore — em collectUsedImageIds), codexIds. "Consistência": cores QUASE
  iguais entre paletas diferentes (ΔE76 < 6; idênticas são permitidas, cor compartilhada é legítima),
  contraste Interface×Base < 3:1, paleta sem nenhum papel, estilo sem paleta. O Codex mostra as
  ligações no modo leitura (`GDC.artDirection.linksFor`, chip → `onGotoArt`).
- **Notas**: notas soltas com imagem opcional, linkáveis ao Codex. Botão ler/editar (modo leitura com
  Markdown); lembra a última escolha na sessão, padrão edição.
- `GDC.renderMarkdown(texto, classe, { resolveLink })`: com `resolveLink(nome) → {id,label}|null`, troca
  `[[Nome]]` por `<button class="md-wikilink" data-goto-entry>` ANTES do marked (DOMPurify mantém data-*);
  offline, escapa primeiro e depois insere os links.
- **Mural**: quadro livre (post-its, formas, fluxograma, desenho, imagens), pan/zoom, tela cheia.
- **Árvore de Habilidades** (`skillTree.js`, só fora de boardgame): design tool de skill
  tree/progression — layout em camadas automático, ramos coloridos, custo por nó, vínculo com Codex e
  Quest Designer, tela cheia.
- **Mapas — três visões** (app.js `mountMapsTab`): "Plantas de fase" (levelPlanner.js) / "Mundo e
  radial" / "Tileset hexagonal" (as duas últimas são o MESMO atlas.js: `GDC.ui.atlas.setMode('free'|
  'hex')` filtra a lista de mapas por kind e lembra o último mapa de cada visão), visão lembrada em
  localStorage `gdc:mapsView` ('plan'|'atlas'|'hex'). Cada módulo usa `offsetParent` do próprio root
  pra saber se está visível (atalhos não vazam pro oculto).
- **Tileset hexagonal** (kind 'hex' do atlas): `m.hex = { cols, rows, size, orient: 'pointy'|'flat',
  lines, coordsIn, tiles: {"c,r": tileId}, notes: {"c,r": texto} }` + `m.tileset = [{ id, name,
  terrain|color|imageId }]` (imagem recortada no hexágono; imageId em collectUsedImageIds). pointy =
  linhas ímpares deslocadas (odd-r), flat = colunas ímpares (odd-q); `size` = lado a lado. Ferramentas
  próprias: Pintar peça (B, raio em passos de hexágono via distância cúbica) e Balde (G, flood BFS da
  área contígua igual); borracha apaga peças; seleção mostra peça + nota (bolinha âmbar no hexágono).
  Carimbos, rótulos, regiões, caminhos e rosa dos ventos funcionam igual. Reduzir colunas/linhas
  descarta peças/notas fora. Só os hexágonos visíveis são desenhados no cache de terreno.
- **Atlas** (`atlas.js`; textos e exemplos GENÉRICOS — o Waypoint serve a outros projetos, nada de nomes do Orbit na UI): `doc.atlas = { maps, activeId }` (normalizeAtlas/normalizeAtlasMap em
  data.js, aditivo). kind 'world' (0,0 → width,height; grade quadrada OU hexagonal — `grid.shape`, pointy-top com
  linhas ímpares deslocadas, `cell` = largura do hexágono, `hexAt` acha o centro mais próximo — com
  coordenadas A1.. nas bordas; rosa dos ventos) e 'radial' (centro 0,0, raio R; anéis {r0,r1 em fração do raio, setores,
  giro, células {name,c}} + ramais {count, offset, r0, r1, width}; contorno de domo). Camadas comuns:
  terreno (traços vetoriais `{t,s,p}` com textura procedural por padrão de canvas preso ao mundo —
  ladrilho 256px = 320 unidades, + 2ª passada com outro ladrilho girado 37° e escala 0,77 pra quebrar
  a repetição — e borda macia via shadowBlur; 'erase' = destination-out), regiões
  (polígono + nome desenhado DEPOIS dos carimbos), caminhos (estrada/trilha/rio/fronteira), carimbos
  (18 desenhos vetoriais em [-1,1] × 24 unidades × escala, ou imagem do imageStore — incluída em
  collectUsedImageIds), rótulos (Região/Local/Detalhe, curva em arco, rotação). Terreno renderizado
  num canvas de cache do tamanho da tela; durante a pintura só o trecho novo é desenhado nele.
  Desfazer por mapa (snapshot JSON, 60 passos; sliders juntam a sequência num passo). Export PNG
  2K/4K/8K (teto de 120 Mpx) redesenhando tudo na escala. A barra de opções tem ALTURA FIXA (rolagem
  horizontal) — se quebrasse em 2 linhas numa ferramenta e 1 noutra, o canvas pularia sob o cursor
  ao trocar de ferramenta (bug real encontrado no teste).
- **Mapas** (`levelPlanner.js`, só projeto `jogo-digital`): planta de fase top-down em canvas 2D, com
  as 4 etapas da técnica top-down (Layout → Fluxo do jogador → Gameplay → Refinamento), cada uma sendo
  também uma camada (mostrar/ocultar/travar) e filtrando as ferramentas visíveis. Entidade de 1ª
  classe `doc.levels = { maps: [...], activeId }` (`normalizeLevels` em data.js; campo aditivo, sem
  bump de SCHEMA_VERSION). Grade quadrada esparsa: `cells` ("x,y" → room/corridor/water/danger/
  secret); paredes externas NÃO são guardadas — saem do contorno do piso na renderização, com hachura
  do lado de fora (ideia emprestada do Dungeon Scrawl); `walls`/`doors` ficam em arestas ("x,y,h" =
  segmento (x,y)→(x+1,y); "x,y,v" = (x,y)→(x,y+1)). Marcadores por célula, rotas
  (principal/alternativa/secreta), textos e notas de revisão (pins). Checagem automática via BFS
  (objetivo alcançável a partir da entrada, áreas isoladas, porta trancada sem chave, marcadores fora
  do piso / inalcançáveis) + estatísticas. Estilos Rascunho, Rascunho escuro (padrão de mapa novo no
  tema escuro) e Blueprint, export PNG com legenda automática, vários mapas por projeto,
  desfazer/refazer por mapa, mapa de exemplo. Grade hexagonal ficou de fora de propósito.
  Carimbos de cenário (ferramenta S, etapa Layout): `map.props = [{ id, k, x, y, s, r, label, imageId }]`
  — 18 desenhos vetoriais top-down (caixa, barril, mesa, cadeira, cama, baú, estante, pilar, escada,
  planta, árvore, pedra, escombros, cobertura, tocha, terminal, duto, estátua) nas cores do estilo, ou
  PNG próprio (imageId em collectUsedImageIds). Escala ímpar encaixa no centro da célula, par na linha
  da grade. SÓ VISUAIS: não entram na checagem de alcance (obstáculo que bloqueia é marcador). A barra
  de opções das plantas também ganhou altura fixa (mesmo bug do canvas pulando).
- **Quest Designer** (`questDesigner.js`): blob `{ arcs: [{id,name,summary}], quests: [...] }`, arcos
  ordenados pela posição; quest tem `arcId` (null = sem arco), `prereqIds` (outras quests),
  `codexIds` (entradas do Codex, só lidas — tools.js repassa `codex` e `onGotoCodexEntry`) e
  `prerequisites` (texto livre antigo, exibido como "Outros requisitos"). Formato antigo `{ quests }`
  abre igual. O primeiro arco criado adota as quests soltas. Opções de pré-requisito excluem quem já
  depende da quest (sem ciclos); aviso quando um pré-requisito está num arco POSTERIOR. Eventos por
  delegação no container (tools.js recria o container a cada render).
- **Importar .md** (`js/ui/mdImport.js`, botão na barra do GDC): divide o .md por nível de título
  (padrão: o mais raso com 5–150 títulos, descendo um nível se o de baixo não passar de 3× — em docs
  de lore, capítulos em "#" e fichas em "##"); cada bloco ganha um destino sugerido — seção do GDD
  (nome igual/prefixo ou pista por id padrão, ex. "Sistemas de Jogo" → mechanics), tipo do Codex que
  casa com o grupo, TIPO NOVO quando o grupo começa como coleção (Personagens, Equipamentos...,
  nome no singular se for uma palavra), ou Nota; sumário/índice é ignorado; entrada já existente no
  tipo vira "Ignorar". `applyPlan` só ACRESCENTA (GDD com "### título" + subtítulos rebaixados; Codex
  com a 1ª tabela de 2 colunas — de preferência a de cabeçalho "Campo" — virando Ficha técnica); o
  app tira instantâneo JSON antes e o aviso oferece "Desfazer" (20 s). Lógica pura exposta em
  `GDC.mdImport` (parse/buildBlocks/suggest/applyPlan) — testável em Node com um `window` falso.
- **Combat Balance — armas** (`combatBalance.js`): campo `weapons` no blob (blobs antigos ganham 3 de
  exemplo). Modos: contínuo (dano/tiro, tiros/s, carga, recarga), carregado (dano, tempo de carga,
  cooldown), único (dano, cooldown). `weaponStats` (dano/ciclo, ciclo, DPS rajada, DPS sustentado,
  % do tempo atirando) e `weaponTimeToKill` (1º tiro em t=0; no contínuo atravessa recargas) —
  expostos em `GDC.ui.combatBalance` pra teste. Matriz inimigo × arma destaca a mais rápida.
- **Diálogos** (`dialogues.js`, só jogo digital): blob `doc.tools.dialogues = { speakers, conversations }`.
  Speaker: cor, expressões próprias [{id,name,color}], `codexId` opcional (nome vazio = nome da
  entrada). Conversa: título, gatilho, `codexIds` ("Sobre"), falas `line`/`choice`; fala tem
  `condition`/`effect` em flags booleanas ("a, !b"; aceita "e"/"não"); opção de escolha tem `effect` e
  `goto` (id de fala, 'end' ou '' = próxima). `analyze` indexa flags do projeto todo (avisa leitura
  positiva sem nenhuma definição, opção sem alvo, escolha sem opção); `simulate` roda com flags
  iniciais + escolhas feitas (guarda de 500 passos contra loop). Ambos expostos pra teste em Node.
- **Ferramentas como sub-lista do trilho** (v3.21; antes, sub-abas na página): cada ferramenta é um item recuado sob "Ferramentas"
  (`toolsSubMarkup` em app.js, `[data-tool-open]`, lista de `GDC.ui.tools.defsFor(tipo)`); Cartas, Diálogos e Quests sempre primeiro; uma
  ferramenta por vez, a aberta é lembrada por tipo de projeto em localStorage `gdc:activeTool:<tipo>` (clicar em "Ferramentas" reabre ela)
  e marcada no trilho (`markActiveTool`, via `onOpen` de tools.js); só a ativa é renderizada. No trilho só de ícones a sub-lista vem
  depois de um tracejado; no celular fica fora da barra inferior e aparece recuada na folha "Mais".
  v3.21.1: textos de interface revisados conforme a planilha de revisão (tom direto, uma ideia por frase): projetos, templates,
  descrições e ajudas das ferramentas, e o "Como funciona" de Kanban, Mural, Habilidades, Codex, Notas e Saúde. v3.21.2: a
  sub-lista recolhe pela seta ao lado de "Ferramentas" (`[data-tools-nav-toggle]`, como as seções da barra lateral do Claude;
  localStorage `gdc:toolsNavOpen`, aberta por padrão); recolhida, mostra só a ferramenta aberta (e nada fora da aba). No trilho
  só de ícones e no celular a seta não aparece e a lista fica sempre inteira. v3.22: o cabeçalho fixo mostra "Ferramentas — <ferramenta>"
  (`GDC.ui.header.setSubtitle`, chamado em `markActiveTool`); o texto do topo da página é o `intro` de cada ferramenta
  (`#gdc-tools-intro`; sem `intro`, o texto geral). Rodapé novo; 2ª rodada da planilha de textos (aberturas das abas, Codex
  vazio, GDC); exemplos de projeto próprio tirados da Direção de arte (placeholders genéricos); o "Como funciona" da Direção
  de arte virou páginas com ‹ › (`HELP_PAGES`, `.help-pager`).
- **Ferramentas**: XP Balancer, Loot Simulator, Economy Simulator, Combat Balance, Quest Designer,
  Designer de Cartas (editor de cartas estilo Canva com camadas, templates, export PNG/PDF/impressão),
  Diálogos, e para boardgame Calculadora de Probabilidade e Balanceador de Baralho.
- **Saúde**: painel de progresso do projeto — % do GDD preenchido, marcos do Kanban, recomendação do
  que trabalhar agora, aviso de backup desatualizado, aviso de imagens órfãs no IndexedDB, com bolinha
  de notificação na aba (`GDC.ui.health.refreshNotifyDot(doc)`). Cartão "Status do Codex": tipos com um
  seletor cujo rótulo contém "status" — barra por opção e lista "Em aberto" (opções que casam com
  `PENDING_STATUS_RE`: proposta, a definir, a criar, rascunho...), clicável para abrir a entrada.

## Mapas: pacote de terreno (arte do Renato)

- **Removido na v3.10.0** (pedido do Renato: ficar só com os padrões do app): os pacotes `js/terrainPack.js`
  (88 texturas `px-*`, 92 pincéis `bk-*`), `js/stampPack.js` (objetos `ob-*`) e a ferramenta "Pincel de
  carimbo". `normalizeAtlasMap` tira dos mapas os traços e carimbos com esses ids. O código de pacote em
  atlas.js (`PACK`, `PACK_TEX`, `PACK_BR`, `isDecal`) segue com listas vazias; os geradores continuam em
  `tools/` (`build_pack.py`, `build_stamps.py`) caso um pacote volte.
- Opacidade: `o` em traços (pincel, carimbo de pincel, balde, borracha) e carimbos. Traço com o<1 é
  desenhado inteiro numa camada e composto de uma vez (senão escurece onde se sobrepõe); ao vivo, idem
  (`liveLayer`). Balde: raster de classes codificado em R e G (até 144 terrenos) e pincéis de carimbo
  contam como limite.
- `DATA_REVISION` = 2 por causa disso.
- Desempenho (Renato usa um notebook modesto no trabalho): NÃO repintar todos os traços a cada quadro.
  Arrastar/zoom reaproveita o bitmap do terreno deslocado/escalado (`terrainXform`) e repinta só 140 ms
  depois que a vista para (`settleTimer`); antes de um traço começar, `syncTerrainCache` alinha o cache.
  Borda macia = 3 passadas concêntricas (nada de shadowBlur, caro demais por movimento). Texturas do
  pacote pré-carregadas ao serem escolhidas. Medido (CPU 4× mais lenta, sem GPU): arrastar 15 passos
  38,8 s → 0,9 s; pincel 40 passos 5,3 s → 2,8 s. Texturas: 512 px é o teto recomendado.

- Fundo dos mapas: `js/paperTexture.js` (`GDC.paperTexture`) — pergaminho em aquarela escolhido pelo
  Renato (768×512, emendado pra repetir, média `#fde4b0`). Cada estilo pinta a VARIAÇÃO da imagem
  (canal − média) sobre a própria cor: Pergaminho (Atlas) e Rascunho (Plantas) usam a cor média e
  saem idênticos à imagem; os escuros recebem o mesmo padrão de manchas. Ladrilho calculado 1× por cor
  (nada de blend por quadro). Preso ao mapa (Atlas: 1 px = 1 unidade; Plantas: 32 px = 1 célula).
- **Carta: mar e terra** (estilo `chart`, padrão de mapa de mundo novo; referência: Map Scribe, de
  Antahonist, cujo `map.js` foi estudado). Terrenos `land` (Terra), `sea` (Mar) e `meadow` (Campo) são o
  pergaminho tingido (`paper: true` em TERRAINS; padrão 1 px = 1 unidade, sem a 2ª passada anti-repetição).
  Todos os terrenos de cor (Areia, Rocha...) também são pergaminho tingido (os desenhos procedurais saíram);
  os 88 do pacote continuam. Modo Carta (`chartMode`: estilo chart ou algum traço `land`): a costa vive
  numa IMAGEM FIXA DO MAPA (`coastState`, ~1,5 Mpx, `rpx` unidades/px) como no Map Scribe — máscara
  (land − sea/borracha, borda macia) → limiar com ruído → distância euclidiana exata (Felzenszwalb,
  `edt2`, classes lidas DMAX além do retângulo) com desfoque 3×3 → terra (pergaminho `#efcf96` + sombra
  na beira), mar mais fundo, 4 linhas d'água interrompidas e tinta. Construída 1× (~200–250 ms, ao abrir
  ou desfazer: `coastKey` muda); arrastar/zoom só reposiciona (nada de recálculo); cada trecho de pincel
  Terra/Mar/borracha refaz só o retângulo em volta (`coastAddSegment` → 1×/quadro, ~10–20 ms), então a
  topografia aparece enquanto se pinta. Camadas de tela em cache (`chartMid`: tingimentos sem recorte e
  outros traços); `composeChart` junta terra → tingimentos recortados pela terra (também ao vivo) →
  outros → tinta. Pincéis de terreno em aquarela (`renderTintStroke`, nos dois modos): máscara de
  cobertura por traço em Float32 (blocos 128², só onde o pincel passa; raio da máscara 24–56 px conforme
  o zoom, `wcRm`), discos macios a cada 18% do raio, "Força" (`st.f`) = cobertura de cada disco.
  Moldagem (`wcShape`) com ruído fBm 256² ancorado ao mundo: borda irregular com transição gradual,
  fragmentos na faixa de transição, mancha leve no miolo (o material de baixo aparece um pouco). Textura
  do material: `assets/aquarela/*.webp` (ladrilhos contínuos feitos das manchas PNG do Renato, Moisan
  periódico+suave; Campo e terrenos sem textura usam o pergaminho tingido), com escala/giro/posição/
  opacidade sorteados por traço (`wcVar`, semente = id). Tamanho da textura por traço (`st.ts`, controle "Textura", padrão 0,4 = detalhes no tamanho de um mapa). Máscaras prontas num cache LRU (`wcCache`,
  teto 96 MB, independente de zoom/posição). Ao vivo (`startLiveTint`/`liveTintSeg`): o mapa é separado
  em embaixo/em cima/máscara da terra e cada quadro molda e recompõe só retângulos de até ~4 raios em
  volta do trecho novo (~1–3 ms); ao soltar a máscara vai pro cache e, na Carta, direto pra
  `chartMid.tint`. Pontos do mouse/Pencil via `getCoalescedEvents`, pintura 1×/quadro
  (`flushStrokePaint`). Reconstrução das camadas (zoom, desfazer) em etapas de ≤6 ms por quadro
  (`midJobStep`, canvases reserva trocados no fim) mostrando a imagem anterior; soltar Terra/Mar/
  borracha não refaz as camadas. Terra, Mar e borracha apagam as aquarelas de baixo com borda macia (`eraseTint`, discos gaussianos): textura pintada no mar não reaparece quando a terra chega, e Terra sobre um bioma volta ao chão padrão (é o jeito de apagar texturas). Campo (v3.16) tem duas camadas independentes: (1) textura-base `assets/campo/base_b.webp` (1024 px, gerada a partir da arte: ruído ladrilhável mapeado na paleta da textura + grão fino da arte, sem emendas nem elementos identificáveis), com os tons claro (`base_a`) e escuro (`base_c`) entrando em manchas por `wcDetile` (`WC_SRC`/`WC_ALT`); (2) decoração procedural `drawMeadowDeco` (tufos, flores, pedras, terra batida, arbustos em `assets/campo`, manifesto `DECO`): mundo em células de `DECO_CELL` = 384 unidades, semente por região (id do mapa + célula); fundo de tufos em grade com jitter aceito por ruído contínuo de mundo (`decoNoise`, sem emenda entre células) e 0–3 aglomerados por célula (canteiro de flores, grupo de pedras, terra batida com seixos); cada peça só aparece dentro da moldura do mapa e, na Carta, em terra firme (`decoGround`, distância à costa > 6; v3.16.1 — antes saíam pro mar e pra fora do mapa; o desenho também é recortado por `clipPaper`) e onde o Campo é o terreno visível (`meadowAt`: o traço/balde mais recente que cobre o ponto decide; caixas dos traços em `strokeBox`, refeitas quando o número de pontos muda); LOD por zoom em px CSS (nada abaixo de 15%, tudo a partir de 80%, por `rank` de cada peça); células prontas em cache LRU (`decoCells`, metade do teto de memória das aquarelas) por resolução (~1 px por px de tela, até 2×) e nível de LOD, com assinatura dos traços que tocam a célula — pintar só refaz as células tocadas; no máximo ~6 ms de células novas por quadro na tela (na exportação, tudo). As texturas de 1024 px são decodificadas no carregamento (`wcWarm`) pra não pesar na 1ª pincelada. v3.17: decoração mais densa (grade de 33 unidades, mais aglomerados), células-base de 256 unidades montadas em blocos de quadtree (de perto 1 bloco = 1 célula; afastando, 2×2, 4×4…, pra a tela ter ~20 imagens), e uma camada de tela própria (`decoLayer`) refeita só quando o terreno é refeito ou faltam blocos — durante arrasto e zoom ela só é deslocada/escalada, como o terreno. Regiões, caminhos, relevos, carimbos e rótulos são recortados pela moldura do mapa (`clipPaper` em `drawScene`). Ferramenta **Selecionar área** (`marquee`, tecla Q, ao lado da seta): retângulo seleciona carimbos e rótulos (pelo ponto) e regiões, caminhos e relevos (pelo centro da caixa) nas camadas visíveis e destravadas (`multi`); arrastar dentro da caixa move todos (um passo de desfazer), Delete apaga todos, Esc limpa; no iPad o dedo também usa essa ferramenta (não troca pra seta). v3.18: **Biblioteca de estampas** (`js/stampLibrary.js`, gerado; 432 desenhos em 8 temas × 3 categorias, `assets/estampas/<tema>/<categoria>/*.webp` recortados no contorno e limitados a 256 px — 46 MB de PNG viraram 8,7 MB — mais uma folha de miniaturas `miniaturas.webp` por categoria (sem "_" no começo: o GitHub Pages/Jekyll ignora esses arquivos — na v3.18.0 as miniaturas não apareciam no site), 6 colunas de 72 px, pra a janela da biblioteca abrir com uma requisição por categoria). O carimbo guarda `k = "e:<tema>/<categoria>/<arquivo>"` e, espelhado, `fx`/`fy` = 1 (DATA_REVISION 8; `k` até 80 caracteres). Janela da biblioteca (`openLibPicker`): abas por tema + Recentes e busca aproximada sem acento com **Fuse.js 7.0.0** (nome pesa 4, nome original em inglês 2, categoria/tema 1). Espelhar: botões ⇋/⇵ na barra do Carimbo (próximos carimbos) e no painel do carimbo, tecla F / Shift+F, "Espelhar aleatório", e na seleção em área (com ±10% de escala). Otimizações da colocação de imagens: imagens decodificadas no carregamento e desenhadas de um **mipmap** (`stampMip`, metades sucessivas até ≥ o tamanho na tela); **índice espacial RBush 3.0.1** dos carimbos (`stampIndex`, refeito quando `_sv` muda) pra desenhar só os que estão na tela e pro clique; acima de 60 carimbos, **camada de tela própria** (`stampLayer`) refeita com a vista parada e deslocada/escalada no arrasto e no zoom (o selecionado vai por cima; arrastando/girando, desenho direto). Com 1500 estampas, o 95º percentil dos quadros de arrasto/zoom caiu de ~60 para ~32 ms. Bibliotecas em `js/vendor/` (versões fixas, licenças MIT e Apache-2.0 junto), sem depender de CDN. Auditoria: rótulos mediam cada letra a cada quadro (agora larguras em cache por texto/fonte e rótulos fora da tela não são desenhados); o desfazer guardava até 60 cópias do mapa inteiro sem teto de memória (`trimHist`, ~48 MB por mapa). v3.18.1 (travamentos ao carimbar/selecionar/espelhar): as chaves das camadas de terreno (`contentKey`, `viewKey`, `midKey`, decoração) usavam o contador geral `_sv`, então qualquer mudança em carimbo, rótulo ou caminho refazia o terreno inteiro (100–600 ms em mapa cheio); agora usam `terrSig` (só traços, balde, peças hex, tamanho e estilo; memorizada por `_sv`), e `midKey` ignora os pontos do último traço (`terrSigNoPts`, as camadas da Carta acompanham Terra/Mar trecho a trecho). Rótulos viram imagem em cache (`labelBitmap`, por texto/estilo/cor/curva e nível de tamanho em 1/4 de oitava, LRU de 160). Imagens próprias (upload) e do pacote também usam mipmap e são decodificadas no carregamento. A camada da decoração não é pintada quando está vazia. Carimbo único volta pra seta com ele selecionado (com "Espalhar", continua no Carimbo). `draw()` mede o próprio tempo em `GDC.ui.atlas.drawMs` (testes). v3.19: carimbo › seta › carimbo — depois de um carimbo único a seta fica ativa com `returnTool = 'stamp'`; clicar no vazio, Esc ou apagar o carimbo volta pro Carimbo (trocar de ferramenta à mão cancela). Ordem das estampas (camadas) = ordem em `map.stamps` (o último fica por cima): `orderStamps` (frente, +1, −1, fundo) no painel do carimbo (com "N de M"), na seleção em área (mantém a ordem entre elas) e em Ctrl+[ / Ctrl+] (com Shift, até o fundo / a frente). Na camada de carimbos da tela o selecionado não é mais tirado da ordem: só a moldura e as alças vão por cima (`drawStamp(..., handlesOnly)`). Guerra › Exércitos e unidades: 8 imagens substituídas (catapulta/trabuco, cavaleiros pesados, exército real, arqueiros, coluna de infantaria, dragão vermelho, acampamento, patrulha), com contraste, saturação (croma) e temperatura (a*, b*) ajustados em Lab pra a imagem que cada uma substitui (brilho 70% até ela). v3.20: indicador "Carregando…" no topo do mapa (`#at-loading`, com um emoji de fantasia balançando — 🪄 🧙 🐉 🦄, sorteado a cada carregamento sem repetir o anterior): `trackImg` conta as imagens do mapa em andamento (texturas, tons do Campo, estampas, cordilheiras, decoração, imagens próprias) e `loadBusy` soma o trabalho em etapas (camadas da Carta em `midJobStep`, blocos da decoração); aparece após 150 ms e some quando tudo termina. Escolher um terreno já busca a textura (e, no Campo, os tons e as peças da decoração) — `preloadTerrain`. v3.20.2 (auditoria de travamento, mapa com 110 traços longos na Carta): (1) `eraseTint` punha, além dos discos espaçados, um disco em CADA ponto do traço (~20× demais) — agora `eachDab` mede o espaçamento no traço inteiro e a máscara de apagar de cada traço fica pronta em baixa resolução e em cache (`eraseMask`, ~R/12 unidades por px, LRU de 24 MB; mesma conta: discos com alfa 0,6 source-over = apagar um a um); trecho ao vivo continua com discos. (2) `wcDetile` usa ladrilhos já mascarados por material (`detileTile`: 2ª cópia da textura com o ruído embutido; tons do Campo k×k reduzidos pra manchas grandes; tom escuro como ruído colorido) — 2 preenchimentos direto no traço em vez de 6 + 2 cópias num rascunho (`scratchB`/`tintScrB` removidos). (3) A 1ª montagem da Carta com mais de 30 traços também vai em etapas (`firstBuild`, `midJobStep`), com o indicador de carregamento. (4) Ao ocultar a aba, `releaseCaches` solta camadas de tela da decoração/carimbos/ao vivo, blocos da decoração, máscaras de apagar, rótulos prontos e mipmaps (o Chrome hiberna os canvas de abas ocultas e descomprime tudo ao voltar). Resultado no mapa de teste: abrir 4,3 s de bloqueio → 94 ms; 1ª pincelada de Terra 1,4 s → sem tarefa longa; zoom/zoom out sem tarefas longas. v3.20.3: desfazer/refazer/apagar traços de Terra/Mar refaz só o retângulo deles na costa (`coastPatch`: compara a lista de traços de terra guardada em `cs.parts` com a atual; se só entraram ou saíram até 12 traços e a ordem dos outros é a mesma, limpa o retângulo da máscara, repinta na ordem os traços que passam por ele e recalcula distância/tinta por `processCoastDirty`; resultado igual ao da costa inteira; no mapa de teste 353 → 129 ms). Ao carregar, os traços são simplificados (`simplifyStrokePts` em data.js, Ramer–Douglas–Peucker como o simplify-js, tolerância max(0,4; 0,4% do tamanho do pincel)) ANTES do teto de 4000 pontos — que antes cortava a ponta de traços longos ao recarregar; no mapa de teste, 113 mil → 7 mil pontos e 1,32 → 0,09 MB salvos, com diferença só subpixel nas linhas d'água. Ondas do mar aberto (`waveAt`): tracinhos "~" finos e espaçados na tinta da costa, além da última linha d'água. Desempenho (auditoria v3.9.1): `coastAddSegment` usa a costa atual e atualiza a chave na hora (antes, a chave mudava a cada trecho e a costa do mapa inteiro era refeita por quadro); ao começar um traço que não é aquarela, as camadas da Carta só trocam de chave, e durante o traço (`draft.midSync`) a chave não é conferida a cada trecho (contava os pontos da borracha e dos pincéis do pacote e refazia todas as camadas por quadro); `flushCoast` recompõe só o retângulo refeito (`composeChart` com `clip`); `coastDistance` reaproveita buffers; a exportação PNG guarda e devolve as camadas da tela e solta os buffers grandes; na reconstrução, Terra/Mar/borracha só apagam aquarelas se já houver alguma antes; traços limitados a 4000 pontos, como no salvamento. Balde de Terra/Mar: apaga por baixo com a máscara do balde (`eraseFill`; antes virava "material erase" → Areia) e, na Carta, considera só a forma da terra (`computeFill` coastOnly). Máscara pronta de cada traço é gravada em blocos com putImageData direto no destino (`wcShapeData`): no Safari do iPad, reaproveitar um canvas de rascunho em vários drawImage seguidos fazia pinceladas longas saírem em retângulos fora de lugar. iPad (v3.10): sem zoom da página (viewport + `touch-action: pan-x pan-y` + gesturestart barrado em stylus.js); `GDC.stylus.attachCanvas` aceita `fingerTool()` (com a seta, o dedo seleciona/move), `undo()`/`redo()` (toque rápido com 2 dedos desfaz, 3 refaz); caminho desenhado com a Pencil continua na ferramenta Caminho. v3.11: com `tool()`/`setTool()` no adaptador, um dedo sozinho (com Pencil já vista) troca para a seta e a Pencil devolve a ferramenta anterior; se o dedo vira gesto de 2+ dedos, a troca é desfeita. O cânion procedural de teste (v3.12) foi removido na v3.14 (caminhos `canyon` somem ao carregar). v3.13: tipos Cordilheira (`range`, arte em assets/cordilheira/1) e Cordilheira verde (`range2`, assets/cordilheira/2): peças recortadas (main, fill, tip, inicio, fim, det, alt; manifesto `RANGE_SETS` com tamanhos) espalhadas pelo caminho (`rangeGeom`): espinha de principais (preenchimento nos 10% das pontas, 15% de trechos alternativos), flancos de preenchimento e detalhes no pé, ordenadas pela base (vista 3/4), sem espelhar (luz da arte vem da esquerda); v3.13.2: as peças ficam sempre de pé (a inclinação da v3.13.1 foi descartada); a continuidade vem da sobreposição em fileiras — espinha de principais, fileira de trás com picos menores e frente com preenchimento e detalhes (lado do traço voltado pra baixo da tela) — e do passo `stepFor` (elipse: largura na horizontal, faixa da base na vertical), que faz cada peça encostar na seguinte em qualquer direção; v3.14: ferramenta própria **Relevo** (`relief`, tecla M, entre Carimbo e Rótulo) — mesmo traço do Caminho (Pencil à mão livre ou mouse ponto a ponto), com tipos `RELIEF_KINDS` e controle de densidade (`ui.rangeDensity`; no relevo salvo, `pa.d` de 0,4 a 2, DATA_REVISION 7); o Caminho voltou a ter só rio, estrada, rota e fronteira. Transição com o terreno (assets/cordilheira/base, `RANGE_BASE`, comum aos dois conjuntos): manchas de grama por baixo de tudo (camada 0, 70% de opacidade), morros gramados no pé (camada 1) e vegetação solta na frente, atrás e nas pontas (na camada das montanhas, ordenada pela base). A densidade encurta os passos de todas as fileiras e aumenta a chance das peças soltas. Medição: `GDC.ui.atlas.lastReliefMs`. v3.15: manchas de grama da base reprocessadas (a borda creme clara vira transparência e o contorno recortado vira degradê; desenhadas a 90%). Texturas de aquarela sem repetição em grade (`wcDetile`, em `wcPrepare`): 2ª cópia da textura girada ~126° e em escala 1,23× entra só onde uma máscara de ruído suave e ladrilhável (`wcNoiseTile`, 256 px ≈ 2,6 ladrilhos da textura) deixa, e uma 2ª máscara ~2,4× maior escurece levemente manchas (marrom neutro, 15%); usa um canvas de rascunho próprio (`tintScrB`), sem putImageData. mesmo cache por caminho do cânion, resolução até 4×. Memória de canvas (teto do Safari no iPad): sem par reserva das camadas, buffers do traço ao vivo soltos ao terminar, buffers da exportação soltos, cache de máscaras 40 MB em tela de toque. Barra de opções: controles extras (opacidade, força, textura, giro) atrás de um ">" (`ui.moreOpts`, lembrado em `gdc:atlasMoreOpts`). Medições pros
  testes em `GDC.ui.atlas`: `paintMs`, `lastTerrainMs`, `lastCoastBuildMs`, `coastSegMs`. Distâncias em unidades do mundo × f (lado maior / 1600). `DATA_REVISION` 6 (rev. 5 `st.f`, rev. 6 `st.ts`; `normalizeAtlasMap` guarda os dois). Exemplo "Mapa de mundo" (`buildWorldExample`) no estilo Carta: continente por anéis de Terra num contorno irregular, lago/baía/enseada de Mar, biomas em aquarela, os 4 tipos de caminho. Export PNG: a imagem da
  costa é ampliada (fica um pouco macia em 8K).
- Caminhos do Atlas no estilo do Map Scribe (`strokePathKind`): Rio (azul com contorno escuro), Estrada
  (tracejado marrom), Rota (tracinhos vermelhos; id antigo `trail`) e Fronteira (traço-ponto). Tipos em
  botões lado a lado com prévia em SVG (`pathKindButtons`), na barra da ferramenta e no painel. Edição:
  com o caminho selecionado (seta), alças nos pontos (arrastar move; duplo clique apaga, mínimo 2) e
  bolinhas no meio dos trechos (arrastar cria ponto) — `pathHandleAt`, drag `ptmove`, desfazer normal.
  iPad: com Pencil/dedo a ferramenta Caminho desenha à mão num traço só (`draft.free`), simplificado ao
  soltar (Ramer–Douglas–Peucker, ~2 px de tela) e editável pelas mesmas alças; mouse segue ponto a ponto.
  Ao terminar um caminho a ferramenta volta pra seta, com ele selecionado.
- Grade cartesiana (`GDC.paperTexture.drawGrid`): na superfície, por baixo do conteúdo, linhas finas a
  cada unidade e fortes a cada 5, presas à origem do mundo; adapta ao zoom (fina < 10 px → unidade ×5;
  ≥ 250 px → ÷5, até `minUnit`) e cobre só o retângulo do mapa visível. Unidade: Mundo = quadrante/5
  (forte na divisa dos quadrantes), hexagonal = lado do hexágono, radial = R/20 (recortada no disco),
  Plantas = 1 célula (`minUnit` 1, liga/desliga com G). No Atlas segue a camada "Grade e rosa dos
  ventos" (esconder a camada tira a grade da tela e do PNG exportado).
- Carimbos: giro na barra (e "Giro aleatório"), alças na seleção como no Designer de Cartas (● em cima
  gira, Shift = 15°; ■ no canto escala), `[`/`]` giram 15°, Ctrl+D duplica, setas movem (Shift = 10×).
  O Designer é DOM/CSS e os mapas são canvas: o que se reaproveita é o padrão de interação (ângulo
  medido do norte, sentido horário), não o código.

## Cores (padrão único)

- `js/colorPicker.js` (`GDC.colorPicker`) é o seletor do app inteiro: quadrado S/V + matiz + HEX + conta-gotas
  + Recentes (globais em localStorage `gdc:recentColors`; o Designer de Cartas passa as do baralho) +
  Favoritas + Harmonia (só onde se montam combinações: Designer de Cartas e paletas da Arte —
  `[data-color-harmony]`). Um listener global de clique (captura) intercepta TODO `<input type="color">`
  (exceto `[data-native-color]` e os escondidos do Designer de Cartas), abre o seletor e devolve o valor
  no input disparando `input` (ao vivo) e `change` (ao fechar) — os módulos não mudaram. Se o módulo
  re-renderizar no meio, o input é reencontrado por um seletor montado dos seus data-*.
- Amostras sugeridas são quadradinhas (pedido do Renato); "cor personalizada" = quadrado arco-íris.
- Popover fica no body (z 220); menus com fechamento por clique fora precisam ignorar `.wp-color-popover`
  (feito no Mural).

## Backup, troca de máquina e versão do app

- Renato alterna entre vários computadores (trabalho, pessoal, o do Bruno) levando o "Backup completo"
  (doc + imagens/fontes em base64). Import SUBSTITUI o projeto aberto (não faz merge).
- `GDC.APP_VERSION` (data.js, exibida no rodapé e na tela de projetos): **suba a cada atualização
  enviada** — correção (3.0.x) para ajuste/conserto, menor (3.x.0) para recurso novo, maior para
  mudança grande. 3.0.0 = redesign no Bancada (as 1.x/2.x são o histórico antes do número existir).
- `GDC.DATA_REVISION` (data.js): **suba o número sempre que entrar um campo novo no documento.**
  SCHEMA_VERSION só muda com migração; campos aditivos não mudavam nada, e uma cópia antiga do app
  descartava em silêncio o que não conhecia. Todo save em localStorage e todo export gravam
  `appRevision` (exports também `exportedAt`; nome do arquivo leva data e hora).
  - Import de arquivo com `appRevision` maior: recusado (parseImportedJson).
  - Projeto salvo no navegador por revisão maior (`GDC.storedDocRevision`): abre SÓ LEITURA
    (`state.readOnly` — autosave e exports bloqueados, faixa vermelha). Cópias anteriores a essa
    proteção não têm a checagem.
- Import passa por `GDC.ui.backupImport` (backupImport.js): mostra arquivo x projeto local, alerta se
  o arquivo é mais antigo que a última alteração local (tolerância de 60 s por relógios diferentes),
  se não traz imagens ou se é de outro tipo; opções Substituir / Importar como novo projeto.
  A data local é `updatedAt` do índice de projetos (só muda quando o autosave grava; abrir não muda).
- Autosave tem debounce de 600 ms; `flushAutosave` grava na hora em pagehide/beforeunload/aba oculta.

## iPad e Apple Pencil

- Renato desenha no iPad 9 (Safari, 810×1080 em pé / 1080×810 deitado → trilho só de ícones; rodapé
  curto abaixo de 1100px). Alturas de tela usam `100dvh` (com `100vh` de reserva): no Safari do iPad o
  `100vh` inclui a barra de endereço e cortava o fim do Designer de Cartas e do trilho.
- Convenção dos apps de arte: **Pencil desenha, dedos navegam** (1 dedo arrasta o quadro, 2 dão zoom
  em pinça), palma ignorada. `js/stylus.js` (`GDC.stylus`): `seen()/markSeen()` lembram em localStorage
  `gdc:stylusSeen` que o aparelho tem Pencil — antes disso, um dedo ainda desenha (iPad sem caneta,
  notebook com tela touch). `attachCanvas(canvas, { panBy, zoomBy })` liga isso aos canvas de pointer
  events (Plantas de fase e Atlas), escutando na CAPTURA do pai do canvas (decide antes da ferramenta).
- Mural (eventos de toque): `touchstart` em captura no viewport decide desenhar/navegar; `touchType ===
  'stylus'` identifica a Pencil (o Safari dá isso; o Chromium não — o teste define no objeto Touch). O
  traço segue o toque pelo `identifier` (a palma pode ser `touches[0]`). Pressão: `Touch.force` vira `p`
  (0–1) em cada ponto do traço da CANETA (`DATA_REVISION` 3) e o traço é desenhado como contorno
  preenchido (`pressurePath`, 0,25×–1,75× da espessura base); no PDF vira polígono. Mouse e dedo não
  gravam `p` e mantêm o traço de espessura fixa.
- Arrastos que eram só de mouse (pan da Árvore, elementos/alças/camadas do Designer de Cartas, quadrado
  e faixa do seletor de cor) usam pointer events (`pointerup` + `pointercancel`). Áreas de desenho e
  arrasto têm `touch-action: none` e sem lupa/seleção do iOS (exceto o texto em edição na carta).
- Teste: toque/Pencil simulados no Chromium (`hasTouch`, TouchEvent com `touchType`/`force`, PointerEvent
  `pen`/`touch`). Sem pressão no Atlas por enquanto (traço do terreno tem tamanho fixo por traço).

## Google Drive (nuvem)

- `js/cloudDrive.js` (`GDC.cloud`, serviço) + `js/ui/cloudPanel.js` (painel, conflito, seção da tela de
  projetos) + `js/cloudConfig.js` (`GDC.GOOGLE_CLIENT_ID`; vazio = recurso desligado). Configuração
  no Google: `docs/google-drive.md`.
- Login pelo Google Identity Services, só o token (1 h, sem refresh: não há servidor), guardado no
  sessionStorage pra sobreviver ao reload da troca de projeto. Vencido = selo de aviso "Reconecte o Drive";
  `requestAccessToken` precisa ser chamado DENTRO de um clique (popup), por isso o script do Google
  é pré-carregado (`GDC.cloud.preload`). Não funciona via file:// (o Google exige origem http/https).
- Escopo `drive.file`: pasta "Waypoint" (appProperties wpKind=root) em Meu Drive; um arquivo por
  projeto (wpKind=project, wpProjectId = o MESMO id local, wpName); subpasta "midia" (wpKind=media,
  wpMediaId) com um JSON `{data,type,family}` por imagem/fonte — mídia não muda depois de criada,
  então sobe uma vez só. O conjunto de ids vem de `collectUsedImageIds`/`collectUsedFontIds`.
- Estado por projeto no localStorage `gdc:cloud:p:<id>` = `{ fileId, version, dirty, syncedAt }`;
  configurações em `gdc:cloud`. Conflito pelo `version` do Drive: remoto ≠ último sync e nada local
  pendente → baixa (automático) ; remoto ≠ e `dirty` → conflito, o usuário escolhe.
- Gancho no app: `scheduleAutosave`/`flushAutosave` chamam `GDC.cloud.noteLocalSave()` (marca
  `dirty` e agenda envio em 4 s). Depois de baixar do Drive, `reloadAfterPull` cancela o autosave e
  zera `state.loaded` antes do reload — senão o flush do pagehide regravaria o doc velho da memória.
- O selo de salvamento do cabeçalho virou botão (abre o painel) e combina local + nuvem
  (`header.setCloudStatus(status, syncedAt)`); avisos usam `--warn`, conflito usa `--bad`.
- Teste: Google falso via `page.route` (script do GIS + Drive em memória) simulando dois
  computadores (contextos separados): envio, mídia, download na tela de projetos, baixa automática,
  conflito nas duas escolhas, token vencido.

## Testes

Sem framework de teste formal — verificação via scripts Playwright ad-hoc (headless Chromium local,
servido por `python3 -m http.server`). O CDN não é acessível no ambiente de teste: as bibliotecas são
baixadas via `npm pack` (mesmas versões) e servidas com `page.route('https://cdn.jsdelivr.net/npm/**')`;
um segundo cenário aborta essas rotas pra validar o fallback offline. Renato pediu pra economizar
tokens com testes: rodar só o necessário (lógica fácil de quebrar sutilmente, ou renderização em
canvas/layout que não dá pra validar lendo código) e passar listas de teste manual pra ele no resto.
Antes de entregar: `node --check` em todo `.js` tocado e extrair o zip num diretório limpo. O zip que o
Renato manda pode trazer uma pasta `(OLD)` — ignorar e não incluir no zip de entrega.

Detalhe de timing pra testes: `AUTOSAVE_DELAY = 600ms` em `app.js` — qualquer teste que edita um campo
e recarrega a página em seguida precisa esperar mais que isso antes do reload. Semear projeto pra teste:
`GDC.createProject(nome, tipo)` + `GDC.setActiveProjectId(id)` + `GDC.saveDocumentToStorage(id, doc)` e
recarregar.

## Histórico de bugs relevantes

- **Dot de notificação da Saúde "não sumia"**: condição de corrida entre chamadas assíncronas de
  `GDC.imageStore.listAll()` — corrigido com contador de request id em `health.js`.
- **Backup completo sem mídia do Designer de Cartas**: a varredura de ids do backup era separada (e
  mais curta) que a da limpeza de órfãs e não enxergava `doc.tools.cardDesigner` nem capas do Kanban;
  unificado em `collectUsedImageIds`/`collectUsedFontIds`.
- **Abas do cabeçalho cortadas** depois que Mapas entrou (9 abas): `justify-content:center` com
  overflow escondia "GDC" atrás do botão Projetos sem permitir rolar até ele.
- **Codex lendo texto do GDC desatualizado**: o Codex guardava a referência a `doc.sections` do mount, e
  aplicar um template troca esse objeto — agora lê sempre de `gddDoc.sections` (o doc é passado no
  mount/reset).
