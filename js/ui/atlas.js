/* global GDC */
(function (global) {
  'use strict';

  var GDC = global.GDC = global.GDC || {};
  GDC.ui = GDC.ui || {};

  // ---------------------------------------------------------------------------------------------
  // Atlas — mapas de MUNDO (terreno pintado, carimbos, rótulos, regiões, caminhos, rosa dos ventos,
  // grade com coordenadas) e plantas RADIAIS (anéis divididos em setores + ramais radiais, ex.: o
  // cidade circular, base, estação), com as mesmas camadas por cima. Inspirado no fluxo do Inkarnate: pinta o terreno com
  // pincel texturizado, espalha carimbos, nomeia regiões. Tudo vetorial (traços, pontos) — o
  // documento continua JSON leve e o export redesenha em qualquer resolução.
  //
  // Dados: doc.atlas (normalizeAtlas em data.js). Mutação sempre via mutate() (desfazer por mapa).
  // Desempenho: o terreno é desenhado num canvas de cache do tamanho da tela e só refeito quando a
  // vista ou os traços mudam; durante a pintura, o segmento novo é desenhado direto no cache.
  // ---------------------------------------------------------------------------------------------

  // Todos os terrenos de cor usam o pergaminho dos mapas (js/paperTexture.js) tingido com a cor base,
  // no estilo do Map Scribe (os desenhos procedurais — pontos, rachaduras... — ficaram de fora).
  // Terra forma a massa de terra (a costa se desenha sozinha em volta — ver "Carta" abaixo); Mar
  // devolve o mar (lagos, baías); os demais, na Carta, são tingimentos de aquarela sobre a terra.
  var TERRAINS = [
    { id: 'land', label: 'Terra', base: '#efcf96', paper: true },
    { id: 'sea', label: 'Mar', base: '#c9dde0', paper: true },
    { id: 'meadow', label: 'Campo', base: '#97a336', paper: true, soft: true },
    { id: 'sand', label: 'Areia', base: '#d8bf8a', fleck: '#b89a62', kind: 'dots', paper: true },
    { id: 'rock', label: 'Rocha', base: '#8c8479', fleck: '#5f574d', kind: 'cracks', paper: true },
    { id: 'scorched', label: 'Terra queimada', base: '#5e4838', fleck: '#2f241b', kind: 'specks', paper: true },
    { id: 'grass', label: 'Vegetação', base: '#6b8f4e', fleck: '#4c6b36', kind: 'tufts', paper: true },
    { id: 'mutant', label: 'Vegetação mutante', base: '#6d7b3a', fleck: '#8b4fa8', kind: 'blobs', paper: true },
    { id: 'water', label: 'Água', base: '#4b86ad', fleck: '#8fc0de', kind: 'waves', paper: true, hidden: true }, // fora da barra (o Mar faz o papel); mantido pros mapas antigos
    { id: 'acid', label: 'Ácido / radiação', base: '#79c443', fleck: '#d4ff7a', kind: 'bubbles', paper: true },
    { id: 'ruins', label: 'Ruínas / asfalto', base: '#8e8a84', fleck: '#5c5955', kind: 'bricks', paper: true },
    { id: 'metal', label: 'Piso metálico', base: '#8f9aa5', fleck: '#6b7682', kind: 'plates', paper: true },
    { id: 'void', label: 'Espaço / vazio', base: '#121729', fleck: '#e2e8f0', kind: 'stars', paper: true },
  ];
  var TERRAIN_BY_ID = {};
  TERRAINS.forEach(function (t) { TERRAIN_BY_ID[t.id] = t; });

  // ---------- Pacote de terreno: REMOVIDO (v3.10). Os pacotes de texturas/pincéis/objetos (js/terrainPack.js,
  // js/stampPack.js, ~3 MB) saíram do app; o código abaixo segue com listas vazias (normalizeAtlasMap
  // tira dos mapas os traços e carimbos que os usavam). ----------
  // Texturas "px-*" pintam como as procedurais (padrão preso ao mundo); pincéis "bk-*" carimbam a
  // imagem ao longo do traço. Tudo em data: URI — imagem de arquivo local (file://) "suja" o canvas e
  // impediria o export em PNG.
  var PACK = GDC.TERRAIN_PACK || { textureCats: [], textures: [], brushes: [] };
  var PACK_TEX = {}, PACK_BR = {};
  PACK.textures.forEach(function (t) { PACK_TEX[t.id] = t; });
  PACK.brushes.forEach(function (b) { PACK_BR[b.id] = b; });
  // Carimbos de objetos em categorias próprias (js/stampPack.js) — mesmo motor dos carimbos do
  // pacote (giro, escala, opacidade), mas só aparecem na biblioteca do Carimbo, não no pincel.
  var OBJ = (GDC.STAMP_PACK && GDC.STAMP_PACK.items) || [];
  OBJ.forEach(function (o) { PACK_BR[o.id] = o; });
  // ---------- Biblioteca de estampas (js/stampLibrary.js, assets/estampas) ----------
  // k = "e:<tema>/<categoria>/<arquivo>". Imagens carregadas sob demanda e decodificadas no carregamento;
  // na tela cada estampa é desenhada a partir de uma versão reduzida (mipmap, potência de 2 ≥ tamanho
  // na tela), não da imagem inteira — reduzir 256 px pra 20 px a cada quadro custava e serrilhava.
  var LIB = GDC.STAMP_LIBRARY || { themes: [] }, LIB_ITEM = {}, LIB_LIST = [];
  LIB.themes.forEach(function (th) { th.cats.forEach(function (ct) { ct.items.forEach(function (x, i) {
    var k = 'e:' + th.id + '/' + ct.id + '/' + x[0];
    LIB_ITEM[k] = { k: k, name: x[1], w: x[2], h: x[3], theme: th, cat: ct, i: i, src: 'assets/estampas/' + th.id + '/' + ct.id + '/' + x[0] + '.webp' };
    LIB_LIST.push(LIB_ITEM[k]);
  }); }); });
  // ---------- Indicador de carregamento ----------
  // Conta as imagens do mapa em andamento (texturas, estampas, cordilheiras, decoração do Campo) e soma
  // o trabalho feito em etapas (camadas da Carta, blocos da decoração). Aparece depois de 150 ms (pra não
  // piscar em carregamento rápido) e some assim que tudo termina.
  var loadN = 0, loadBusy = false, loadEl = null, loadT = 0, LOAD_ICONS = ['🪄', '🧙', '🐉', '🦄']; // um sorteado a cada carregamento
  function trackImg(img) {
    loadN++; loadingUpdate();
    var done = function () { img.removeEventListener('load', done); img.removeEventListener('error', done); loadN = Math.max(0, loadN - 1); loadingUpdate(); };
    img.addEventListener('load', done); img.addEventListener('error', done);
    return img;
  }
  function loadingUpdate() {
    if (!loadEl || !loadEl.isConnected) loadEl = root && root.querySelector('#at-loading');
    if (!loadEl) return;
    var on = loadN > 0 || loadBusy;
    if (on && loadEl.hidden && !loadT) loadT = setTimeout(function () {
      loadT = 0;
      if (loadN > 0 || loadBusy) {
        var ic = loadEl.querySelector('.at-loading-spin'), pick = LOAD_ICONS[Math.floor(Math.random() * LOAD_ICONS.length)];
        if (ic && LOAD_ICONS.length > 1) while (pick === ic.textContent) pick = LOAD_ICONS[Math.floor(Math.random() * LOAD_ICONS.length)]; // não repete o anterior
        if (ic) ic.textContent = pick;
        loadEl.hidden = false;
      }
    }, 150);
    if (!on) { clearTimeout(loadT); loadT = 0; loadEl.hidden = true; }
    loadEl.setAttribute('data-n', loadN);
  }
  var libImgs = {}, stampVer = 0;
  function libImage(k) {
    var d = LIB_ITEM[k]; if (!d) return null;
    var e = libImgs[k];
    if (!e) {
      e = libImgs[k] = { img: new Image(), ok: false, mips: [] };
      e.img.onload = function () { if (typeof wcWarm === 'function') wcWarm(e.img); e.ok = true; stampVer++; requestDraw(); };
      trackImg(e.img); e.img.src = d.src;
    }
    return e.ok ? e : null;
  }
  /** Versão reduzida da imagem com o lado maior ≥ px (por metades sucessivas, nítida e sem serrilhado). */
  function stampMip(e, img, px) {
    var big = Math.max(img.width, img.height);
    if (px * 1.05 >= big / 2) return img; // perto do tamanho original: usa a imagem
    var lvl = 0, cur = big; while (cur / 2 >= px && lvl < 6) { cur /= 2; lvl++; }
    var mips = e.mips || (e.mips = []);
    for (var j = 1; j <= lvl; j++) if (!mips[j]) { // cada nível sai do anterior (metade), como um mipmap
      var src = j === 1 ? img : mips[j - 1], cv = document.createElement('canvas');
      cv.width = Math.max(1, Math.round(img.width / Math.pow(2, j))); cv.height = Math.max(1, Math.round(img.height / Math.pow(2, j)));
      var g = cv.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(src, 0, 0, cv.width, cv.height); mips[j] = cv;
    }
    return mips[lvl];
  }
  // Índice espacial (RBush, js/vendor) dos carimbos do mapa: recorte do que está na tela e clique/seleção
  // em área sem percorrer todos. Refeito quando o mapa muda (_sv) ou a lista de carimbos muda de tamanho.
  var stampTree = { key: '', tree: null };
  function stampHalf(st) { return STAMP_UNIT * st.s * 1.05; }
  function stampIndex(map) {
    if (typeof RBush !== 'function') return null;
    var key = map.id + '|' + (map._sv || 0) + '|' + map.stamps.length;
    if (stampTree.key !== key) {
      var t = new RBush(), items = map.stamps.map(function (st, i) { var r = stampHalf(st); return { minX: st.x - r, minY: st.y - r, maxX: st.x + r, maxY: st.y + r, i: i, st: st }; });
      t.load(items); stampTree = { key: key, tree: t };
    }
    return stampTree.tree;
  }
  var packImgs = {};
  function packImage(id) {
    var def = PACK_TEX[id] || PACK_BR[id];
    if (!def) return null;
    var e = packImgs[id];
    if (!e) {
      e = packImgs[id] = { img: new Image(), ok: false };
      e.img.onload = function () { e.ok = true; terrainKey = ''; if (typeof requestDraw === 'function') requestDraw(); };
      trackImg(e.img); e.img.src = def.src;
    }
    return e.ok ? e.img : null;
  }
  /** Carrega (e decodifica) a imagem assim que ela é escolhida, pra primeira pincelada não engasgar. */
  function preloadPack(id) {
    if (!id || !(PACK_TEX[id] || PACK_BR[id])) return;
    packImage(id);
    var e = packImgs[id];
    if (e && !e.ok && e.img.decode) e.img.decode().then(function () { if (!e.ok) { e.ok = true; terrainKey = ''; requestDraw(); } }).catch(function () { /* onload cuida */ });
  }
  /** Terreno procedural ou textura do pacote → { id, label, base } (base = cor média, usada na borda macia). */
  function terrainInfo(tid) {
    if (TERRAIN_BY_ID[tid]) return TERRAIN_BY_ID[tid];
    var p = PACK_TEX[tid];
    if (p) return { id: p.id, label: p.name, base: p.avg || '#888888', pack: true };
    return TERRAIN_BY_ID.sand; // id desconhecido (não deve acontecer: normalizeAtlasMap filtra)
  }
  function isTerrainId(tid) { return !!(TERRAIN_BY_ID[tid] || PACK_TEX[tid]); }
  function terrainThumb(tid) {
    if (PACK_TEX[tid]) return PACK_TEX[tid].src;
    var t = TERRAIN_BY_ID[tid] || TERRAIN_BY_ID.sand;
    if (thumbCache[t.id]) return thumbCache[t.id];
    var wi = wcImage(t.id);
    if (wi) {
      var tw = document.createElement('canvas'); tw.width = 96; tw.height = 96;
      tw.getContext('2d').drawImage(wi, 0, 0, 260, 260, 0, 0, 96, 96);
      return (thumbCache[t.id] = tw.toDataURL('image/jpeg', 0.85));
    }
    if (t.paper) {
      var pt = GDC.paperTexture && GDC.paperTexture.tile(t.base, 1, function () { delete thumbCache[t.id]; if (typeof renderOptbar === 'function') renderOptbar(); });
      if (!pt) return '';
      var th = document.createElement('canvas'); th.width = 96; th.height = 96;
      th.getContext('2d').drawImage(pt, 0, 0, 192, 192, 0, 0, 96, 96);
      return (thumbCache[t.id] = th.toDataURL());
    }
    if (!tiles[t.id]) tiles[t.id] = makeTile(t);
    return (thumbCache[t.id] = tiles[t.id].toDataURL()); // toDataURL é caro — a barra se redesenha a cada troca
  }
  var thumbCache = {};

  var STYLES = {
    wasteland: { label: 'Árido', paper: '#cdb98f', paper2: '#a8926a', ink: '#3a2c1f', fill: '#efe2c2', grid: 'rgba(58,44,31,.22)' },
    chart: { label: 'Carta: mar e terra', paper: '#c9dde0', paper2: '#a9c0c4', ink: '#3b2a1c', fill: '#fbefd2', grid: 'rgba(48,78,92,.2)' },
    parchment: { label: 'Pergaminho', paper: '#fde4b0', paper2: '#e3c58e', ink: '#4a3a26', fill: '#fbf5e4', grid: 'rgba(74,58,38,.2)' },
    blueprint: { label: 'Blueprint', grain: 0.6, paper: '#1d3b5c', paper2: '#16304c', ink: '#dbeafe', fill: '#2a5079', grid: 'rgba(219,234,254,.18)' },
    dark: { label: 'Escuro', paper: '#1b1d23', paper2: '#121418', ink: '#e5e7eb', fill: '#2a2d35', grid: 'rgba(229,231,235,.14)' },
  };

  var LABEL_STYLES = {
    region: { label: 'Região', font: "Georgia,'Times New Roman',serif", px: 64, weight: '700', upper: true, spacing: 0.35 },
    place: { label: 'Local', font: "Georgia,'Times New Roman',serif", px: 32, weight: '700', upper: false, spacing: 0.04 },
    small: { label: 'Detalhe', font: "system-ui,'Segoe UI',sans-serif", px: 20, weight: '500', upper: false, spacing: 0 },
  };
  // Caminhos no estilo do Map Scribe: rio (azul com contorno), estrada (tracejado marrom), rota
  // (tracinhos vermelhos) e fronteira (traço-ponto). `trail` guarda a rota (id antigo, mesmos dados).
  var PATH_KINDS = { river: 'Rio', road: 'Estrada', trail: 'Rota', border: 'Fronteira' };
  /** Desenha o traço de um caminho já com o caminho (path) montado no contexto. `u` = px por unidade
   *  base (cresce com o zoom, com piso pra continuar visível de longe). */
  function strokePathKind(c, kind, u) {
    c.setLineDash([]); c.lineCap = 'round'; c.lineJoin = 'round';
    if (kind === 'river') {
      c.strokeStyle = '#2b3a40'; c.lineWidth = 15 * u; c.stroke();
      c.strokeStyle = '#5b8ea6'; c.lineWidth = 10 * u; c.stroke();
      c.strokeStyle = 'rgba(160,200,214,.55)'; c.lineWidth = 3 * u; c.stroke();
    } else if (kind === 'trail') {
      c.strokeStyle = '#9b3a2e'; c.lineWidth = 4.5 * u; c.setLineDash([7 * u, 11 * u]); c.stroke();
    } else if (kind === 'range' || kind === 'range2') { // prévia; as montanhas entram ao soltar
      c.strokeStyle = kind === 'range' ? 'rgba(150,100,70,.55)' : 'rgba(120,130,70,.55)'; c.lineWidth = 60 * u; c.stroke();
    } else if (kind === 'border') {
      c.strokeStyle = '#8f4652'; c.lineWidth = 7 * u; c.setLineDash([24 * u, 13 * u, 0.1, 13 * u]); c.stroke();
    } else {
      c.strokeStyle = '#6b4a2b'; c.lineWidth = 6 * u; c.setLineDash([22 * u, 15 * u]); c.stroke();
    }
    c.setLineDash([]);
  }
  /** Prévia (SVG) do traço de cada tipo, pros botões lado a lado. */
  function pathKindSvg(kind) {
    var d = 'M3 12 C 12 4, 20 18, 29 9 S 42 6, 45 12';
    var st = {
      river: '<path d="' + d + '" stroke="#2b3a40" stroke-width="7" fill="none" stroke-linecap="round"/><path d="' + d + '" stroke="#5b8ea6" stroke-width="4.4" fill="none" stroke-linecap="round"/>',
      road: '<path d="' + d + '" stroke="#6b4a2b" stroke-width="3" fill="none" stroke-linecap="round" stroke-dasharray="7 5"/>',
      trail: '<path d="' + d + '" stroke="#9b3a2e" stroke-width="3" fill="none" stroke-linecap="round" stroke-dasharray="2.6 4"/>',
      range: '<path d="M2 17 L9 8 L13 12 L19 3 L26 13 L31 9 L37 15 L41 11 L46 17 Z" fill="#c99a78" stroke="#6e4a35" stroke-width="1.2" stroke-linejoin="round"/><path d="M17 5 L19 3 L21.5 7 L19 6 Z" fill="#fff"/>',
      range2: '<path d="M2 17 L9 8 L13 12 L19 3 L26 13 L31 9 L37 15 L41 11 L46 17 Z" fill="#a9a36c" stroke="#5c5a33" stroke-width="1.2" stroke-linejoin="round"/>',
      border: '<path d="' + d + '" stroke="#8f4652" stroke-width="3.4" fill="none" stroke-linecap="round" stroke-dasharray="8 5 0.1 5"/>',
    }[kind];
    return '<svg viewBox="0 0 48 20" width="48" height="20" aria-hidden="true">' + st + '</svg>';
  }
  /** Botões dos tipos de caminho lado a lado. attr = atributo de dado do botão; cur = tipo marcado. */
  function pathKindButtons(attr, cur, kinds) {
    kinds = kinds || PATH_KINDS;
    return '<span class="at-pathkinds" role="group" aria-label="Tipo">' + Object.keys(kinds).map(function (k) {
      return '<button type="button" class="at-pathkind' + (k === cur ? ' at-pathkind-on' : '') + '" ' + attr + '="' + k + '" aria-pressed="' + (k === cur) + '" title="' + kinds[k] + '">' + pathKindSvg(k) + '<span>' + kinds[k] + '</span></button>';
    }).join('') + '</span>';
  }

  var TOOLS = {
    select: { label: 'Selecionar e mover', icon: 'mouse-pointer-2', key: 'v', hint: 'Clique pra selecionar (carimbo, rótulo, região, caminho, rosa, setor) · arraste pra mover · Delete remove' },
    pan: { label: 'Mover a vista', icon: 'hand', key: 'h', hint: 'Arraste pra mover · roda do mouse aproxima · Espaço+arrastar funciona em qualquer ferramenta' },
    brush: { label: 'Pincel de terreno', icon: 'brush', key: 'b', hint: 'Pinte o terreno escolhido · traços novos cobrem os antigos' },
    eraser: { label: 'Borracha de terreno', icon: 'eraser', key: 'e', hint: 'Apaga só o terreno pintado (carimbos e textos ficam)' },
    stamp: { label: 'Carimbo', icon: 'stamp', key: 's', hint: 'Clique pra carimbar (depois vai pra seta, pra ajustar tamanho, giro e espelho) · com "Espalhar", arraste pra semear vários' },
    text: { label: 'Rótulo', icon: 'type', key: 't', hint: 'Clique e digite · Enter confirma · ajuste estilo e curva no painel' },
    region: { label: 'Região', icon: 'pentagon', key: 'r', hint: 'Clique ponto a ponto · duplo clique ou Enter fecha · Esc cancela' },
    marquee: { label: 'Selecionar área', icon: 'select-area', key: 'q', hint: 'Arraste um retângulo pra selecionar vários objetos (carimbos, rótulos, regiões, caminhos, relevos) · arraste a seleção pra mover · Delete apaga todos · Esc limpa' },
    relief: { label: 'Relevo', icon: 'mountain', key: 'm', hint: 'Desenhe o traço da cordilheira (Pencil ou mouse ponto a ponto) · as montanhas se montam sozinhas · ajuste a densidade na barra' },
    path: { label: 'Caminho', icon: 'route', key: 'p', hint: 'Mouse: clique ponto a ponto · duplo clique ou Enter termina · Esc cancela · iPad: desenhe com a Pencil' },
  };
  TOOLS.decal = { label: 'Pincel de carimbo', icon: 'spray-can', key: 'd', hint: 'Arraste pra carimbar a imagem ao longo do traço · cristas e margens seguem a direção em que você desenha' };
  TOOLS.tile = { label: 'Pintar peça', icon: 'paintbrush', key: 'b', hint: 'Clique ou arraste pra pintar hexágonos com a peça escolhida · ajuste o raio na barra' };
  TOOLS.fill = { label: 'Balde', icon: 'paint-bucket', key: 'g', hint: 'Preenche a área contígua de hexágonos iguais com a peça escolhida' };
  var TOOL_ORDER = ['select', 'marquee', 'pan', 'brush', 'fill', 'eraser', 'stamp', 'relief', 'text', 'region', 'path'];
  var HEX_TOOL_ORDER = ['select', 'marquee', 'pan', 'tile', 'fill', 'eraser', 'stamp', 'text', 'region', 'path'];
  function toolOrder() { var m = activeMap(); return m && m.kind === 'hex' ? HEX_TOOL_ORDER : TOOL_ORDER; }
  function toolHint(t) {
    var m = activeMap(), hex = m && m.kind === 'hex';
    if (t === 'eraser' && hex) return 'Apaga a peça dos hexágonos (carimbos e textos ficam)';
    if (t === 'fill' && !hex) return 'Preenche a área fechada com o terreno escolhido — vai até a borda de outro terreno ou do mapa';
    return TOOLS[t].hint;
  }
  // No mapa livre o G continua sendo "grade"; o balde fica no K.
  function keyOf(t) { var m = activeMap(); return (t === 'fill' && !(m && m.kind === 'hex')) ? 'k' : TOOLS[t].key; }
  var TOOL_LAYER = { brush: 'terrain', decal: 'terrain', eraser: 'terrain', tile: 'terrain', fill: 'terrain', stamp: 'stamps', text: 'labels', region: 'regions', path: 'paths', relief: 'paths' };
  var LAYER_LABELS = { terrain: 'Terreno', structure: 'Estrutura radial', regions: 'Regiões', paths: 'Caminhos', stamps: 'Carimbos', labels: 'Rótulos', decor: 'Grade e rosa dos ventos' };
  var SECTOR_COLORS = ['#f59e0b', '#10b981', '#8b5cf6', '#3b82f6', '#ec4899', '#14b8a6', '#f43f5e', '#84cc16', '#06b6d4', '#a855f7'];
  var STAMP_UNIT = 24; // unidades de mundo por "1" do desenho do carimbo (escala 1)
  var Z_MIN = 0.02, Z_MAX = 8;

  // ---------- Carimbos (desenhos vetoriais em [-1,1]) ----------
  // Cada função desenha com ctx já transladado/escalado; `ink` = traço, `fill` = preenchimento.
  function P(c, pts) { c.beginPath(); c.moveTo(pts[0], pts[1]); for (var i = 2; i < pts.length; i += 2) c.lineTo(pts[i], pts[i + 1]); }
  var STAMPS = {
    mountain: { label: 'Montanha', draw: function (c, ink, fill) {
      P(c, [-1, .8, -.25, -.85, .15, -.2, .4, -.55, 1, .8]); c.closePath(); c.fillStyle = fill; c.fill(); c.stroke();
      P(c, [-.25, -.85, -.1, -.3, -.35, .1, -.15, .5]); c.stroke(); } },
    hill: { label: 'Colina', draw: function (c, ink, fill) {
      c.beginPath(); c.moveTo(-1, .5); c.quadraticCurveTo(0, -.9, 1, .5); c.fillStyle = fill; c.fill(); c.stroke();
      c.beginPath(); c.moveTo(.1, -.15); c.quadraticCurveTo(.45, .05, .55, .35); c.stroke(); } },
    crater: { label: 'Cratera', draw: function (c, ink, fill) {
      c.beginPath(); c.ellipse(0, 0, 1, .62, 0, 0, Math.PI * 2); c.fillStyle = fill; c.fill(); c.stroke();
      c.beginPath(); c.ellipse(0, .08, .55, .32, 0, 0, Math.PI * 2); c.stroke();
      for (var a = 0; a < 12; a++) { var t = a / 12 * Math.PI * 2; c.beginPath(); c.moveTo(Math.cos(t) * 1.02, Math.sin(t) * .64); c.lineTo(Math.cos(t) * 1.22, Math.sin(t) * .8); c.stroke(); } } },
    rock: { label: 'Rocha', draw: function (c, ink, fill) {
      P(c, [-.9, .6, -.7, -.1, -.2, -.6, .5, -.45, .9, .2, .7, .65]); c.closePath(); c.fillStyle = fill; c.fill(); c.stroke();
      P(c, [-.2, -.6, -.05, .1, .7, .65]); c.stroke(); } },
    tree: { label: 'Árvore', draw: function (c, ink, fill) {
      P(c, [0, .95, 0, .2]); c.stroke(); c.beginPath(); c.arc(0, -.25, .62, 0, Math.PI * 2); c.fillStyle = fill; c.fill(); c.stroke(); } },
    pine: { label: 'Pinheiro', draw: function (c, ink, fill) {
      P(c, [0, -1, .6, .1, .3, .1, .75, .75, -.75, .75, -.3, .1, -.6, .1]); c.closePath(); c.fillStyle = fill; c.fill(); c.stroke(); P(c, [0, .75, 0, 1]); c.stroke(); } },
    deadtree: { label: 'Árvore morta', draw: function (c) {
      P(c, [0, 1, 0, -.4]); c.stroke(); P(c, [0, .2, -.55, -.35, -.75, -.3]); c.stroke(); P(c, [0, -.1, .5, -.7]); c.stroke(); P(c, [0, -.4, -.2, -.9]); c.stroke(); P(c, [.28, -.38, .55, -.32]); c.stroke(); } },
    ruin: { label: 'Ruína', draw: function (c, ink, fill) {
      P(c, [-.95, .8, -.95, -.4, -.6, -.6, -.55, -.1, -.2, -.2, -.15, .8]); c.closePath(); c.fillStyle = fill; c.fill(); c.stroke();
      P(c, [.15, .8, .15, -.75, .45, -.95, .5, -.3, .9, -.1, .9, .8]); c.closePath(); c.fill(); c.stroke();
      c.strokeRect(-.75, .1, .3, .3); c.strokeRect(.35, -.35, .3, .3); } },
    tower: { label: 'Torre', draw: function (c, ink, fill) {
      P(c, [-.35, .95, -.25, -.55, .25, -.55, .35, .95]); c.closePath(); c.fillStyle = fill; c.fill(); c.stroke();
      P(c, [-.5, -.55, 0, -1, .5, -.55]); c.closePath(); c.fill(); c.stroke(); c.strokeRect(-.1, -.25, .2, .3); } },
    building: { label: 'Prédio', draw: function (c, ink, fill) {
      c.fillStyle = fill; c.fillRect(-.7, -.7, 1.4, 1.6); c.strokeRect(-.7, -.7, 1.4, 1.6);
      for (var r = 0; r < 3; r++) for (var k = 0; k < 3; k++) c.strokeRect(-.5 + k * .38, -.5 + r * .42, .2, .22); } },
    city: { label: 'Cidade / vila', draw: function (c, ink, fill) {
      c.fillStyle = fill;
      [[-.95, -.1, .55, .9], [-.35, -.6, .5, 1.4], [.2, -.25, .7, 1.05], [-.6, .35, .5, .45]].forEach(function (b) { c.fillRect(b[0], b[1], b[2], b[3]); c.strokeRect(b[0], b[1], b[2], b[3]); }); } },
    dome: { label: 'Cúpula', draw: function (c, ink, fill) {
      c.beginPath(); c.arc(0, .55, .95, Math.PI, 0); c.closePath(); c.fillStyle = fill; c.fill(); c.stroke();
      c.beginPath(); c.arc(0, .55, .6, Math.PI, 0); c.stroke(); P(c, [0, -.4, 0, .55]); c.stroke(); P(c, [-.67, -.12, .67, -.12]); c.stroke(); } },
    bunker: { label: 'Bunker / porta', draw: function (c, ink, fill) {
      P(c, [-1, .7, -.8, -.2, .8, -.2, 1, .7]); c.closePath(); c.fillStyle = fill; c.fill(); c.stroke();
      c.beginPath(); c.arc(0, .7, .38, Math.PI, 0); c.stroke(); P(c, [-.38, .7, .38, .7]); c.stroke(); } },
    cave: { label: 'Caverna', draw: function (c, ink, fill) {
      P(c, [-1, .7, -.6, -.5, .1, -.8, .8, -.3, 1, .7]); c.closePath(); c.fillStyle = fill; c.fill(); c.stroke();
      c.beginPath(); c.moveTo(-.4, .7); c.quadraticCurveTo(0, -.3, .4, .7); c.closePath(); c.fillStyle = ink; c.fill(); } },
    camp: { label: 'Acampamento', draw: function (c, ink, fill) {
      P(c, [-.9, .8, 0, -.7, .9, .8]); c.closePath(); c.fillStyle = fill; c.fill(); c.stroke(); P(c, [0, -.7, -.15, .8]); c.stroke(); P(c, [0, -.7, .2, -1]); c.stroke(); } },
    antenna: { label: 'Antena', draw: function (c) {
      P(c, [-.4, 1, 0, -.6, .4, 1]); c.stroke(); P(c, [-.25, .4, .25, .4]); c.stroke(); P(c, [-.15, 0, .15, 0]); c.stroke();
      [.35, .6].forEach(function (r) { c.beginPath(); c.arc(0, -.6, r, -2.4, -.75); c.stroke(); }); } },
    ship: { label: 'Nave', draw: function (c, ink, fill) {
      c.beginPath(); c.moveTo(0, -1); c.quadraticCurveTo(.45, -.4, .35, .55); c.lineTo(-.35, .55); c.quadraticCurveTo(-.45, -.4, 0, -1); c.fillStyle = fill; c.fill(); c.stroke();
      P(c, [-.35, .2, -.7, .8, -.3, .6]); c.stroke(); P(c, [.35, .2, .7, .8, .3, .6]); c.stroke(); c.beginPath(); c.arc(0, -.25, .15, 0, Math.PI * 2); c.stroke(); } },
    fungus: { label: 'Fungos', draw: function (c, ink, fill) {
      [[-.45, .2, .45], [.35, -.1, .55], [0, .55, .32]].forEach(function (m) {
        P(c, [m[0], m[1], m[0], m[1] + m[2]]); c.stroke();
        c.beginPath(); c.arc(m[0], m[1], m[2] * .75, Math.PI, 0); c.closePath(); c.fillStyle = fill; c.fill(); c.stroke(); }); } },
    danger: { label: 'Radiação / perigo', draw: function (c, ink, fill) {
      c.beginPath(); c.arc(0, 0, .95, 0, Math.PI * 2); c.fillStyle = fill; c.fill(); c.stroke();
      c.fillStyle = ink;
      for (var k = 0; k < 3; k++) { var a0 = -Math.PI / 2 + k * Math.PI * 2 / 3 - .5; c.beginPath(); c.arc(0, 0, .78, a0, a0 + 1); c.arc(0, 0, .25, a0 + 1, a0, true); c.closePath(); c.fill(); }
      c.beginPath(); c.arc(0, 0, .14, 0, Math.PI * 2); c.fill(); } },
    poi: { label: 'Ponto de interesse', draw: function (c, ink, fill) {
      c.beginPath();
      for (var k = 0; k < 10; k++) { var r = k % 2 ? .42 : 1, a = -Math.PI / 2 + k * Math.PI / 5; c.lineTo(Math.cos(a) * r, Math.sin(a) * r); }
      c.closePath(); c.fillStyle = fill; c.fill(); c.stroke(); } },
  };
  var STAMP_ORDER = Object.keys(STAMPS);

  // ---------- Estado ----------
  var root, atlas, onChange, projectType;
  var stageEl, canvas, ctx, wrapEl, textInput, statusEl, optbarEl;
  var dpr = 1, view = { x: 0, y: 0, z: 0.3 };
  var ui = { tool: 'brush', terrain: 'land', brush: 120, stamp: 'mountain', stampScale: 2, scatter: false, labelStyle: 'place', pathKind: 'road', rangeKind: 'range', rangeDensity: 1, regionColor: '#dc2626', panelOpen: true, exportW: 4096, tileId: null, tileRadius: 1, decal: (PACK.brushes[0] || {}).id || null, opacity: 1, flow: 0.5, texScale: 0.4, moreOpts: (function () { try { return localStorage.getItem('gdc:atlasMoreOpts') === '1'; } catch (e) { return false; } })(), stampOpacity: 1, stampRot: 0, stampRandRot: false, stampFx: false, stampFy: false, stampRandFlip: false, recentLib: [], libTheme: null, recentTex: [], recentDecal: [] };
  var firstBuild = null;
  var decoLayer = null, decoLayerKey = '', decoPending = false, decoView = null, decoHas = false;
  var stampLayer = null, stampLayerKey = '', stampContent = '', stampView = null;
  var multi = []; // seleção em área: [{ type, id }] de carimbos, rótulos, regiões e caminhos
  var selected = null; // { type: 'stamp'|'label'|'region'|'path'|'compass'|'sector', id, ring, sector }
  var draft = null; // { type: 'stroke'|'region'|'path', pts: [] , item }
  var drag = null, spaceDown = false, history = {}, textEdit = null;
  var terrainCache = null, terrainKey = '', drawQueued = false, needsFit = false;
  var imgCache = {};
  var patternCache = typeof WeakMap !== 'undefined' ? new WeakMap() : null;

  function escapeHtml(s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function clamp(n, a, b) { return Math.max(a, Math.min(b, n)); }
  function mid(p) { return GDC.makeId(p); }

  // Visão: 'free' = mapas de mundo e plantas radiais; 'hex' = tilesets hexagonais. Os dois vivem no
  // mesmo doc.atlas; a visão só filtra a lista (e o mapa ativo cai pro 1º da visão).
  var mode = 'free';
  function inMode(m) { return mode === 'hex' ? m.kind === 'hex' : m.kind !== 'hex'; }
  function modeMaps() { return atlas ? atlas.maps.filter(inMode) : []; }
  function activeMap() {
    if (!atlas) return null;
    var a = atlas.maps.filter(function (m) { return m.id === atlas.activeId; })[0];
    return (a && inMode(a)) ? a : (modeMaps()[0] || null);
  }

  // ---------- Texturas procedurais ----------
  function rng(seed) { var s = seed % 2147483647; if (s <= 0) s += 2147483646; return function () { s = s * 16807 % 2147483647; return (s - 1) / 2147483646; }; }
  function hashStr(t) { var h = 7; for (var i = 0; i < t.length; i++) h = (h * 31 + t.charCodeAt(i)) % 1000003; return h + 1; }

  function lum(hex) { var n = parseInt(hex.slice(1), 16); return (0.299 * (n >> 16) + 0.587 * (n >> 8 & 255) + 0.114 * (n & 255)) / 255; }
  function makeTile(t, variant) {
    var N = 256, cv = document.createElement('canvas'); cv.width = N; cv.height = N;
    var c = cv.getContext('2d'), r = rng(hashStr(t.id + (variant || '')));
    // Tudo é desenhado "dando a volta" nas bordas (9 deslocamentos), senão o que cruza a borda é
    // cortado e o ladrilho mostra emendas retas ao repetir.
    var wrap = function (x, y, rad, fn) {
      for (var ox = -N; ox <= N; ox += N) for (var oy = -N; oy <= N; oy += N) {
        if (x + ox + rad < 0 || x + ox - rad > N || y + oy + rad < 0 || y + oy - rad > N) continue;
        fn(x + ox, y + oy);
      }
    };
    c.fillStyle = t.base; c.fillRect(0, 0, N, N);
    // ruído de base: manchas MACIAS (gradiente radial). Em base escura o claro pesa muito mais
    // (contraste relativo), então a intensidade escala com a luminância — senão vira "bolhas".
    var L = lum(t.base), lightA = 0.25 + 0.75 * L, darkA = 0.5 + 0.5 * L;
    for (var i = 0; i < 70; i++) {
      var bx = r() * N, by = r() * N, br = 10 + r() * 34, light = r() > 0.5, a = (0.03 + r() * 0.045) * (light ? lightA : darkA);
      wrap(bx, by, br, function (x, y) {
        var g = c.createRadialGradient(x, y, 0, x, y, br);
        g.addColorStop(0, light ? 'rgba(255,255,255,' + a + ')' : 'rgba(0,0,0,' + a + ')');
        g.addColorStop(1, light ? 'rgba(255,255,255,0)' : 'rgba(0,0,0,0)');
        c.fillStyle = g; c.fillRect(x - br, y - br, br * 2, br * 2);
      });
    }
    c.globalAlpha = 1; c.fillStyle = t.fleck; c.strokeStyle = t.fleck; c.lineWidth = 1.2;
    var k, x, y, s, w;
    var dot = function (px, py, sz, al) { c.globalAlpha = al; wrap(px, py, sz, function (X, Y) { c.fillRect(X, Y, sz, sz); }); };
    var disc = function (px, py, rad, al, stroke) { c.globalAlpha = al; wrap(px, py, rad + 1, function (X, Y) { c.beginPath(); c.arc(X, Y, rad, 0, 7); if (stroke) c.stroke(); else c.fill(); }); };
    var poly = function (pts, al) { var mx = pts[0], my = pts[1], ext = 0; for (var q = 2; q < pts.length; q += 2) ext = Math.max(ext, Math.abs(pts[q] - mx), Math.abs(pts[q + 1] - my)); c.globalAlpha = al; wrap(mx, my, ext + 2, function (X, Y) { c.beginPath(); c.moveTo(X, Y); for (var q = 2; q < pts.length; q += 2) c.lineTo(pts[q] - mx + X, pts[q + 1] - my + Y); c.stroke(); }); };
    switch (t.kind) {
      case 'dots': for (k = 0; k < 560; k++) dot(r() * N, r() * N, 1.4, .5 + r() * .5); break;
      case 'specks': for (k = 0; k < 360; k++) { x = r() * N; y = r() * N; disc(x, y, .6 + r() * 1.8, .4 + r() * .5); } break;
      case 'cracks': for (k = 0; k < 30; k++) { x = r() * N; y = r() * N; var pc = [x, y]; for (s = 0; s < 4; s++) { x += (r() - .5) * 26; y += (r() - .5) * 26; pc.push(x, y); } poly(pc, .75); } break;
      case 'tufts': for (k = 0; k < 160; k++) { x = r() * N; y = r() * N; poly([x - 2, y + 2, x, y - 3, x + 2, y + 2], .8); } break;
      case 'blobs': for (k = 0; k < 88; k++) { x = r() * N; y = r() * N; disc(x, y, 1.5 + r() * 3.5, .55); } break;
      case 'waves': c.globalAlpha = .7; for (k = 0; k < 56; k++) {
        x = r() * N; y = r() * N;
        (function (x0, y0) { wrap(x0 + 10, y0, 12, function (X, Y) { var sx = X - 10; c.beginPath(); c.moveTo(sx, Y); c.quadraticCurveTo(sx + 5, Y - 4, sx + 10, Y); c.quadraticCurveTo(sx + 15, Y + 4, sx + 20, Y); c.stroke(); }); })(x, y);
      } break;
      case 'bubbles': for (k = 0; k < 120; k++) { x = r() * N; y = r() * N; disc(x, y, 1 + r() * 3, .5 + r() * .5, true); } break;
      case 'bricks': c.globalAlpha = .55; for (y = 0; y < N; y += 16) { c.beginPath(); c.moveTo(0, y); c.lineTo(N, y); c.stroke(); for (x = (y / 16) % 2 ? 0 : 16; x < N; x += 32) { c.beginPath(); c.moveTo(x, y); c.lineTo(x, y + 16); c.stroke(); } } break;
      case 'plates': c.globalAlpha = .6; for (y = 0; y <= N; y += 32) { c.beginPath(); c.moveTo(0, y); c.lineTo(N, y); c.stroke(); c.beginPath(); c.moveTo(y, 0); c.lineTo(y, N); c.stroke(); } for (k = 0; k < 64; k++) { c.fillRect((k % 8) * 32 + 4, Math.floor(k / 8) * 32 + 4, 1.5, 1.5); } break;
      case 'stars': for (k = 0; k < 240; k++) { w = r() > .9 ? 2 : 1; dot(r() * N, r() * N, w, .3 + r() * .7); } break;
    }
    c.globalAlpha = 1;
    return cv;
  }
  var tiles = {};
  /** `variant` 'b' = um segundo ladrilho (outra semente) usado na 2ª passada anti-repetição. */
  function patternFor(c, tid, variant) {
    var per = patternCache ? patternCache.get(c) : null;
    if (!per) { per = {}; if (patternCache) patternCache.set(c, per); }
    var key = tid + (variant || '');
    if (!per[key]) {
      if (PACK_TEX[tid]) {
        var img = packImage(tid);
        if (!img) return null; // ainda carregando: quem chama usa a cor média; o onload redesenha
        per[key] = c.createPattern(img, 'repeat');
        return per[key];
      }
      var t = TERRAIN_BY_ID[tid] || TERRAIN_BY_ID.sand;
      var wi = wcImage(t.id);
      if (wi) { per[key] = c.createPattern(wi, 'repeat'); return per[key]; } // textura de aquarela do material
      if (t.paper) {
        // pergaminho tingido: não guarda no cache enquanto a imagem carrega (volta a cor média)
        var pt = GDC.paperTexture && GDC.paperTexture.tile(t.base, 1, function () { if (patternCache) patternCache = new WeakMap(); terrainKey = ''; requestDraw(); });
        if (!pt) return null;
        per[key] = c.createPattern(pt, 'repeat');
        return per[key];
      }
      if (!tiles[key]) tiles[key] = makeTile(t, variant);
      per[key] = c.createPattern(tiles[key], 'repeat');
    }
    return per[key];
  }

  // ---------- Geometria ----------
  function toScreen(x, y, v) { return [(x - v.x) * v.z, (y - v.y) * v.z]; }
  function distToSeg(px, py, ax, ay, bx, by) {
    var dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy;
    var t = l ? clamp(((px - ax) * dx + (py - ay) * dy) / l, 0, 1) : 0;
    return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
  }
  function pointInPoly(x, y, pts) {
    var inside = false;
    for (var i = 0, j = pts.length - 2; i < pts.length; j = i, i += 2) {
      var xi = pts[i], yi = pts[i + 1], xj = pts[j], yj = pts[j + 1];
      if (((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / (yj - yi) + xi)) inside = !inside;
    }
    return inside;
  }
  function centroid(pts) {
    var x = 0, y = 0, n = pts.length / 2;
    for (var i = 0; i < pts.length; i += 2) { x += pts[i]; y += pts[i + 1]; }
    return [x / n, y / n];
  }
  // ---------- Tileset hexagonal (kind 'hex') ----------
  // pointy = vértice pra cima, linhas ímpares deslocadas meia largura ("odd-r");
  // flat = lado pra cima, colunas ímpares deslocadas meia altura ("odd-q"). size = lado a lado.
  function hg(hx) {
    var s = hx.size, k = 2 / Math.sqrt(3);
    return hx.orient === 'flat' ? { w: s * k, h: s, flat: true } : { w: s, h: s * k, flat: false };
  }
  function hc(hx, c, r) {
    var g = hg(hx);
    return g.flat ? [c * g.w * 0.75 + g.w / 2, r * g.h + (c % 2 ? g.h : g.h / 2)]
      : [c * g.w + (r % 2 ? g.w : g.w / 2), r * g.h * 0.75 + g.h / 2];
  }
  function hCorners(hx, c, r) {
    var g = hg(hx), ce = hc(hx, c, r), out = [], rad = (g.flat ? g.w : g.h) / 2;
    for (var k = 0; k < 6; k++) { var a = Math.PI / 180 * (g.flat ? 60 * k : 60 * k - 30); out.push(ce[0] + rad * Math.cos(a), ce[1] + rad * Math.sin(a)); }
    return out;
  }
  function hBounds(hx) {
    var g = hg(hx);
    return g.flat ? { w: (hx.cols - 1) * g.w * 0.75 + g.w, h: hx.rows * g.h + (hx.cols > 1 ? g.h / 2 : 0) }
      : { w: hx.cols * g.w + (hx.rows > 1 ? g.w / 2 : 0), h: (hx.rows - 1) * g.h * 0.75 + g.h };
  }
  /** Hexágono do mapa sob (x,y) — centro mais próximo entre os vizinhos da estimativa; null fora da malha. */
  function hAt(hx, x, y) {
    var g = hg(hx), best = null, i, c, r, ce, d;
    if (g.flat) {
      var c0 = Math.round((x - g.w / 2) / (g.w * 0.75));
      for (c = c0 - 1; c <= c0 + 1; c++) { if (c < 0 || c >= hx.cols) continue; r = Math.round((y - (c % 2 ? g.h : g.h / 2)) / g.h); for (i = r - 1; i <= r + 1; i++) { if (i < 0 || i >= hx.rows) continue; ce = hc(hx, c, i); d = Math.hypot(x - ce[0], y - ce[1]); if (!best || d < best.d) best = { c: c, r: i, d: d }; } }
    } else {
      var r0 = Math.round((y - g.h / 2) / (g.h * 0.75));
      for (r = r0 - 1; r <= r0 + 1; r++) { if (r < 0 || r >= hx.rows) continue; c = Math.round((x - (r % 2 ? g.w : g.w / 2)) / g.w); for (i = c - 1; i <= c + 1; i++) { if (i < 0 || i >= hx.cols) continue; ce = hc(hx, i, r); d = Math.hypot(x - ce[0], y - ce[1]); if (!best || d < best.d) best = { c: i, r: r, d: d }; } }
    }
    // fora da malha: mais longe do centro que o "raio" do hexágono
    if (!best || best.d > Math.max(g.w, g.h) / 2) return null;
    return { c: best.c, r: best.r, key: best.c + ',' + best.r };
  }
  function cube(hx, c, r) {
    if (hx.orient === 'flat') { var z = r - (c - (c & 1)) / 2; return [c, -c - z, z]; }
    var x = c - (r - (r & 1)) / 2; return [x, -x - r, r];
  }
  function hDist(hx, a, b) { var A = cube(hx, a[0], a[1]), B = cube(hx, b[0], b[1]); return Math.max(Math.abs(A[0] - B[0]), Math.abs(A[1] - B[1]), Math.abs(A[2] - B[2])); }
  /** Hexágonos da malha a até `rad` passos de (c,r). */
  function hArea(hx, c, r, rad) {
    var out = [];
    for (var j = r - rad - 1; j <= r + rad + 1; j++) for (var i = c - rad - 1; i <= c + rad + 1; i++) {
      if (i < 0 || j < 0 || i >= hx.cols || j >= hx.rows) continue;
      if (hDist(hx, [c, r], [i, j]) <= rad) out.push(i + ',' + j);
    }
    return out;
  }
  function hFlood(hx, c, r, limit) {
    var key0 = c + ',' + r, target = hx.tiles[key0] || null, seen = {}, q = [[c, r]], out = [];
    seen[key0] = true;
    while (q.length && out.length < (limit || 40000)) {
      var cur = q.shift(); out.push(cur[0] + ',' + cur[1]);
      hArea(hx, cur[0], cur[1], 1).forEach(function (k) {
        if (seen[k]) return; seen[k] = true;
        if ((hx.tiles[k] || null) === target) { var p = k.split(','); q.push([Number(p[0]), Number(p[1])]); }
      });
    }
    return out;
  }
  function tileById(map, id) { return (map.tileset || []).filter(function (t) { return t.id === id; })[0] || null; }

  /** Bounds do conteúdo "papel" do mapa (o que o export cobre). */
  function mapBounds(map) {
    if (map.kind === 'hex') { var hb = hBounds(map.hex); return { x: 0, y: 0, w: hb.w, h: hb.h }; }
    if (map.kind === 'radial') { var R = map.radial.R * 1.12; return { x: -R, y: -R, w: R * 2, h: R * 2 }; }
    return { x: 0, y: 0, w: map.width, h: map.height };
  }
  /** Coluna em letras (A..Z, AA..) e linha em números. */
  function colName(i) { var s = ''; i++; while (i > 0) { var m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; }
  // Grade hexagonal "pointy-top" com linhas ímpares deslocadas meia célula (offset "odd-r"):
  // `cell` = largura do hexágono (de lado a lado); altura = cell·2/√3; linhas a cada 3/4 da altura.
  function hexDims(cell) { var h = cell * 2 / Math.sqrt(3); return { w: cell, h: h, dy: h * 0.75 }; }
  function hexCenter(cell, col, row) { var d = hexDims(cell); return [col * d.w + (row % 2 ? d.w : d.w / 2), row * d.dy + d.h / 2]; }
  /** Hexágono cujo centro é o mais próximo de (x,y) — testa as linhas vizinhas da estimativa. */
  function hexAt(cell, x, y) {
    var d = hexDims(cell), r0 = Math.round((y - d.h / 2) / d.dy), best = null;
    for (var r = r0 - 1; r <= r0 + 1; r++) {
      if (r < 0) continue;
      var c = Math.round((x - (r % 2 ? d.w : d.w / 2)) / d.w);
      if (c < 0) continue;
      var ce = hexCenter(cell, c, r), dist = Math.hypot(x - ce[0], y - ce[1]);
      if (!best || dist < best.d) best = { col: c, row: r, d: dist };
    }
    return best;
  }
  function cellName(map, x, y) {
    if (!map || map.kind !== 'world' || x < 0 || y < 0 || x >= map.width || y >= map.height) return '';
    if (map.grid.shape === 'hex') { var hx = hexAt(map.grid.cell, x, y); return hx ? colName(hx.col) + (hx.row + 1) : ''; }
    return colName(Math.floor(x / map.grid.cell)) + (Math.floor(y / map.grid.cell) + 1);
  }
  /** Ângulo em graus a partir do norte, sentido horário. */
  function polarOf(x, y) { return { r: Math.hypot(x, y), a: (Math.atan2(x, -y) * 180 / Math.PI + 360) % 360 }; }
  function sectorAt(map, x, y) {
    if (map.kind !== 'radial') return null;
    var pol = polarOf(x, y), rr = pol.r / map.radial.R, hit = null;
    map.radial.rings.forEach(function (ring, ri) {
      if (rr >= ring.r0 && rr < ring.r1) {
        var span = 360 / ring.sectors;
        var k = Math.floor((((pol.a - ring.offset) % 360) + 360) % 360 / span);
        hit = { ring: ri, sector: Math.min(ring.sectors - 1, k) };
      }
    });
    return hit;
  }

  // ---------- Desenho ----------
  function drawPathPts(c, pts, smooth) {
    c.beginPath(); c.moveTo(pts[0], pts[1]);
    if (!smooth || pts.length < 6) { for (var i = 2; i < pts.length; i += 2) c.lineTo(pts[i], pts[i + 1]); return; }
    for (var j = 2; j < pts.length - 2; j += 2) {
      var mx = (pts[j] + pts[j + 2]) / 2, my = (pts[j + 1] + pts[j + 3]) / 2;
      c.quadraticCurveTo(pts[j], pts[j + 1], mx, my);
    }
    c.lineTo(pts[pts.length - 2], pts[pts.length - 1]);
  }

  /** Desenha um traço de terreno em coordenadas de MUNDO (ctx já com a transformação da vista). */
  function paintStroke(c, st, z) {
    var erase = st.t === 'erase';
    c.save();
    c.lineCap = 'round'; c.lineJoin = 'round'; c.lineWidth = st.s;
    if (erase) {
      c.globalCompositeOperation = 'destination-out'; c.strokeStyle = '#000';
    } else {
      var t = terrainInfo(st.t);
      var pat = patternFor(c, t.id);
      // textura presa ao mundo: 1 ladrilho (256px) = 320 unidades; pergaminho: 1 px = 1 unidade
      var ps = t.paper ? 1 : 320 / 256;
      if (pat && pat.setTransform && typeof DOMMatrix !== 'undefined') pat.setTransform(new DOMMatrix([ps, 0, 0, ps, 0, 0]));
      c.strokeStyle = pat || t.base;
    }
    drawPathPts(c, st.p, true);
    if (st.p.length === 2) { c.lineTo(st.p[0] + 0.01, st.p[1]); }
    if (erase) c.stroke();
    else if (isTint(st.t)) {
      // pincéis de terreno: aquarela (mesmo pincel da Carta)
      c.restore(); renderTintStroke(c, st);
      return;
    }
    else {
      // Borda macia: 3 passadas concêntricas (larga e fraca → estreita e cheia). Antes era shadowBlur,
      // um desfoque gaussiano recalculado a cada movimento do mouse — o maior custo do pincel em
      // máquina modesta. O resultado visual é parecido (alfa ~.35 → .74 → 1 da borda pro miolo).
      c.globalAlpha = 0.35; c.lineWidth = st.s * 1.18; c.stroke();
      c.globalAlpha = 0.6; c.lineWidth = st.s * 1.04; c.stroke();
      c.globalAlpha = 1; c.lineWidth = st.s * 0.88; c.stroke();
    }
    // 2ª passada anti-repetição: o mesmo traço com OUTRO ladrilho, girado 37° e em escala
    // não-múltipla (0,77×). Os dois períodos não se alinham, então o padrão deixa de "quadricular".
    if (!erase && !terrainInfo(st.t).paper && typeof DOMMatrix !== 'undefined') {
      var patB = patternFor(c, st.t, 'b');
      if (patB && patB.setTransform) {
        var k2 = 320 / 256 * 0.77, ca = Math.cos(0.6458), sa = Math.sin(0.6458);
        patB.setTransform(new DOMMatrix([k2 * ca, k2 * sa, -k2 * sa, k2 * ca, 97, 53]));
        c.globalAlpha = 0.5; c.strokeStyle = patB;
        c.lineWidth = st.s * 0.8; c.stroke();
      }
    }
    c.restore();
  }

  /** Recorta a pintura de terreno à área do mapa (retângulo do mundo / disco da planta radial). */
  function clipPaper(c, map) {
    c.beginPath();
    if (map.kind === 'radial') c.arc(0, 0, map.radial.R * 1.12, 0, Math.PI * 2);
    else { var b = mapBounds(map); c.rect(b.x, b.y, b.w, b.h); }
    c.clip();
  }

  // ---------- Balde (mapa livre) ----------
  // Preenchimento = traço especial { t, fill: { x, y, w, h, r, d } }: máscara de w×h células de r unidades,
  // em RLE (corridas alternadas vazio/cheio, base 36). Desenhada como textura recortada pela máscara
  // ampliada com suavização (borda macia, igual à do pincel).
  var maskCache = {};
  function decodeMask(f) {
    var key = f.w + 'x' + f.h + ':' + f.d;
    if (maskCache[key]) return maskCache[key];
    var cv = document.createElement('canvas'); cv.width = f.w; cv.height = f.h;
    var c = cv.getContext('2d'), img = c.createImageData(f.w, f.h), runs = f.d.split(','), pos = 0, on = false;
    for (var i = 0; i < runs.length; i++) {
      var n = parseInt(runs[i], 36) || 0;
      if (on) for (var j = pos; j < pos + n; j++) { img.data[j * 4] = img.data[j * 4 + 1] = img.data[j * 4 + 2] = 255; img.data[j * 4 + 3] = 255; }
      pos += n; on = !on;
    }
    c.putImageData(img, 0, 0);
    var keys = Object.keys(maskCache); if (keys.length > 80) delete maskCache[keys[0]];
    return (maskCache[key] = cv);
  }
  var fillTmp = null;
  function paintFill(c, st, z) {
    var f = st.fill, t = terrainInfo(st.t), m = c.getTransform();
    if (!fillTmp) fillTmp = document.createElement('canvas');
    if (fillTmp.width !== c.canvas.width || fillTmp.height !== c.canvas.height) { fillTmp.width = c.canvas.width; fillTmp.height = c.canvas.height; }
    var tc = fillTmp.getContext('2d');
    tc.setTransform(1, 0, 0, 1, 0, 0); tc.globalCompositeOperation = 'source-over'; tc.globalAlpha = 1; tc.filter = 'none';
    tc.clearRect(0, 0, fillTmp.width, fillTmp.height);
    tc.setTransform(m);
    var bw = f.w * f.r, bh = f.h * f.r;
    var pat = patternFor(tc, t.id);
    var fps = wcImage(t.id) ? tintTexScale(st) : 320 / 256;
    if (pat && pat.setTransform && typeof DOMMatrix !== 'undefined') pat.setTransform(new DOMMatrix([fps, 0, 0, fps, 0, 0]));
    tc.fillStyle = pat || t.base; tc.fillRect(f.x - f.r, f.y - f.r, bw + f.r * 2, bh + f.r * 2);
    var patB = patternFor(tc, st.t, 'b');
    if (patB && patB.setTransform && typeof DOMMatrix !== 'undefined') {
      var k2 = 320 / 256 * 0.77, ca = Math.cos(0.6458), sa = Math.sin(0.6458);
      patB.setTransform(new DOMMatrix([k2 * ca, k2 * sa, -k2 * sa, k2 * ca, 97, 53]));
      tc.globalAlpha = 0.5; tc.fillStyle = patB; tc.fillRect(f.x - f.r, f.y - f.r, bw + f.r * 2, bh + f.r * 2); tc.globalAlpha = 1;
    }
    tc.globalCompositeOperation = 'destination-in';
    tc.imageSmoothingEnabled = true;
    try { tc.filter = 'blur(' + Math.max(0.5, f.r * z * 0.45).toFixed(1) + 'px)'; } catch (e) { /* sem filter */ }
    tc.drawImage(decodeMask(f), f.x, f.y, bw, bh);
    tc.filter = 'none'; tc.globalCompositeOperation = 'source-over';
    c.save(); c.setTransform(1, 0, 0, 1, 0, 0); c.drawImage(fillTmp, 0, 0); c.restore();
  }
  // ---------- Pincel de carimbo (pincéis do pacote) ----------
  /** Posições dos carimbos ao longo do traço — determinísticas (semente = id do traço), então o
   *  desenho ao vivo, o redesenho e o export dão exatamente o mesmo resultado. */
  function decalPlacements(st) {
    var def = PACK_BR[st.t]; if (!def) return [];
    var directional = def.kind === 'line' || def.kind === 'edge';
    var spacing = Math.max(2, st.s * (directional ? 0.6 : 0.33));
    var r = rng(hashStr(st.id || 'x')), out = [], pts = st.p, carry = 0, base = (def.angle || 0) * Math.PI / 180;
    var push = function (x, y, dir) {
      var jitter = directional ? (r() - 0.5) * 0.25 : 0;
      out.push({ x: x, y: y, a: directional ? dir - base + jitter : r() * Math.PI * 2, k: directional ? 0.95 + r() * 0.1 : 0.82 + r() * 0.36 });
    };
    if (pts.length < 4) { push(pts[0], pts[1], 0); return out; }
    push(pts[0], pts[1], Math.atan2(pts[3] - pts[1], pts[2] - pts[0]));
    for (var i = 2; i < pts.length; i += 2) {
      var x0 = pts[i - 2], y0 = pts[i - 1], dx = pts[i] - x0, dy = pts[i + 1] - y0, len = Math.hypot(dx, dy);
      if (!len) continue;
      var d = spacing - carry, dir = Math.atan2(dy, dx);
      while (d <= len) { push(x0 + dx * d / len, y0 + dy * d / len, dir); d += spacing; }
      carry = len - (d - spacing);
    }
    return out;
  }
  function drawDecals(c, st, from) {
    var def = PACK_BR[st.t], img = def && packImage(st.t);
    if (!img) return 0;
    var list = decalPlacements(st), ar = img.width / img.height;
    for (var i = from || 0; i < list.length; i++) {
      var q = list[i], L = st.s * q.k, w = ar >= 1 ? L : L * ar, h = ar >= 1 ? L / ar : L;
      c.save(); c.translate(q.x, q.y); c.rotate(q.a); c.drawImage(img, -w / 2, -h / 2, w, h); c.restore();
    }
    return list.length;
  }
  function isDecal(st) { return !!PACK_BR[st.t]; }

  /** Desenha um traço/preenchimento/carimbo-de-pincel com opacidade 1 (a opacidade é aplicada por
   *  paintAny, compondo a camada inteira de uma vez — senão as sobreposições do próprio traço
   *  escureceriam). `asMask`: borracha desenhada como tinta (pra depois virar destination-out). */
  function paintRaw(c, st, z, asMask) {
    if (st.fill) { paintFill(c, st, z); return; }
    if (isDecal(st)) { drawDecals(c, st, 0); return; }
    if (asMask && st.t === 'erase') {
      c.save(); c.lineCap = 'round'; c.lineJoin = 'round'; c.lineWidth = st.s; c.strokeStyle = '#000';
      drawPathPts(c, st.p, true); if (st.p.length === 2) c.lineTo(st.p[0] + 0.01, st.p[1]); c.stroke(); c.restore();
      return;
    }
    paintStroke(c, st, z);
  }
  var opTmp = null;
  function paintAny(c, st, z) {
    if (!st.fill && isTint(st.t)) { renderTintStroke(c, st); return; }
    var o = st.o;
    if (!(o > 0 && o < 1)) { paintRaw(c, st, z); return; }
    if (!opTmp) opTmp = document.createElement('canvas');
    if (opTmp.width !== c.canvas.width || opTmp.height !== c.canvas.height) { opTmp.width = c.canvas.width; opTmp.height = c.canvas.height; }
    var tc = opTmp.getContext('2d');
    tc.setTransform(1, 0, 0, 1, 0, 0); tc.clearRect(0, 0, opTmp.width, opTmp.height);
    tc.setTransform(c.getTransform());
    paintRaw(tc, st, z, true);
    c.save(); c.setTransform(1, 0, 0, 1, 0, 0); c.globalAlpha = o;
    if (st.t === 'erase') c.globalCompositeOperation = 'destination-out';
    c.drawImage(opTmp, 0, 0); c.restore();
  }

  /** Calcula a área do balde a partir de (x,y): raster de "qual terreno" por célula, flood 4-vizinhos. */
  function computeFill(map, x, y, terrain) {
    var b = mapBounds(map), r = Math.max(4, Math.ceil(Math.sqrt(b.w * b.h / 160000)));
    var gw = Math.ceil(b.w / r), gh = Math.ceil(b.h / r);
    var cv = document.createElement('canvas'); cv.width = gw; cv.height = gh;
    var c = cv.getContext('2d');
    c.fillStyle = '#000'; c.fillRect(0, 0, gw, gh);
    c.setTransform(1 / r, 0, 0, 1 / r, -b.x / r, -b.y / r);
    // Classe por terreno codificada em R e G (passo 20 → 12×12 classes; 0,0 = vazio). Bordas
    // anti-serrilhadas caem entre os passos e viram "borda" (-1).
    var classes = { erase: 0 }, nextClass = 1;
    var idOf = function (tid) { if (classes[tid] === undefined) classes[tid] = nextClass++; return classes[tid]; };
    var colOf = function (k) { return k === 0 ? 'rgb(0,0,0)' : 'rgb(' + ((k - 1) % 12 + 1) * 20 + ',' + (Math.floor((k - 1) / 12) + 1) * 20 + ',0)'; };
    // Carta + balde de Terra/Mar: só a forma da terra conta (aquarelas e outros traços não são borda)
    var coastOnly = chartMode(map) && (terrain === 'land' || terrain === 'sea');
    map.strokes.forEach(function (st) {
      if (coastOnly && !(st.t === 'land' || cutsLand(st))) return;
      var col = colOf(st.t === 'erase' || (coastOnly && st.t === 'sea') ? 0 : idOf(st.t));
      if (isDecal(st)) {
        // carimbos de pincel também são limite: silhueta (alfa) pintada com a cor da classe
        var dc = document.createElement('canvas'); dc.width = gw; dc.height = gh;
        var dx = dc.getContext('2d'); dx.setTransform(c.getTransform()); drawDecals(dx, st, 0);
        dx.setTransform(1, 0, 0, 1, 0, 0); dx.globalCompositeOperation = 'source-in'; dx.fillStyle = col; dx.fillRect(0, 0, gw, gh);
        c.save(); c.setTransform(1, 0, 0, 1, 0, 0); c.drawImage(dc, 0, 0); c.restore();
      } else if (st.fill) {
        var mk = decodeMask(st.fill), tint = document.createElement('canvas'); tint.width = mk.width; tint.height = mk.height;
        var tcx = tint.getContext('2d'); tcx.drawImage(mk, 0, 0); tcx.globalCompositeOperation = 'source-in'; tcx.fillStyle = col; tcx.fillRect(0, 0, mk.width, mk.height);
        c.imageSmoothingEnabled = false; c.drawImage(tint, st.fill.x, st.fill.y, st.fill.w * st.fill.r, st.fill.h * st.fill.r);
      } else {
        c.strokeStyle = col; c.lineWidth = st.s; c.lineCap = 'round'; c.lineJoin = 'round';
        drawPathPts(c, st.p, true); if (st.p.length === 2) c.lineTo(st.p[0] + 0.01, st.p[1]); c.stroke();
      }
    });
    var data = c.getImageData(0, 0, gw, gh).data, cls = new Int16Array(gw * gh);
    var R2 = map.kind === 'radial' ? Math.pow(map.radial.R * 1.12, 2) : 0;
    for (var i = 0; i < gw * gh; i++) {
      var v = data[i * 4], g = data[i * 4 + 1], kq = Math.round(v / 20), kg = Math.round(g / 20);
      if (Math.abs(v - kq * 20) > 5 || Math.abs(g - kg * 20) > 5 || data[i * 4 + 3] < 250) cls[i] = -1;
      else cls[i] = kq === 0 && kg === 0 ? 0 : (kg - 1) * 12 + kq;
      if (R2) { var wx = b.x + (i % gw + 0.5) * r, wy = b.y + (Math.floor(i / gw) + 0.5) * r; if (wx * wx + wy * wy > R2) cls[i] = -2; }
    }
    var cx = Math.floor((x - b.x) / r), cy = Math.floor((y - b.y) / r);
    if (cx < 0 || cy < 0 || cx >= gw || cy >= gh) return { error: 'Clique dentro da área do mapa.' };
    var start = cy * gw + cx, target = cls[start];
    if (target < 0) {
      // borda entre terrenos: usa o vizinho mais comum
      var cnt = {}; [-1, 1, -gw, gw].forEach(function (d) { var q = cls[start + d]; if (q >= 0) cnt[q] = (cnt[q] || 0) + 1; });
      var best = Object.keys(cnt).sort(function (a2, b2) { return cnt[b2] - cnt[a2]; })[0];
      if (best === undefined) return { error: 'Clique um pouco mais pra dentro da área.' };
      target = Number(best);
    }
    if (classes[terrain] !== undefined && target === classes[terrain]) return { error: 'Essa área já é desse terreno.' };
    if (coastOnly && terrain === 'sea' && target === 0) return { error: 'Essa área já é mar.' };
    var mask = new Uint8Array(gw * gh), q = [start], n = 0, x0 = gw, y0 = gh, x1 = -1, y1 = -1;
    mask[start] = 1;
    while (q.length) {
      var p = q.pop(), px = p % gw, py = (p - px) / gw; n++;
      if (px < x0) x0 = px; if (px > x1) x1 = px; if (py < y0) y0 = py; if (py > y1) y1 = py;
      if (px > 0 && !mask[p - 1] && (cls[p - 1] === target || (cls[p - 1] === -1 && cls[p] === target))) { mask[p - 1] = 1; q.push(p - 1); }
      if (px < gw - 1 && !mask[p + 1] && (cls[p + 1] === target || (cls[p + 1] === -1 && cls[p] === target))) { mask[p + 1] = 1; q.push(p + 1); }
      if (py > 0 && !mask[p - gw] && (cls[p - gw] === target || (cls[p - gw] === -1 && cls[p] === target))) { mask[p - gw] = 1; q.push(p - gw); }
      if (py < gh - 1 && !mask[p + gw] && (cls[p + gw] === target || (cls[p + gw] === -1 && cls[p] === target))) { mask[p + gw] = 1; q.push(p + gw); }
    }
    // 1 célula a mais por cima da borda anti-serrilhada, pra não sobrar fresta entre os terrenos
    x0 = Math.max(0, x0 - 1); y0 = Math.max(0, y0 - 1); x1 = Math.min(gw - 1, x1 + 1); y1 = Math.min(gh - 1, y1 + 1);
    var w = x1 - x0 + 1, h = y1 - y0 + 1, runs = [], on = false, run = 0;
    for (var yy = y0; yy <= y1; yy++) for (var xx = x0; xx <= x1; xx++) {
      var idx = yy * gw + xx, val = !!mask[idx];
      if (!val && cls[idx] !== -2) { if ((xx > 0 && mask[idx - 1]) || (xx < gw - 1 && mask[idx + 1]) || (yy > 0 && mask[idx - gw]) || (yy < gh - 1 && mask[idx + gw])) val = true; }
      if (val !== on) { runs.push(run.toString(36)); run = 0; on = val; }
      run++;
    }
    runs.push(run.toString(36));
    return { fill: { x: b.x + x0 * r, y: b.y + y0 * r, w: w, h: h, r: r, d: runs.join(',') }, cells: n };
  }

  function renderTerrainLayer(target, map, v, W, H) {
    var t0 = performance.now(), c = target.getContext('2d');
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, target.width, target.height);
    var k = target.width / W;
    c.setTransform(v.z * k, 0, 0, v.z * k, -v.x * v.z * k, -v.y * v.z * k);
    if (map.kind === 'hex') renderHexTiles(c, map, v, W, H, v.z * k);
    else if (chartMode(map)) {
      // Carta: terra (costa fixa do mapa, coastState) → tingimentos recortados pela terra → outros
      // traços → tinta da costa e linhas d'água. As camadas de tela (tingimentos e outros) ficam em
      // cache; durante a pincelada só a parte mudada é refeita.
      buildChartMid(map, v, W, H, target.width, target.height);
      composeChart(target, map, v, k);
    }
    else { c.save(); clipPaper(c, map); map.strokes.forEach(function (st) { paintAny(c, st, v.z * k); }); c.restore(); }
    c.setTransform(1, 0, 0, 1, 0, 0);
    if (GDC.ui.atlas) GDC.ui.atlas.lastTerrainMs = Math.round(performance.now() - t0); // medição (testes)
  }

  // ---------- Carta: costa desenhada a partir da terra (método do Map Scribe) ----------
  // Máscara de terra (traços "Terra" menos "Mar"/borracha, na ordem) → limiar com ruído (contorno
  // irregular, desenhado à mão) → distância euclidiana exata até a costa (Felzenszwalb) com um leve
  // desfoque (linha sem degraus) → tinta da costa, sombra na beira da terra, mar mais fundo longe da
  // costa e 4 linhas d'água interrompidas. Como no Map Scribe, a costa vive numa IMAGEM FIXA DO MAPA
  // (~1,5 Mpx, `rpx` unidades por pixel), calculada uma vez; arrastar e dar zoom só reposicionam a
  // imagem, e cada trecho de pincel Terra/Mar/borracha refaz só o retângulo em volta dele (uma vez por
  // quadro), então a topografia aparece enquanto se pinta. Distâncias em unidades do mundo × f (lado
  // maior / 1600, a escala de um mapa do Map Scribe).
  var COAST = { land: [239, 207, 150], shore: [0.80, 0.68, 0.50], deep: [118, 150, 160], line: [62, 84, 92], ink: [59, 42, 28] };
  function hasCoast(map) { return map.kind !== 'hex' && map.strokes.some(function (st) { return st.t === 'land'; }); }
  /** Mapa no modo Carta: estilo "Carta" ou com algum traço de Terra. */
  function chartMode(map) { return map.kind !== 'hex' && (map.style === 'chart' || hasCoast(map)); }
  /** Terrenos de pergaminho que, na Carta, viram tingimento de aquarela sobre a terra. */
  function isTint(tid) { var t = TERRAIN_BY_ID[tid]; return !!(t && t.paper && tid !== 'land' && tid !== 'sea'); }
  function cutsLand(st) { return st.t === 'sea' || st.t === 'erase'; }
  /** Apaga aquarelas sob um traço de Terra/Mar/borracha com borda macia: discos de borda gaussiana
   *  ao longo do traço (destination-out), que somam sem degraus nem anéis. ctx em coordenadas do mundo. */
  /** Apaga sob um preenchimento (balde) de Terra/Mar: a máscara do balde com destination-out. Antes ia
   *  por paintAny com o "material" erase, que não existe — o app trocava por Areia e o balde de Terra/Mar
   *  pintava areia por cima de tudo. */
  function eraseFill(c, st) {
    var f = st.fill;
    c.save(); c.globalCompositeOperation = 'destination-out'; c.globalAlpha = 1; c.imageSmoothingEnabled = true;
    c.drawImage(decodeMask(f), f.x, f.y, f.w * f.r, f.h * f.r);
    c.restore();
  }
  var ERASE_DAB = null;
  function eraseDab() {
    if (!ERASE_DAB) {
      var n = 128, ed = document.createElement('canvas'); ed.width = ed.height = n;
      var ec = ed.getContext('2d'), g = ec.createRadialGradient(n / 2, n / 2, 0, n / 2, n / 2, n / 2);
      [[0, 1], [0.62, 1], [0.76, 0.7], [0.88, 0.3], [1, 0]].forEach(function (q) { g.addColorStop(q[0], 'rgba(0,0,0,' + q[1] + ')'); });
      ec.fillStyle = g; ec.fillRect(0, 0, n, n); ERASE_DAB = ed;
    }
    return ERASE_DAB;
  }
  /** Discos ao longo do traço, a cada `sp` medido no traço INTEIRO (antes, além do espaçamento, punha um
   *  disco em cada ponto — com pontos a cada ~4 unidades, ~20× mais discos que o necessário). */
  function eachDab(pts, sp, fn) {
    fn(pts[0], pts[1]);
    var carry = 0;
    for (var i = 2; i < pts.length; i += 2) {
      var x0 = pts[i - 2], y0 = pts[i - 1], dx = pts[i] - x0, dy = pts[i + 1] - y0, len = Math.hypot(dx, dy);
      if (!len) continue;
      var t = sp - carry;
      for (; t <= len; t += sp) fn(x0 + dx * t / len, y0 + dy * t / len);
      carry = len - (t - sp);
    }
    if (pts.length > 2) fn(pts[pts.length - 2], pts[pts.length - 1]);
  }
  // Máscara de apagar de cada traço pronta em baixa resolução (a borda é um degradê largo: 1 px a cada
  // ~R/12 unidades não perde nada visível) e em cache: refazer as camadas (zoom, desfazer, abrir o mapa)
  // passa a ser 1 drawImage por traço, não centenas de discos. Mesma conta da versão em discos: cada disco
  // com alfa 0,6 por cima (source-over) dá 1 − Π(1 − 0,6·a), igual a apagá-los um a um.
  var eraseMasks = new Map(), eraseBytes = 0;
  function eraseMask(s, pts) {
    var R = s * 0.74, key = s + '|' + pts.length + '|' + pts[0] + ',' + pts[1] + '|' + pts[pts.length - 2] + ',' + pts[pts.length - 1], e = eraseMasks.get(key);
    if (e) { eraseMasks.delete(key); eraseMasks.set(key, e); return e; }
    var x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    for (var i = 0; i < pts.length; i += 2) { if (pts[i] < x0) x0 = pts[i]; if (pts[i] > x1) x1 = pts[i]; if (pts[i + 1] < y0) y0 = pts[i + 1]; if (pts[i + 1] > y1) y1 = pts[i + 1]; }
    x0 -= R; y0 -= R; x1 += R; y1 += R;
    var u = Math.max(1, R / 12), w = Math.max(1, Math.ceil((x1 - x0) / u)), h = Math.max(1, Math.ceil((y1 - y0) / u));
    var cv = document.createElement('canvas'); cv.width = w; cv.height = h;
    var g = cv.getContext('2d'), D = eraseDab(), r = R / u;
    g.globalAlpha = 0.6; g.imageSmoothingQuality = 'medium';
    eachDab(pts, Math.max(R * 0.3, 0.5), function (x, y) { g.drawImage(D, (x - x0) / u - r, (y - y0) / u - r, r * 2, r * 2); });
    e = { cv: cv, x: x0, y: y0, w: x1 - x0, h: y1 - y0, bytes: w * h * 4 };
    eraseMasks.set(key, e); eraseBytes += e.bytes;
    while (eraseBytes > 24e6 && eraseMasks.size > 1) { var k0 = eraseMasks.keys().next().value; eraseBytes -= eraseMasks.get(k0).bytes; eraseMasks.delete(k0); }
    return e;
  }
  /** Apaga aquarelas sob um traço de Terra/Mar/borracha com borda macia (destination-out). ctx em
   *  coordenadas do mundo. Traço inteiro: máscara em cache; trecho ao vivo (poucos pontos): discos direto. */
  function eraseTint(c, s, pts, live) {
    c.save(); c.globalCompositeOperation = 'destination-out';
    if (!live && pts.length > 8) {
      var e = eraseMask(s, pts); c.globalAlpha = 1; c.imageSmoothingEnabled = true;
      c.drawImage(e.cv, e.x, e.y, e.w, e.h);
    } else {
      var R = s * 0.74, D = eraseDab(); c.globalAlpha = 0.6;
      eachDab(pts, Math.max(R * 0.3, 0.5), function (x, y) { c.drawImage(D, x - R, y - R, R * 2, R * 2); });
    }
    c.restore();
  }
  var NOISE = null, NN = 512;
  function coastNoise() {
    if (NOISE) return NOISE;
    NOISE = new Float32Array(NN * NN);
    var seed = 1234, amp = 1, tot = 0;
    for (var oct = 0, cells = 8; oct < 6; oct++, cells *= 2, amp *= 0.55) {
      var g = new Float32Array(cells * cells), step = NN / cells;
      for (var q = 0; q < g.length; q++) { seed = (seed * 16807) % 2147483647; g[q] = seed / 2147483647 * 2 - 1; }
      for (var y = 0; y < NN; y++) {
        var fy = y / step, y0 = Math.floor(fy), ty = fy - y0; ty = ty * ty * (3 - 2 * ty);
        var r0 = (y0 % cells) * cells, r1 = ((y0 + 1) % cells) * cells;
        for (var x = 0; x < NN; x++) {
          var fx = x / step, x0 = Math.floor(fx), tx = fx - x0; tx = tx * tx * (3 - 2 * tx);
          var c0 = x0 % cells, c1 = (x0 + 1) % cells;
          var a = g[r0 + c0] * (1 - tx) + g[r0 + c1] * tx, b = g[r1 + c0] * (1 - tx) + g[r1 + c1] * tx;
          NOISE[y * NN + x] += (a * (1 - ty) + b * ty) * amp;
        }
      }
      tot += amp;
    }
    for (var i = 0; i < NOISE.length; i++) NOISE[i] /= tot * 0.62;
    return NOISE;
  }
  /** Ruído contínuo (bilinear, repete a cada 512) em coordenadas de "pixel do Map Scribe". */
  function noiseAt(x, y) {
    var N = NOISE, x0 = Math.floor(x), y0 = Math.floor(y), tx = x - x0, ty = y - y0;
    var xa = x0 & (NN - 1), xb = (x0 + 1) & (NN - 1), ya = (y0 & (NN - 1)) * NN, yb = ((y0 + 1) & (NN - 1)) * NN;
    var a = N[ya + xa] + (N[ya + xb] - N[ya + xa]) * tx, b = N[yb + xa] + (N[yb + xb] - N[yb + xa]) * tx;
    return a + (b - a) * ty;
  }

  // distância euclidiana exata numa linha (Felzenszwalb & Huttenlocher); a = 0 nas sementes
  var edtV = null, edtZ = null, edtF = null;
  function edt1(a, start, stride, n) {
    var k = 0; edtV[0] = 0; edtZ[0] = -1e20; edtZ[1] = 1e20;
    for (var q = 0; q < n; q++) edtF[q] = a[start + q * stride];
    for (q = 1; q < n; q++) {
      var s;
      do { var r = edtV[k]; s = (edtF[q] + q * q - edtF[r] - r * r) / (2 * q - 2 * r); } while (s <= edtZ[k] && --k >= 0);
      k++; edtV[k] = q; edtZ[k] = s; edtZ[k + 1] = 1e20;
    }
    k = 0;
    for (q = 0; q < n; q++) { while (edtZ[k + 1] < q) k++; var rr = edtV[k]; a[start + q * stride] = (q - rr) * (q - rr) + edtF[rr]; }
  }
  function edt2(a, w, h) {
    var m = Math.max(w, h) + 2;
    if (!edtV || edtV.length < m) { edtV = new Int32Array(m); edtZ = new Float64Array(m + 1); edtF = new Float64Array(m); }
    for (var x = 0; x < w; x++) edt1(a, x, w, h);
    for (var y = 0; y < h; y++) edt1(a, y * w, 1, w);
  }

  var coastState = null; // { mapId, key, ox, oy, rpx, W, H, f, mk, mc, M, D, landC, inkC, lctx, ictx, limg, iimg, tex }
  function coastKey(map) {
    var b = mapBounds(map), parts = [map.id, b.x, b.y, b.w, b.h];
    map.strokes.forEach(function (st) { if (st.t === 'land' || cutsLand(st)) parts.push(st.id + ':' + (st.fill ? 'f' : st.p.length) + ':' + st.s); });
    return parts.join('|');
  }
  /** Garante a costa do mapa atualizada (refaz inteira só se os traços de terra mudaram por fora:
   *  abrir, desfazer, apagar...). */
  function ensureCoast(map) {
    if (coastDirty && coastState && coastState.mapId === map.id) processCoastDirty(map);
    var key = coastKey(map);
    if (coastState && coastState.mapId === map.id && coastState.key === key) return coastState;
    var t0 = performance.now();
    if (coastPatch(map, key, t0)) return coastState;
    coastNoise();
    var b = mapBounds(map), f = Math.max(b.w, b.h) / 1600;
    var rpx = Math.max(0.5, Math.sqrt(b.w * b.h / 1.5e6));
    var Wc = Math.max(1, Math.ceil(b.w / rpx)), Hc = Math.max(1, Math.ceil(b.h / rpx));
    var cs = coastState && coastState.mapId === map.id && coastState.W === Wc && coastState.H === Hc ? coastState : null;
    if (!cs) {
      cs = { mapId: map.id, W: Wc, H: Hc };
      cs.mk = document.createElement('canvas'); cs.mk.width = Wc; cs.mk.height = Hc; cs.mc = cs.mk.getContext('2d');
      cs.landC = document.createElement('canvas'); cs.landC.width = Wc; cs.landC.height = Hc; cs.lctx = cs.landC.getContext('2d');
      cs.inkC = document.createElement('canvas'); cs.inkC.width = Wc; cs.inkC.height = Hc; cs.ictx = cs.inkC.getContext('2d');
      cs.limg = cs.lctx.createImageData(Wc, Hc); cs.iimg = cs.ictx.createImageData(Wc, Hc);
      cs.M = new Uint8Array(Wc * Hc); cs.D = new Float32Array(Wc * Hc);
    }
    cs.ox = b.x; cs.oy = b.y; cs.rpx = rpx; cs.f = f; cs.DMAX = 64 * f;
    // textura da terra (pergaminho mais marrom) já na resolução da costa
    var tc = document.createElement('canvas'); tc.width = Wc; tc.height = Hc;
    var tcx = tc.getContext('2d');
    var lp = GDC.paperTexture && GDC.paperTexture.pattern(tcx, '#efcf96', 1, 1 / rpx, -b.x / rpx, -b.y / rpx, function () { if (coastState) coastState.key = ''; terrainKey = ''; requestDraw(); });
    tcx.fillStyle = lp || '#efcf96'; tcx.fillRect(0, 0, Wc, Hc);
    cs.tex = tcx.getImageData(0, 0, Wc, Hc).data;
    // máscara inteira a partir dos traços
    var mc = cs.mc;
    mc.setTransform(1, 0, 0, 1, 0, 0); mc.globalCompositeOperation = 'source-over'; mc.globalAlpha = 1; mc.clearRect(0, 0, Wc, Hc);
    mc.setTransform(1 / rpx, 0, 0, 1 / rpx, -b.x / rpx, -b.y / rpx);
    mc.save(); clipPaper(mc, map);
    map.strokes.forEach(function (st) { if (st.t === 'land' || cutsLand(st)) maskStroke(mc, st); });
    mc.restore();
    coastState = cs;
    readMask(cs, 0, 0, Wc, Hc);
    coastDistance(cs, 0, 0, Wc, Hc);
    coastShade(cs, 0, 0, Wc, Hc);
    cs.key = key; cs.parts = coastParts(map); cs.bkey = [b.x, b.y, b.w, b.h].join(',');
    if (GDC.ui.atlas) GDC.ui.atlas.lastCoastBuildMs = Math.round(performance.now() - t0); // medição (testes)
    return cs;
  }
  /** Traços que mexem na terra (Terra, Mar, borracha), na ordem, com a caixa (mundo) que ocupam na máscara. */
  function coastParts(map) {
    var out = [];
    map.strokes.forEach(function (st) {
      if (st.t !== 'land' && !cutsLand(st)) return;
      var b = strokeBox(st), m = st.fill ? 2 : st.s * 0.1 + 4; // o traço na máscara vai até 0,59·s do centro (strokeBox já tem 0,5·s)
      out.push({ k: st.id + ':' + (st.fill ? 'f' : '') + ':' + st.s, b: [b[0] - m, b[1] - m, b[2] + m, b[3] + m], st: st });
    });
    return out;
  }
  /** Desfazer/refazer (ou apagar) traços de terra: refaz só o retângulo deles — máscara, distância e
   *  tinta da costa — em vez do mapa inteiro (~0,4 s num mapa cheio). Vale quando a lista de traços de terra
   *  só ganhou ou perdeu alguns traços (a ordem dos que ficaram é a mesma). */
  function coastPatch(map, key, t0) {
    var cs = coastState, b = mapBounds(map);
    if (!cs || cs.mapId !== map.id || !cs.parts || cs.bkey !== [b.x, b.y, b.w, b.h].join(',')) return false;
    var now = coastParts(map), oldK = {}, newK = {}, changed = [], i;
    cs.parts.forEach(function (q) { oldK[q.k] = q; }); now.forEach(function (q) { newK[q.k] = q; });
    cs.parts.forEach(function (q) { if (!newK[q.k]) changed.push(q.b); });
    now.forEach(function (q) { if (!oldK[q.k]) changed.push(q.b); });
    if (!changed.length || changed.length > 12) return false;
    var keepOld = cs.parts.filter(function (q) { return newK[q.k]; }).map(function (q) { return q.k; }).join('|');
    var keepNew = now.filter(function (q) { return oldK[q.k]; }).map(function (q) { return q.k; }).join('|');
    if (keepOld !== keepNew) return false; // ordem mudou: refaz tudo
    var R = changed.reduce(function (a, q) { return [Math.min(a[0], q[0]), Math.min(a[1], q[1]), Math.max(a[2], q[2]), Math.max(a[3], q[3])]; }, [1e9, 1e9, -1e9, -1e9]);
    var x0 = Math.max(0, Math.floor((R[0] - cs.ox) / cs.rpx) - 1), y0 = Math.max(0, Math.floor((R[1] - cs.oy) / cs.rpx) - 1);
    var x1 = Math.min(cs.W, Math.ceil((R[2] - cs.ox) / cs.rpx) + 1), y1 = Math.min(cs.H, Math.ceil((R[3] - cs.oy) / cs.rpx) + 1);
    if (x1 <= x0 || y1 <= y0) { cs.parts = now; cs.key = key; return true; }
    if ((x1 - x0) * (y1 - y0) > cs.W * cs.H * 0.6) return false; // quase o mapa todo: tanto faz refazer tudo
    // máscara: limpa o retângulo e repinta, na ordem, os traços de terra que passam por ele
    var mc = cs.mc, wx0 = cs.ox + x0 * cs.rpx, wy0 = cs.oy + y0 * cs.rpx, wx1 = cs.ox + x1 * cs.rpx, wy1 = cs.oy + y1 * cs.rpx;
    mc.setTransform(1, 0, 0, 1, 0, 0); mc.globalCompositeOperation = 'source-over'; mc.globalAlpha = 1; mc.clearRect(x0, y0, x1 - x0, y1 - y0);
    mc.setTransform(1 / cs.rpx, 0, 0, 1 / cs.rpx, -cs.ox / cs.rpx, -cs.oy / cs.rpx);
    mc.save(); mc.beginPath(); mc.rect(wx0, wy0, wx1 - wx0, wy1 - wy0); mc.clip(); clipPaper(mc, map);
    for (i = 0; i < now.length; i++) { var q = now[i].b; if (q[2] < wx0 || q[0] > wx1 || q[3] < wy0 || q[1] > wy1) continue; maskStroke(mc, now[i].st); }
    mc.restore();
    // distância e tinta no retângulo (+ alcance das linhas d'água), pelo mesmo caminho do pincel ao vivo
    coastDirty = coastDirty ? [Math.min(coastDirty[0], x0), Math.min(coastDirty[1], y0), Math.max(coastDirty[2], x1), Math.max(coastDirty[3], y1)] : [x0, y0, x1, y1];
    processCoastDirty(map);
    cs.parts = now; cs.key = key;
    if (GDC.ui.atlas) { GDC.ui.atlas.lastCoastBuildMs = Math.round(performance.now() - t0); GDC.ui.atlas.coastPatched = (GDC.ui.atlas.coastPatched || 0) + 1; } // medição (testes)
    return true;
  }
  /** Traço na máscara de terra (borda macia, como o disco macio do Map Scribe). */
  function maskStroke(mc, st) {
    var cut = cutsLand(st);
    mc.save();
    mc.globalCompositeOperation = cut ? 'destination-out' : 'source-over';
    mc.lineCap = 'round'; mc.lineJoin = 'round';
    if (st.fill) {
      var m2 = decodeMask(st.fill);
      mc.imageSmoothingEnabled = false; mc.drawImage(m2, st.fill.x, st.fill.y, st.fill.w * st.fill.r, st.fill.h * st.fill.r);
      mc.restore(); return;
    }
    mc.strokeStyle = '#fff';
    drawPathPts(mc, st.p, true); if (st.p.length === 2) mc.lineTo(st.p[0] + 0.01, st.p[1]);
    if (cut) { mc.lineWidth = st.s; mc.stroke(); }
    else { mc.globalAlpha = 0.35; mc.lineWidth = st.s * 1.18; mc.stroke(); mc.globalAlpha = 0.6; mc.lineWidth = st.s * 1.04; mc.stroke(); mc.globalAlpha = 1; mc.lineWidth = st.s * 0.88; mc.stroke(); }
    mc.restore();
  }
  function readMask(cs, x0, y0, x1, y1) {
    var w = x1 - x0, h = y1 - y0; if (w <= 0 || h <= 0) return;
    var d = cs.mc.getImageData(x0, y0, w, h).data;
    for (var y = 0; y < h; y++) for (var x = 0; x < w; x++) cs.M[(y + y0) * cs.W + x + x0] = d[(y * w + x) * 4 + 3];
  }
  /** Distância com sinal (terra > 0, em unidades do mundo) no retângulo; as classes são lidas DMAX
   *  além dele (como o Map Scribe), e o resultado passa por um desfoque 3×3. */
  var cdBuf = null;
  function coastDistance(cs, x0, y0, x1, y1) {
    var W = cs.W, H = cs.H, rpx = cs.rpx, f = cs.f, dpx = Math.ceil(cs.DMAX / rpx) + 2;
    var rx0 = Math.max(0, x0 - dpx), ry0 = Math.max(0, y0 - dpx), rx1 = Math.min(W, x1 + dpx), ry1 = Math.min(H, y1 + dpx);
    var w = rx1 - rx0, h = ry1 - ry0; if (w <= 0 || h <= 0) return;
    var n = w * h, BIG = 1e12;
    // buffers reaproveitados entre quadros (antes: 4 arrays novos por trecho = lixo pro coletor)
    if (!cdBuf || cdBuf.n < n) cdBuf = { n: n, inn: new Float32Array(n), out: new Float32Array(n), cls: new Uint8Array(n), sd: new Float32Array(n) };
    var inn = cdBuf.inn, out = cdBuf.out, cls = cdBuf.cls;
    for (var y = 0, i = 0; y < h; y++) {
      var Y = y + ry0, wy = (cs.oy + (Y + 0.5) * rpx) / f;
      for (var x = 0; x < w; x++, i++) {
        var X = x + rx0, a = cs.M[Y * W + X];
        var land = a > 0 && a + noiseAt((cs.ox + (X + 0.5) * rpx) / f, wy) * 62 > 127;
        cls[i] = land ? 1 : 0; inn[i] = land ? BIG : 0; out[i] = land ? 0 : BIG;
      }
    }
    edt2(inn, w, h); edt2(out, w, h);
    var sd = cdBuf.sd;
    for (i = 0; i < n; i++) sd[i] = cls[i] ? Math.sqrt(inn[i]) - 0.5 : -(Math.sqrt(out[i]) - 0.5);
    var wx0 = Math.max(0, x0 - rx0), wy0 = Math.max(0, y0 - ry0), wx1 = Math.min(w, x1 - rx0), wy1 = Math.min(h, y1 - ry0);
    var DM = cs.DMAX;
    for (y = wy0; y < wy1; y++) for (x = wx0; x < wx1; x++) {
      var s = 0, m = 0;
      for (var bb = Math.max(0, y - 1); bb <= Math.min(h - 1, y + 1); bb++) for (var aa = Math.max(0, x - 1); aa <= Math.min(w - 1, x + 1); aa++) { s += sd[bb * w + aa]; m++; }
      cs.D[(y + ry0) * W + x + rx0] = Math.max(-DM, Math.min(DM, s / m * rpx));
    }
  }
  /** Pinta terra (textura + sombra na beira) e tinta/linhas/mar fundo no retângulo. */
  /** Ondas do mar aberto: tracinhos em "~" bem finos, claros e espaçados (grade com linhas alternadas
   *  deslocadas, posição sorteada por célula e ~1/3 das células vazias). x/y em unidades × f; `half`
   *  = meia espessura. Devolve o alfa da tinta. */
  function waveAt(x, y, half) {
    var row = Math.floor(y / 52), off = (row & 1) ? 48 : 0, col = Math.floor((x + off) / 96);
    var h = Math.sin(col * 127.1 + row * 311.7) * 43758.5453; h -= Math.floor(h);
    if (h < 0.25) return 0;
    var h2 = h * 7.13; h2 -= Math.floor(h2);
    var t = (x + off - col * 96 - (24 + h * 48)) / 32; if (t < -0.5 || t > 0.5) return 0;
    var ad = Math.abs(y - row * 52 - (14 + h2 * 24) - 2.4 * Math.sin(t * 6.2832)); if (ad >= half) return 0;
    return (1 - ad / half) * (1 - 4 * t * t) * 0.45;
  }
  function coastShade(cs, x0, y0, x1, y1) {
    x0 = Math.max(0, x0); y0 = Math.max(0, y0); x1 = Math.min(cs.W, x1); y1 = Math.min(cs.H, y1);
    if (x1 <= x0 || y1 <= y0) return;
    var W = cs.W, f = cs.f, rpx = cs.rpx, DMAX = cs.DMAX, L = cs.limg.data, I = cs.iimg.data, T = cs.tex, D = cs.D;
    var LINES = [[9 * f, 0.7], [21 * f, 0.5], [36 * f, 0.33], [54 * f, 0.18]];
    var lineHalf = Math.max(1.5 * f, 0.9 * rpx), shoreW = 16 * f, landFar = shoreW + 3 * rpx, seaFar = DMAX - 0.01;
    var r = 0, gg = 0, bb = 0, al = 0, waveHalf = Math.max(1, 0.9 * rpx / f), waveIn = 58 * f;
    function mix(col, aa) { if (aa <= 0) return; var na = al + aa * (1 - al); r = (r * al * (1 - aa) + col[0] * aa) / na; gg = (gg * al * (1 - aa) + col[1] * aa) / na; bb = (bb * al * (1 - aa) + col[2] * aa) / na; al = na; }
    for (var y = y0; y < y1; y++) {
      var wyM = (cs.oy + (y + 0.5) * rpx) / f;
      for (var x = x0; x < x1; x++) {
        var i = y * W + x, o = i * 4, d = D[i];
        L[o] = T[o]; L[o + 1] = T[o + 1]; L[o + 2] = T[o + 2];
        if (d > landFar) { L[o + 3] = 255; I[o + 3] = 0; continue; }
        if (d <= -seaFar) {
          L[o + 3] = 0;
          var wa0 = waveAt((cs.ox + (x + 0.5) * rpx) / f, wyM, waveHalf);
          if (wa0 <= 0) { I[o] = COAST.deep[0]; I[o + 1] = COAST.deep[1]; I[o + 2] = COAST.deep[2]; I[o + 3] = 0.16 * 255; continue; }
          r = 0; gg = 0; bb = 0; al = 0; mix(COAST.deep, 0.16); mix(COAST.line, wa0);
          I[o] = r; I[o + 1] = gg; I[o + 2] = bb; I[o + 3] = al * 255; continue;
        }
        var la = Math.max(0, Math.min(1, d / rpx + 0.5));
        if (la > 0 && d < shoreW) {
          var q2 = 1 - Math.max(0, d) / shoreW, sa = q2 * q2 * 0.5;
          L[o] += (L[o] * COAST.shore[0] - L[o]) * sa; L[o + 1] += (L[o + 1] * COAST.shore[1] - L[o + 1]) * sa; L[o + 2] += (L[o + 2] * COAST.shore[2] - L[o + 2]) * sa;
        }
        L[o + 3] = la * 255;
        r = 0; gg = 0; bb = 0; al = 0;
        var wxM = (cs.ox + (x + 0.5) * rpx) / f;
        if (d < 0) {
          var cdist = Math.min(1, -d / DMAX), fd = 1 - (1 - cdist) * (1 - cdist);
          mix(COAST.deep, fd * 0.16);
          for (var li = 0; li < 4; li++) {
            var e = Math.abs(-d - LINES[li][0]); if (e > lineHalf) continue;
            var broken = noiseAt(wxM * 2 + 77, wyM * 2 + 13);
            mix(COAST.line, (1 - e / lineHalf) * LINES[li][1] * Math.min(1, Math.max(0, broken * 3 + 1.1)));
          }
          if (-d > waveIn) { var wa = waveAt(wxM, wyM, waveHalf); if (wa > 0) mix(COAST.line, wa * Math.min(1, (-d - waveIn) / (6 * f))); }
        }
        var ed = Math.abs(d), wob = ed < 2.2 * f + rpx ? Math.max((1.25 + noiseAt(wxM + 900, wyM + 120) * 0.75) * f, 1.1 * rpx) : 0;
        if (ed < wob) mix(COAST.ink, Math.min(1, (wob - ed) / rpx));
        I[o] = r; I[o + 1] = gg; I[o + 2] = bb; I[o + 3] = al * 255;
      }
    }
    cs.lctx.putImageData(cs.limg, 0, 0, x0, y0, x1 - x0, y1 - y0);
    cs.ictx.putImageData(cs.iimg, 0, 0, x0, y0, x1 - x0, y1 - y0);
  }
  /** Trecho novo de Terra/Mar/borracha: entra na máscara e marca o retângulo pra refazer no próximo
   *  quadro (vários trechos no mesmo quadro viram um retângulo só). */
  var coastDirty = null, coastRaf = 0;
  function coastAddSegment(map, seg) {
    // A costa já está em dia até o trecho anterior (a pincelada começa sincronizando o mapa): usa a
    // atual em vez de ensureCoast — o traço ganhou pontos, a chave muda e ela refazia a costa do mapa
    // INTEIRO a cada quadro (~200 ms em mapa cheio; o "travou tudo" do pincel Mar)
    var cs = coastState && coastState.mapId === map.id ? coastState : ensureCoast(map);
    cs.mc.setTransform(1 / cs.rpx, 0, 0, 1 / cs.rpx, -cs.ox / cs.rpx, -cs.oy / cs.rpx);
    cs.mc.save(); clipPaper(cs.mc, map); maskStroke(cs.mc, seg); cs.mc.restore();
    cs.key = coastKey(map); // a máscara já tem o trecho; a distância/tinta saem no próximo quadro
    if (cs.parts) cs.parts = coastParts(map); // traço novo/maior entra na lista (pro desfazer refazer só o retângulo dele)
    var r = seg.s * 0.6 + 2 * cs.rpx, xs = [], ys = [];
    for (var i = 0; i < seg.p.length; i += 2) { xs.push(seg.p[i]); ys.push(seg.p[i + 1]); }
    var rect = [Math.floor((Math.min.apply(null, xs) - r - cs.ox) / cs.rpx), Math.floor((Math.min.apply(null, ys) - r - cs.oy) / cs.rpx),
      Math.ceil((Math.max.apply(null, xs) + r - cs.ox) / cs.rpx) + 1, Math.ceil((Math.max.apply(null, ys) + r - cs.oy) / cs.rpx) + 1];
    coastDirty = coastDirty ? [Math.min(coastDirty[0], rect[0]), Math.min(coastDirty[1], rect[1]), Math.max(coastDirty[2], rect[2]), Math.max(coastDirty[3], rect[3])] : rect;
    if (!coastRaf) coastRaf = requestAnimationFrame(function () { coastRaf = 0; flushCoast(map); });
  }
  function flushCoast(map) {
    var rc = processCoastDirty(map);
    if (terrainCache && canvas && coastState && coastState.mapId === map.id) {
      // recompõe só o retângulo refeito da costa (em px do cache), não a tela inteira
      var cs = coastState, k = terrainCache.width / (canvas.width / dpr), z = view.z * k, clip = null;
      if (rc) {
        var X0 = Math.floor((cs.ox + rc[0] * cs.rpx - view.x) * z) - 2, Y0 = Math.floor((cs.oy + rc[1] * cs.rpx - view.y) * z) - 2;
        var X1 = Math.ceil((cs.ox + rc[2] * cs.rpx - view.x) * z) + 2, Y1 = Math.ceil((cs.oy + rc[3] * cs.rpx - view.y) * z) + 2;
        clip = [Math.max(0, X0), Math.max(0, Y0), Math.min(terrainCache.width, X1), Math.min(terrainCache.height, Y1)];
        if (clip[2] <= clip[0] || clip[3] <= clip[1]) clip = 'none';
      }
      if (clip !== 'none') composeChart(terrainCache, map, view, k, null, clip);
    }
    requestDraw();
  }
  function processCoastDirty(map) {
    var cs = coastState, rc = coastDirty; coastDirty = null;
    if (coastRaf) { cancelAnimationFrame(coastRaf); coastRaf = 0; }
    if (!cs || !rc || cs.mapId !== map.id) return;
    var t0 = performance.now();
    var x0 = Math.max(0, rc[0]), y0 = Math.max(0, rc[1]), x1 = Math.min(cs.W, rc[2]), y1 = Math.min(cs.H, rc[3]);
    var dpx = Math.ceil(cs.DMAX / cs.rpx) + 2;
    readMask(cs, x0, y0, x1, y1);
    coastDistance(cs, x0 - dpx, y0 - dpx, x1 + dpx, y1 + dpx);
    coastShade(cs, x0 - dpx, y0 - dpx, x1 + dpx, y1 + dpx);
    cs.key = coastKey(map);
    var out = [x0 - dpx, y0 - dpx, x1 + dpx, y1 + dpx];
    if (GDC.ui.atlas) { var ms = performance.now() - t0, A = GDC.ui.atlas; A.coastSegMs = (A.coastSegMs || []).concat([Math.round(ms)]).slice(-200); } // medição (testes)
    return out;
  }

  // Camadas de tela da Carta (dependem da vista): tingimentos (sem recorte) e os outros traços.
  var chartMid = null; // { key, tint, other }
  function midKey(map, v, w, h) {
    var n = 0; map.strokes.forEach(function (st) { if (st.t !== 'land' && st.t !== 'sea') n += st.p ? st.p.length : 1; });
    return [map.id, v.x.toFixed(2), v.y.toFixed(2), v.z.toFixed(5), w, h, n, terrSigNoPts(map)].join('|');
  }
  function buildChartMid(map, v, W, H, tw, th) { midJobStep(map, v, W, H, tw, th, 0); }
  // Reconstrução das camadas em etapas: com `budget` (ms) pinta traços até estourar o tempo e continua
  // no quadro seguinte (o mapa mostra a imagem anterior enquanto isso); sem budget termina na hora.
  // Usa um par de canvases reserva e troca no fim, então a camada em uso nunca fica pela metade.
  var midJob = null, midSpare = null;
  function midJobStep(map, v, W, H, tw, th, budget) {
    var key = midKey(map, v, tw, th);
    if (chartMid && chartMid.key === key) { midJob = null; return true; }
    if (!midJob || midJob.key !== key) {
      var mk = function () { var cv = document.createElement('canvas'); cv.width = tw; cv.height = th; return cv; };
      var cm = midJob ? midJob.cm : null;
      if (!cm || cm.tint.width !== tw || cm.tint.height !== th) cm = { tint: mk(), other: mk() };
      var z0 = v.z * tw / W;
      [cm.tint, cm.other].forEach(function (cv) { var cc = cv.getContext('2d'); cc.setTransform(1, 0, 0, 1, 0, 0); cc.globalAlpha = 1; cc.globalCompositeOperation = 'source-over'; cc.clearRect(0, 0, tw, th); cc.setTransform(z0, 0, 0, z0, -v.x * z0, -v.y * z0); });
      midJob = { key: key, cm: cm, i: 0, z: z0 };
    }
    var job = midJob, tc = job.cm.tint.getContext('2d'), oc = job.cm.other.getContext('2d'), z = job.z, t0 = performance.now();
    while (job.i < map.strokes.length) {
      var st = map.strokes[job.i++];
      // Terra apaga as aquarelas de baixo: textura pintada no mar não reaparece quando a terra chega, e
      // passar Terra por cima de um bioma volta ao chão padrão
      // (só se já houver aquarela antes: terra pintada primeiro, o caso comum, não custa nada)
      if (st.t === 'land') { if (job.tint) { if (!st.fill) eraseTint(tc, st.s, st.p); else eraseFill(tc, st); } continue; }
      if (isTint(st.t)) { renderTintStroke(tc, st); job.tint = true; }
      else {
        // Mar/borracha apagam também as aquarelas de baixo: terra repintada depois volta limpa
        if (cutsLand(st) && job.tint) { if (!st.fill) eraseTint(tc, st.s, st.p); else eraseFill(tc, st); }
        oc.save(); clipPaper(oc, map);
        if (cutsLand(st) && st.fill) eraseFill(oc, st); else paintAny(oc, st.t === 'sea' ? Object.assign({}, st, { t: 'erase' }) : st, z);
        oc.restore();
      }
      if (budget && performance.now() - t0 > budget) return false;
    }
    // a camada antiga é solta na hora (o iPad tem teto de memória de canvas: passando dele o Safari
    // deixa canvases em branco sem aviso — não guardamos mais um par reserva do tamanho da tela)
    if (chartMid && chartMid !== job.cm) { chartMid.tint.width = chartMid.tint.height = 0; chartMid.other.width = chartMid.other.height = 0; }
    chartMid = job.cm; chartMid.key = key; midJob = null;
    return true;
  }
  /** Junta tudo no alvo: terra, tingimentos recortados pela terra, outros traços, tinta da costa. */
  var tintTmp = null;
  /** part: 'below' = terra + tingimentos; 'above' = outros traços + tinta da costa; omitido = tudo. */
  function composeChart(target, map, v, k, part, clip) {
    var cs = ensureCoast(map), c = target.getContext('2d'), z = v.z * k;
    c.setTransform(1, 0, 0, 1, 0, 0); c.globalAlpha = 1; c.globalCompositeOperation = 'source-over';
    var R = clip ? { x: clip[0], y: clip[1], w: clip[2] - clip[0], h: clip[3] - clip[1] } : { x: 0, y: 0, w: target.width, h: target.height };
    // com `clip`, só um retângulo (px do alvo) é recomposto
    if (clip) { c.save(); c.beginPath(); c.rect(R.x, R.y, R.w, R.h); c.clip(); }
    c.clearRect(R.x, R.y, R.w, R.h);
    c.imageSmoothingEnabled = true; if ('imageSmoothingQuality' in c) c.imageSmoothingQuality = 'high';
    var hasMid = chartMid && chartMid.tint.width === target.width && chartMid.tint.height === target.height;
    var world = function (cc, img) { cc.setTransform(z, 0, 0, z, -v.x * z, -v.y * z); cc.drawImage(img, cs.ox, cs.oy, cs.W * cs.rpx, cs.H * cs.rpx); cc.setTransform(1, 0, 0, 1, 0, 0); };
    var sub = function (cc, img) { cc.drawImage(img, R.x, R.y, R.w, R.h, R.x, R.y, R.w, R.h); };
    if (part !== 'above') {
      world(c, cs.landC);
      if (hasMid) {
        if (!tintTmp) tintTmp = document.createElement('canvas');
        if (tintTmp.width !== target.width || tintTmp.height !== target.height) { tintTmp.width = target.width; tintTmp.height = target.height; }
        var tt = tintTmp.getContext('2d');
        tt.save(); tt.setTransform(1, 0, 0, 1, 0, 0); tt.globalCompositeOperation = 'source-over';
        if (clip) { tt.beginPath(); tt.rect(R.x, R.y, R.w, R.h); tt.clip(); }
        tt.clearRect(R.x, R.y, R.w, R.h); sub(tt, chartMid.tint);
        tt.globalCompositeOperation = 'destination-in'; tt.imageSmoothingEnabled = true; world(tt, cs.landC);
        tt.restore();
        sub(c, tintTmp);
      }
    }
    if (part !== 'below') {
      if (hasMid) sub(c, chartMid.other);
      world(c, cs.inkC);
    }
    if (clip) c.restore();
  }
  // ---------- Aquarela: pincéis de terreno ----------
  // Pintura cartográfica em aquarela sobre o pergaminho. Cada traço vira uma MÁSCARA DE COBERTURA
  // (Float32, em blocos de 128×128 criados só onde o pincel passa, na escala "raio do pincel = 56 px")
  // feita de discos macios carimbados a cada 18% do raio; a "Força" (`st.f`) é quanto cada disco cobre.
  // A máscara é moldada por ruído orgânico (fBm 256², ancorado ao mundo): borda irregular com
  // transição gradual, respingos/fragmentos soltos na faixa de transição e leve mancha no miolo — o
  // material de baixo aparece um pouco, e biomas vizinhos se misturam. Por cima vai a textura do
  // material (assets/aquarela/*.webp, ladrilhos contínuos feitos das manchas PNG; Campo e outros sem
  // textura usam o pergaminho tingido), com escala, giro, posição e opacidade sorteados por traço
  // (semente = id), então pinceladas seguidas não repetem o padrão.
  // Desempenho: ao vivo só o retângulo em volta do trecho novo é moldado e recomposto (1×/quadro); a
  // máscara pronta de cada traço fica num cache LRU (independe de zoom e posição: arrastar, dar zoom,
  // desfazer e trocar de material reaproveitam) com teto de memória.
  var WC_TEX = ['meadow', 'sand', 'rock', 'scorched', 'grass', 'mutant', 'acid', 'ruins', 'metal', 'void'];
  var wcImgs = {}, wcThumbT = 0;
  // Campo (v3.16): textura-base própria, sem elementos identificáveis (só manchas e grão), em 3 tons;
  // o tom médio é a base, o claro e o escuro entram em manchas por cima (wcDetile). Tufos, flores e
  // pedras são a camada de decoração, separada (drawMeadowDeco).
  var WC_SRC = { meadow: 'assets/campo/base_b.webp' };
  var WC_ALT = { meadow: { b: 'assets/campo/base_a.webp', c: 'assets/campo/base_c.webp' } };
  var wcAltImgs = {};
  /** Decodifica a imagem já no carregamento (1 px desenhado num canvas à toa): sem isso, a 1ª pincelada
   *  que usa uma textura de 1024 px pagava a decodificação no meio do traço (~30–40 ms num quadro). */
  function wcWarm(img) { try { var t = document.createElement('canvas'); t.width = t.height = 1; t.getContext('2d').drawImage(img, 0, 0, 1, 1); } catch (er) { /* ignore */ } }
  /** Ao escolher um terreno, já busca o que a 1ª pincelada vai usar (textura, tons e decoração do Campo). */
  function preloadTerrain(tid) {
    if (WC_TEX.indexOf(tid) !== -1) wcImage(tid);
    var alt = WC_ALT[tid]; if (alt) { wcAltImage(alt.b); wcAltImage(alt.c); }
    if (tid === 'meadow' && typeof decoImg === 'function') Object.keys(DECO).forEach(function (cat) { DECO[cat].forEach(function (x) { decoImg(x[0]); }); });
  }
  function wcAltImage(src) {
    var e = wcAltImgs[src];
    if (!e) { e = wcAltImgs[src] = { img: new Image(), ok: false }; e.img.onload = function () { wcWarm(e.img); e.ok = true; if (chartMid) chartMid.key = ''; terrainKey = ''; requestDraw(); }; trackImg(e.img); e.img.src = src; }
    return e.ok ? e.img : null;
  }
  function wcImage(tid) {
    if (WC_TEX.indexOf(tid) === -1) return null;
    var e = wcImgs[tid];
    if (!e) {
      e = wcImgs[tid] = { img: new Image(), ok: false };
      e.img.onload = function () {
        wcWarm(e.img); e.ok = true; if (patternCache) patternCache = new WeakMap(); delete thumbCache[tid];
        if (chartMid) chartMid.key = ''; terrainKey = '';
        clearTimeout(wcThumbT); wcThumbT = setTimeout(function () { if (root && optbarEl) renderOptbar(); }, 60);
        requestDraw();
      };
      trackImg(e.img); e.img.src = WC_SRC[tid] || ('assets/aquarela/' + tid + '.webp');
    }
    return e.ok ? e.img : null;
  }

  var WC_RM = 56, WC_T = 128, WC_LUT = null, WCN = null;
  function wcLut() {
    if (WC_LUT) return WC_LUT;
    WC_LUT = new Float32Array(1025);
    for (var i = 0; i <= 1024; i++) { var q = i / 1024; WC_LUT[i] = q >= 1 ? 0 : (1 - q) * Math.exp(-2.2 * q); }
    return WC_LUT;
  }
  /** fBm de valor 256×256, contínuo nas bordas (ladrilha), esticado pra 0–1. */
  function wcNoise() {
    if (WCN) return WCN;
    var N = 256, out = new Float32Array(N * N), r = rng(91731), amp = 1;
    [64, 32, 16, 8, 4].forEach(function (per) {
      var g = N / per, lat = new Float32Array(g * g), i, x, y;
      for (i = 0; i < lat.length; i++) lat[i] = r();
      for (y = 0; y < N; y++) {
        var fy = y / per, iy = Math.floor(fy), ty = fy - iy; ty = ty * ty * (3 - 2 * ty);
        var y0 = (iy % g) * g, y1 = ((iy + 1) % g) * g;
        for (x = 0; x < N; x++) {
          var fx = x / per, ix = Math.floor(fx), tx = fx - ix; tx = tx * tx * (3 - 2 * tx);
          var x0 = ix % g, x1 = (ix + 1) % g;
          var a = lat[y0 + x0] + (lat[y0 + x1] - lat[y0 + x0]) * tx, b = lat[y1 + x0] + (lat[y1 + x1] - lat[y1 + x0]) * tx;
          out[y * N + x] += (a + (b - a) * ty) * amp;
        }
      }
      amp *= 0.55;
    });
    var lo = Infinity, hi = -Infinity, k;
    for (k = 0; k < out.length; k++) { if (out[k] < lo) lo = out[k]; if (out[k] > hi) hi = out[k]; }
    for (k = 0; k < out.length; k++) out[k] = (out[k] - lo) / (hi - lo);
    WCN = out; return out;
  }
  function tintFlow(st) { return st.f > 0 && st.f <= 1 ? st.f : 0.5; }
  function tintRadius(st) { return st.s * 0.72; }
  function tintOpacity(st) { return st.o > 0 && st.o < 1 ? st.o : 1; }
  /** Escala da textura do material (`st.ts`, controle "Textura"): 1 = 1 px da imagem por unidade do
   *  mundo. O padrão 0,4 deixa os detalhes (pedras, tufos, rachaduras) no tamanho de um mapa. */
  var WC_TS = 0.4;
  function tintTexScale(st) { return st.ts > 0 ? st.ts : WC_TS; }
  /** Variação sorteada por traço (semente = id): ruído, giro/escala/posição da textura, opacidade. */
  function wcVar(st) {
    var r = rng(hashStr(String(st.id || 'st')));
    return { seed: [r() * 256 | 0, r() * 256 | 0, r() * 256 | 0, r() * 256 | 0, r() * 256 | 0, r() * 256 | 0],
      rot: (r() - 0.5) * 0.28, sc: 0.88 + r() * 0.24, ox: r() * 1000, oy: r() * 1000, ov: 0.93 + r() * 0.07 };
  }
  /** Raio da máscara em px pra um traço visto com `z` px por unidade: a máscara acompanha a resolução
   *  da tela (24–56 px de raio, em degraus), então pincel pequeno ou mapa afastado custa pouco. */
  function wcRm(st, z) { return Math.max(24, Math.min(WC_RM, Math.ceil(tintRadius(st) * z / 8) * 8)); }
  function wcMask(st, rm) {
    rm = rm || WC_RM;
    return { rm: rm, mpx: Math.max(0.02, tintRadius(st) / rm), tiles: new Map(), carry: -1, a: 0.1 + 0.5 * tintFlow(st),
      x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  }
  function wcTileKey(tx, ty) { return (tx + 32768) * 65536 + (ty + 32768); }
  /** Disco macio em (cx, cy) px da máscara; devolve [x0, y0, x1, y1]. */
  function wcDab(mk, cx, cy) {
    var R = mk.rm, lut = wcLut(), a = mk.a, T = WC_T;
    var x0 = Math.floor(cx - R), x1 = Math.ceil(cx + R), y0 = Math.floor(cy - R), y1 = Math.ceil(cy + R);
    if (x0 < mk.x0) mk.x0 = x0; if (y0 < mk.y0) mk.y0 = y0; if (x1 > mk.x1) mk.x1 = x1; if (y1 > mk.y1) mk.y1 = y1;
    for (var ty = Math.floor(y0 / T); ty <= Math.floor(y1 / T); ty++) {
      for (var tx = Math.floor(x0 / T); tx <= Math.floor(x1 / T); tx++) {
        var key = wcTileKey(tx, ty), t = mk.tiles.get(key);
        if (!t) { t = new Float32Array(T * T); mk.tiles.set(key, t); }
        var bx = tx * T, by = ty * T, ya = Math.max(y0, by), yb = Math.min(y1, by + T - 1), xa = Math.max(x0, bx), xb = Math.min(x1, bx + T - 1);
        for (var y = ya; y <= yb; y++) {
          var dy = (y + 0.5 - cy) / R, dy2 = dy * dy; if (dy2 >= 1) continue;
          var row = (y - by) * T - bx;
          for (var x = xa; x <= xb; x++) {
            var dx = (x + 0.5 - cx) / R, q = dx * dx + dy2; if (q >= 1) continue;
            var i = row + x; t[i] += (1 - t[i]) * a * lut[(q * 1024) | 0];
          }
        }
      }
    }
    return [x0, y0, x1, y1];
  }
  /** Discos ao longo de pts (mundo), continuando o espaçamento do trecho anterior; retângulo sujo. */
  function wcSeg(mk, pts) {
    var s = 1 / mk.mpx, sp = mk.rm * 0.18, carry = mk.carry, d = null;
    var add = function (x, y) { var b = wcDab(mk, x, y); if (!d) d = b; else { d[0] = Math.min(d[0], b[0]); d[1] = Math.min(d[1], b[1]); d[2] = Math.max(d[2], b[2]); d[3] = Math.max(d[3], b[3]); } };
    if (carry < 0) { add(pts[0] * s, pts[1] * s); carry = sp; }
    for (var i = 2; i < pts.length; i += 2) {
      var x0 = pts[i - 2] * s, y0 = pts[i - 1] * s, dx = pts[i] * s - x0, dy = pts[i + 1] * s - y0, len = Math.hypot(dx, dy), t = carry;
      while (t <= len) { add(x0 + dx * t / len, y0 + dy * t / len); t += sp; }
      carry = t - len;
    }
    mk.carry = carry;
    return d;
  }
  // Moldagem (máscara → alfa): borda por ruído, fragmentos na transição, mancha leve no miolo.
  var wcShapeCv = null, wcImgData = null;
  /** Molda a região (gx0, gy0, w, h) em `wcImgData` (alfa, a partir do canto 0,0) e devolve o ImageData.
   *  Quem chama grava com putImageData direto no destino: no Safari do iPad, reaproveitar um canvas de
   *  rascunho (putImageData nele e drawImage dele, várias vezes seguidas) fazia o drawImage ler o
   *  conteúdo de outro bloco — pinceladas longas saíam em retângulos fora de lugar e duplicados. */
  function wcShapeData(mk, v, gx0, gy0, w, h) {
    if (!wcImgData || wcImgData.width < w || wcImgData.height < h) {
      var IW = Math.max(w, wcImgData ? wcImgData.width : 0), IH = Math.max(h, wcImgData ? wcImgData.height : 0);
      wcImgData = typeof ImageData !== 'undefined' ? new ImageData(IW, IH) : document.createElement('canvas').getContext('2d').createImageData(IW, IH);
    }
    var D = wcImgData.data, W = wcImgData.width, N = wcNoise(), s = v.seed, T = WC_T, ns = WC_RM / mk.rm, y, x;
    for (y = 0; y < h; y++) D.fill(0, y * W * 4, (y * W + w) * 4);
    for (var ty = Math.floor(gy0 / T); ty <= Math.floor((gy0 + h - 1) / T); ty++) {
      for (var tx = Math.floor(gx0 / T); tx <= Math.floor((gx0 + w - 1) / T); tx++) {
        var t = mk.tiles.get(wcTileKey(tx, ty)); if (!t) continue;
        var bx = tx * T, by = ty * T, ya = Math.max(gy0, by), yb = Math.min(gy0 + h - 1, by + T - 1), xa = Math.max(gx0, bx), xb = Math.min(gx0 + w - 1, bx + T - 1);
        for (y = ya; y <= yb; y++) {
          var row = (y - by) * T - bx, out = ((y - gy0) * W - gx0) * 4 + 3;
          var yn = y * ns, r1 = (((yn | 0) + s[0]) & 255) << 8, r2 = (((yn * 3 | 0) + s[2]) & 255) << 8, r3 = (((yn * 0.5 | 0) + s[4]) & 255) << 8;
          for (x = xa; x <= xb; x++) {
            var m = t[row + x]; if (m < 0.004) continue;
            var xn = x * ns, n2 = N[r2 | (((xn * 3 | 0) + s[3]) & 255)];
            var e = m + (N[r1 | (((xn | 0) + s[1]) & 255)] - 0.5) * 0.62 + (n2 - 0.5) * 0.24, al;
            if (e <= 0.34) al = 0; else if (e >= 0.62) al = 1; else { al = (e - 0.34) / 0.28; al = al * al * (3 - 2 * al); }
            if (m < 0.55 && n2 > 0.66) {
              // fragmentos soltos na faixa de transição
              var fz = m < 0.15 ? (m - 0.01) / 0.14 : m > 0.3 ? (0.55 - m) / 0.25 : 1, f = Math.min(1, (n2 - 0.66) / 0.08);
              f = f * f * (3 - 2 * f) * Math.max(0, fz) * 0.85; if (f > al) al = f;
            }
            if (al <= 0) continue;
            al *= (0.8 + 0.2 * N[r3 | (((xn * 0.5 | 0) + s[5]) & 255)]) * (m < 0.7 ? 0.45 + m * 0.786 : 1);
            D[out + x * 4] = al * 255;
          }
        }
      }
    }
    return wcImgData;
  }
  /** Máscara moldada num canvas NOVO e só dela (ver wcShapeData). */
  function wcShape(mk, v, gx0, gy0, w, h) {
    var img = wcShapeData(mk, v, gx0, gy0, w, h), cv = document.createElement('canvas');
    cv.width = w; cv.height = h; cv.getContext('2d').putImageData(img, 0, 0, 0, 0, w, h);
    return cv;
  }
  // Cache LRU das máscaras prontas (alfa), por traço; teto de memória.
  var wcCache = new Map(), wcBytes = 0, WC_BUDGET = (global.matchMedia && global.matchMedia('(pointer: coarse)').matches ? 40 : 96) * 1024 * 1024; // iPad: teto de memória de canvas menor
  function wcKey(st) { return st.id + '|' + st.p.length + '|' + st.s + '|' + tintFlow(st); }
  function wcEntry(st, mk, rm) {
    var key = wcKey(st), e = wcCache.get(key);
    // reaproveita a máscara pronta (qualquer zoom); refaz só se ficou grossa demais pra vista atual
    if (e && !(rm && e.rm < rm * 0.6)) { wcCache.delete(key); wcCache.set(key, e); return e; }
    if (e) { wcCache.delete(key); wcBytes -= e.bytes; e.cv.width = e.cv.height = 0; }
    if (!mk) { mk = wcMask(st, rm); wcSeg(mk, st.p); }
    if (!(mk.x1 >= mk.x0)) return null;
    var P = 2, gx0 = mk.x0 - P, gy0 = mk.y0 - P, w = mk.x1 - mk.x0 + 1 + 2 * P, h = mk.y1 - mk.y0 + 1 + 2 * P, v = wcVar(st);
    var cv = document.createElement('canvas'); cv.width = w; cv.height = h;
    var cc = cv.getContext('2d'), C = 256;
    for (var y = 0; y < h; y += C) for (var x = 0; x < w; x += C) {
      var cw = Math.min(C, w - x), ch = Math.min(C, h - y);
      cc.putImageData(wcShapeData(mk, v, gx0 + x, gy0 + y, cw, ch), x, y, 0, 0, cw, ch);
    }
    e = { cv: cv, gx0: gx0, gy0: gy0, w: w, h: h, mpx: mk.mpx, rm: mk.rm, bytes: w * h * 4 };
    wcCache.set(key, e); wcBytes += e.bytes;
    while (wcBytes > WC_BUDGET && wcCache.size > 1) {
      var old = wcCache.keys().next().value, oe = wcCache.get(old);
      wcCache.delete(old); wcBytes -= oe.bytes; oe.cv.width = oe.cv.height = 0;
    }
    return e;
  }
  var tintScr = null;
  function scratch(w, h) {
    if (!tintScr) tintScr = document.createElement('canvas');
    if (tintScr.width < w || tintScr.height < h) { tintScr.width = Math.max(tintScr.width, w); tintScr.height = Math.max(tintScr.height, h); }
    var c = tintScr.getContext('2d');
    c.setTransform(1, 0, 0, 1, 0, 0); c.globalCompositeOperation = 'source-over'; c.globalAlpha = 1; c.clearRect(0, 0, w, h);
    return c;
  }
  // Anti-repetição das texturas de aquarela: em escala pequena o ladrilho (≈700×500 px) se repetia em
  // grade. Por cima da textura entra uma 2ª cópia girada (~126°) e em outra escala, só onde uma máscara
  // de ruído suave (ladrilho de 256 px, ~2,6 ladrilhos da textura) deixa — as duas cópias se alternam em
  // manchas grandes e a grade some. Um canvas próprio (sem reaproveitar o rascunho com putImageData).
  var wcNoiseCv = null;

  function wcNoiseTile() {
    if (wcNoiseCv) return wcNoiseCv;
    var N = 256, R = rng(9173), cv = document.createElement('canvas'); cv.width = cv.height = N;
    var x = cv.getContext('2d'), img = x.createImageData(N, N), d = img.data;
    function lattice(g) { var a = []; for (var i = 0; i < g * g; i++) a.push(R()); return function (u, v) {
      var X = u * g, Y = v * g, i0 = Math.floor(X), j0 = Math.floor(Y), fx = X - i0, fy = Y - j0;
      fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);
      var q = function (i, j) { return a[((j % g + g) % g) * g + ((i % g + g) % g)]; };
      var t0 = q(i0, j0) + (q(i0 + 1, j0) - q(i0, j0)) * fx, t1 = q(i0, j0 + 1) + (q(i0 + 1, j0 + 1) - q(i0, j0 + 1)) * fx;
      return t0 + (t1 - t0) * fy; }; }
    var o1 = lattice(4), o2 = lattice(8), o3 = lattice(16);
    for (var j = 0; j < N; j++) for (var i = 0; i < N; i++) {
      var u = i / N, v = j / N, n = o1(u, v) * .55 + o2(u, v) * .3 + o3(u, v) * .15;
      var t = Math.max(0, Math.min(1, (n - .38) / .24)); t = t * t * (3 - 2 * t);
      var k = (j * N + i) * 4; d[k] = d[k + 1] = d[k + 2] = 255; d[k + 3] = Math.round(t * 255);
    }
    x.putImageData(img, 0, 0); wcNoiseCv = cv; return cv;
  }
  // Ladrilhos já mascarados (uma vez por material): a 2ª cópia da textura com as manchas de ruído
  // embutidas, e o tom escuro como ruído já colorido. Antes cada traço, a cada refação das camadas, fazia
  // 6 preenchimentos de área + 2 cópias num rascunho; agora são 2 preenchimentos direto no traço.
  var detileTiles = {};
  /** k > 1: a imagem entra k×k vezes reduzida (manchas do ruído a cada k ladrilhos — pros tons lisos do
   *  Campo, que não têm detalhe a perder); o padrão é desenhado k× maior. */
  function detileTile(key, img, tint, k) {
    var t = detileTiles[key]; if (t) return t;
    k = k || 1;
    var w = img ? img.width : 256, h = img ? img.height : 256, cv = document.createElement('canvas'); cv.width = w; cv.height = h;
    var g = cv.getContext('2d');
    if (img) { for (var iy = 0; iy < k; iy++) for (var ix = 0; ix < k; ix++) g.drawImage(img, ix * w / k, iy * h / k, w / k, h / k); }
    else { g.fillStyle = tint; g.fillRect(0, 0, w, h); }
    g.globalCompositeOperation = 'destination-in'; g.drawImage(wcNoiseTile(), 0, 0, w, h); // ruído ladrilhável: o ladrilho continua sem emenda
    return (detileTiles[key] = cv);
  }
  function wcDetile(sc, m, r, tid, img, ts, v) {
    var alt = WC_ALT[tid], altB = alt && wcAltImage(alt.b), altC = alt && wcAltImage(alt.c);
    var pats = sc.canvas._dpats || (sc.canvas._dpats = {}); // padrões reaproveitados por rascunho
    var pat = function (key, img2, tint, k) { return pats[key] || (pats[key] = sc.createPattern(detileTile(key, img2, tint, k), 'repeat')); };
    sc.save(); sc.setTransform(m.a, 0, 0, m.d, m.e - r.x, m.f - r.y); sc.globalCompositeOperation = 'source-atop';
    var X = -(m.e - r.x) / m.a, Y = -(m.f - r.y) / m.d, W = r.w / m.a, H = r.h / m.d;
    // 1) 2ª cópia da textura, girada ~126° e em outra escala, só nas manchas do ruído
    var kb = altB ? 2 : 1, pb = pat(tid + (altB ? ':Balt' : ':B'), altB || img, null, kb); // (os tons do Campo podem chegar depois da textura)
    var rb = v.rot + 2.2, sb = v.sc * ts * 1.23 * kb, ca = Math.cos(rb) * sb, sa = Math.sin(rb) * sb;
    pb.setTransform(new DOMMatrix([ca, sa, -sa, ca, v.ox + 417, v.oy + 229]));
    sc.fillStyle = pb; sc.fillRect(X, Y, W, H);
    // 2) variação de tom em manchas bem maiores: no Campo, o tom escuro da própria arte; nos outros, marrom neutro 15%
    var ns2 = img.width * ts * v.sc * 2.6 / 256 * 2.4;
    if (altC) {
      var pc = pat(tid + ':C', altC, null, 3), rc = v.rot - 1.1, scc = v.sc * ts * .9 * 3;
      pc.setTransform(new DOMMatrix([Math.cos(rc) * scc, Math.sin(rc) * scc, -Math.sin(rc) * scc, Math.cos(rc) * scc, v.oy + 133, v.ox + 71]));
      sc.globalAlpha = .75; sc.fillStyle = pc; sc.fillRect(X, Y, W, H);
    } else {
      var pd = pat('dark', null, 'rgba(48,32,8,.15)');
      pd.setTransform(new DOMMatrix([0, ns2, -ns2, 0, v.oy * .53 + 97, v.ox * .21]));
      sc.fillStyle = pd; sc.fillRect(X, Y, W, H);
    }
    sc.restore();
  }

  /** Máscara moldada (src, origem gx0/gy0 em px da máscara) → textura do material no rascunho.
   *  m = transformação mundo→px do alvo; lim = retângulo do alvo a que se limitar (opcional). */
  function wcPrepare(m, TW, TH, st, src, gx0, gy0, w, h, mpx, lim) {
    var k = mpx * m.a, X0 = gx0 * k + m.e, Y0 = gy0 * k + m.f;
    var x0 = Math.max(0, Math.floor(X0)), y0 = Math.max(0, Math.floor(Y0)), x1 = Math.min(TW, Math.ceil(X0 + w * k)), y1 = Math.min(TH, Math.ceil(Y0 + h * k));
    if (lim) { x0 = Math.max(x0, lim[0]); y0 = Math.max(y0, lim[1]); x1 = Math.min(x1, lim[2]); y1 = Math.min(y1, lim[3]); }
    if (x1 <= x0 || y1 <= y0) return null;
    var r = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }, sc = scratch(r.w, r.h), v = wcVar(st);
    sc.imageSmoothingEnabled = true; if ('imageSmoothingQuality' in sc) sc.imageSmoothingQuality = 'medium';
    sc.drawImage(src, 0, 0, w, h, X0 - r.x, Y0 - r.y, w * k, h * k);
    sc.setTransform(m.a, 0, 0, m.d, m.e - r.x, m.f - r.y);
    var t = terrainInfo(st.t), pat = patternFor(sc, t.id);
    if (pat && pat.setTransform && typeof DOMMatrix !== 'undefined') {
      var ts = WC_TEX.indexOf(t.id) !== -1 ? tintTexScale(st) : 1, ca = Math.cos(v.rot) * v.sc * ts, sa = Math.sin(v.rot) * v.sc * ts;
      pat.setTransform(new DOMMatrix([ca, sa, -sa, ca, v.ox, v.oy]));
    }
    sc.globalCompositeOperation = 'source-in'; sc.fillStyle = pat || t.base;
    sc.fillRect(-(m.e - r.x) / m.a, -(m.f - r.y) / m.d, r.w / m.a, r.h / m.d);
    var wimg = pat && WC_TEX.indexOf(t.id) !== -1 ? wcImage(t.id) : null;
    if (wimg && typeof DOMMatrix !== 'undefined') wcDetile(sc, m, r, t.id, wimg, tintTexScale(st), v);
    sc.setTransform(1, 0, 0, 1, 0, 0); sc.globalCompositeOperation = 'source-over';
    r.alpha = tintOpacity(st) * v.ov;
    return r;
  }
  /** Traço de aquarela inteiro em c (ctx com a transformação mundo→px). */
  function renderTintStroke(c, st) {
    if (st.fill) { paintAny(c, st, c.getTransform().a); return; }
    var e = wcEntry(st, null, wcRm(st, c.getTransform().a)); if (!e) return;
    var r = wcPrepare(c.getTransform(), c.canvas.width, c.canvas.height, st, e.cv, e.gx0, e.gy0, e.w, e.h, e.mpx, null);
    if (!r) return;
    c.save(); c.setTransform(1, 0, 0, 1, 0, 0); c.globalAlpha = r.alpha; c.globalCompositeOperation = 'source-over';
    c.drawImage(tintScr, 0, 0, r.w, r.h, r.x, r.y, r.w, r.h); c.restore();
  }
  // AO VIVO: no começo do traço o mapa é separado em "embaixo" (terra + aquarelas), "em cima" (outros
  // traços + tinta da costa) e a máscara da terra; a cada quadro só os retângulos em volta do trecho
  // novo são moldados e recompostos (embaixo + aquarela recortada pela terra + em cima).
  var liveTintBufs = null;
  function liveBuf(i, w, h) {
    liveTintBufs = liveTintBufs || [];
    var cv = liveTintBufs[i] || (liveTintBufs[i] = document.createElement('canvas'));
    if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; } else { var c = cv.getContext('2d'); c.setTransform(1, 0, 0, 1, 0, 0); c.globalAlpha = 1; c.globalCompositeOperation = 'source-over'; c.clearRect(0, 0, w, h); }
    return cv;
  }
  /** Solta os buffers do traço ao vivo (3 canvases do tamanho da tela) quando o traço termina. */
  function releaseLiveBufs() {
    (liveTintBufs || []).forEach(function (cv) { if (cv) { cv.width = 0; cv.height = 0; } });
    if (liveLayer) { liveLayer.width = 0; liveLayer.height = 0; }
    if (liveComp) { liveComp.width = 0; liveComp.height = 0; }
  }
  function startLiveTint(map, st) {
    var W = canvas.width / dpr, H = canvas.height / dpr, tw = terrainCache.width, th = terrainCache.height, k = tw / W, z = view.z * k;
    var lt = { z: z, chart: chartMode(map), mk: wcMask(st, wcRm(st, z)), v: wcVar(st) };
    lt.A = liveBuf(0, tw, th);
    if (lt.chart) {
      buildChartMid(map, view, W, H, tw, th);
      composeChart(lt.A, map, view, k, 'below');
      lt.B = liveBuf(2, tw, th); composeChart(lt.B, map, view, k, 'above');
      var cs = ensureCoast(map);
      lt.M = liveBuf(3, tw, th);
      var mc = lt.M.getContext('2d'); mc.imageSmoothingEnabled = true;
      mc.setTransform(z, 0, 0, z, -view.x * z, -view.y * z); mc.drawImage(cs.landC, cs.ox, cs.oy, cs.W * cs.rpx, cs.H * cs.rpx); mc.setTransform(1, 0, 0, 1, 0, 0);
    } else {
      lt.A.getContext('2d').drawImage(terrainCache, 0, 0);
    }
    return lt;
  }
  function liveTintSeg(lt, st, pts) {
    // em grupos de no máximo ~4 raios: um movimento rápido na diagonal não vira um retângulo enorme
    var lim = lt.mk.rm * 4 * lt.mk.mpx, i = 0, n = pts.length;
    if (n <= 2) { liveTintRect(lt, st, wcSeg(lt.mk, pts)); return; }
    while (i < n - 2) {
      var j = i + 2, x0 = pts[i], x1 = pts[i], y0 = pts[i + 1], y1 = pts[i + 1];
      while (j < n) {
        x0 = Math.min(x0, pts[j]); x1 = Math.max(x1, pts[j]); y0 = Math.min(y0, pts[j + 1]); y1 = Math.max(y1, pts[j + 1]);
        if (j > i + 2 && (x1 - x0 > lim || y1 - y0 > lim)) break;
        j += 2;
      }
      var end = Math.min(j, n);
      liveTintRect(lt, st, wcSeg(lt.mk, pts.slice(i, end)));
      i = end - 2;
    }
  }
  function liveTintRect(lt, st, d) {
    if (!d) return;
    var P = 3, gx0 = d[0] - P, gy0 = d[1] - P, w = d[2] - d[0] + 1 + 2 * P, h = d[3] - d[1] + 1 + 2 * P;
    var src = wcShape(lt.mk, lt.v, gx0, gy0, w, h);
    var m = { a: lt.z, d: lt.z, e: -view.x * lt.z, f: -view.y * lt.z }, k = lt.mk.mpx * lt.z;
    var lim = [Math.floor((d[0] - 1) * k + m.e), Math.floor((d[1] - 1) * k + m.f), Math.ceil((d[2] + 2) * k + m.e), Math.ceil((d[3] + 2) * k + m.f)];
    var r = wcPrepare(m, terrainCache.width, terrainCache.height, st, src, gx0, gy0, w, h, lt.mk.mpx, lim);
    if (!r) return;
    if (lt.M) { var sc = tintScr.getContext('2d'); sc.globalCompositeOperation = 'destination-in'; sc.drawImage(lt.M, r.x, r.y, r.w, r.h, 0, 0, r.w, r.h); sc.globalCompositeOperation = 'source-over'; }
    var c = terrainCache.getContext('2d');
    c.setTransform(1, 0, 0, 1, 0, 0); c.globalCompositeOperation = 'source-over'; c.globalAlpha = 1;
    c.clearRect(r.x, r.y, r.w, r.h);
    c.drawImage(lt.A, r.x, r.y, r.w, r.h, r.x, r.y, r.w, r.h);
    c.globalAlpha = r.alpha; c.drawImage(tintScr, 0, 0, r.w, r.h, r.x, r.y, r.w, r.h); c.globalAlpha = 1;
    if (lt.B) c.drawImage(lt.B, r.x, r.y, r.w, r.h, r.x, r.y, r.w, r.h);
  }
  /** Fim do traço: a máscara vira entrada do cache; na Carta o traço vai direto pra camada de
   *  aquarelas (sem refazer os outros traços). */
  function commitLiveTint(lt, st) {
    wcEntry(st, lt.mk); lt.mk = null;
    if (!lt.chart || !chartMid || chartMid.tint.width !== terrainCache.width || chartMid.tint.height !== terrainCache.height) return false;
    var tc = chartMid.tint.getContext('2d');
    tc.setTransform(lt.z, 0, 0, lt.z, -view.x * lt.z, -view.y * lt.z);
    renderTintStroke(tc, st);
    tc.setTransform(1, 0, 0, 1, 0, 0);
    return true;
  }

  /** Pinta as peças dos hexágonos VISÍVEIS (ctx já em coordenadas de mundo). `zz` = px por unidade. */
  function renderHexTiles(c, map, v, W, H, zz) {
    var hx = map.hex, g = hg(hx), S = STYLES[map.style] || STYLES.wasteland;
    var x0 = v.x, y0 = v.y, x1 = v.x + W / v.z, y1 = v.y + H / v.z;
    var cA, cB, rA, rB;
    if (g.flat) { cA = Math.floor((x0 - g.w) / (g.w * 0.75)); cB = Math.ceil(x1 / (g.w * 0.75)); rA = Math.floor((y0 - g.h) / g.h); rB = Math.ceil(y1 / g.h); }
    else { cA = Math.floor((x0 - g.w) / g.w); cB = Math.ceil(x1 / g.w); rA = Math.floor((y0 - g.h) / (g.h * 0.75)); rB = Math.ceil(y1 / (g.h * 0.75)); }
    cA = Math.max(0, cA); rA = Math.max(0, rA); cB = Math.min(hx.cols - 1, cB); rB = Math.min(hx.rows - 1, rB);
    var path = function (col, row) { var pts = hCorners(hx, col, row); c.beginPath(); c.moveTo(pts[0], pts[1]); for (var i = 2; i < 12; i += 2) c.lineTo(pts[i], pts[i + 1]); c.closePath(); };
    var k2 = 320 / 256 * 0.77, ca = Math.cos(0.6458), sa = Math.sin(0.6458);
    for (var r = rA; r <= rB; r++) for (var col = cA; col <= cB; col++) {
      var t = tileById(map, hx.tiles[col + ',' + r]);
      if (!t) continue;
      path(col, r);
      if (t.imageId) {
        var e = loadImage(t.imageId);
        if (e && e.img) {
          var ce = hc(hx, col, r), iw = e.img.width, ih = e.img.height, sc = Math.max(g.w / iw, g.h / ih);
          c.save(); c.clip(); c.drawImage(e.img, ce[0] - iw * sc / 2, ce[1] - ih * sc / 2, iw * sc, ih * sc); c.restore();
        } else { c.fillStyle = S.paper2; c.fill(); }
      } else if (t.terrain && isTerrainId(t.terrain)) {
        var pat = patternFor(c, t.terrain);
        if (pat && pat.setTransform && typeof DOMMatrix !== 'undefined') pat.setTransform(new DOMMatrix([320 / 256, 0, 0, 320 / 256, 0, 0]));
        c.fillStyle = pat || terrainInfo(t.terrain).base; c.fill();
        var pb = patternFor(c, t.terrain, 'b');
        if (pb && pb.setTransform && typeof DOMMatrix !== 'undefined') { pb.setTransform(new DOMMatrix([k2 * ca, k2 * sa, -k2 * sa, k2 * ca, 97, 53])); c.save(); c.globalAlpha = 0.5; c.fillStyle = pb; c.fill(); c.restore(); }
      } else {
        c.fillStyle = t.color || '#9ca3af'; c.fill();
      }
    }
    // malha + marcadores de nota + coordenadas internas
    c.save();
    c.lineWidth = 1.2 / zz; c.strokeStyle = S.grid;
    if (hx.lines) { for (var r2 = rA; r2 <= rB; r2++) for (var c2 = cA; c2 <= cB; c2++) { path(c2, r2); c.stroke(); } }
    var fs = Math.min(g.w, g.h) * 0.16;
    if (hx.coordsIn && fs * zz >= 6) {
      c.font = '600 ' + fs + 'px system-ui,sans-serif'; c.textAlign = 'center'; c.textBaseline = 'top'; c.fillStyle = S.ink; c.globalAlpha = 0.55;
      for (var r3 = rA; r3 <= rB; r3++) for (var c3 = cA; c3 <= cB; c3++) { var ce3 = hc(hx, c3, r3); c.fillText(colName(c3) + (r3 + 1), ce3[0], ce3[1] - Math.min(g.w, g.h) * 0.4); }
      c.globalAlpha = 1;
    }
    Object.keys(hx.notes).forEach(function (key) {
      var p = key.split(','), ce4 = hc(hx, Number(p[0]), Number(p[1]));
      c.beginPath(); c.arc(ce4[0], ce4[1] + Math.min(g.w, g.h) * 0.3, Math.max(2.5 / zz, Math.min(g.w, g.h) * 0.06), 0, Math.PI * 2);
      c.fillStyle = '#f59e0b'; c.fill(); c.strokeStyle = S.ink; c.lineWidth = 1 / zz; c.stroke();
    });
    c.restore();
  }

  /** Coordenadas nas bordas do mapa hexagonal (A, B... em cima/embaixo; 1, 2... nas laterais). */
  function drawHexEdgeLabels(c, map, S, v) {
    var hx = map.hex, b = mapBounds(map), step = Math.min(hg(hx).w, hg(hx).h) * v.z;
    if (!map.grid.labels || step < 14) return;
    var fs = clamp(step * 0.28, 9, 22), p0 = toScreen(0, 0, v), p1 = toScreen(b.w, b.h, v);
    c.save(); c.font = '600 ' + fs + 'px system-ui,sans-serif'; c.fillStyle = S.ink; c.textAlign = 'center'; c.textBaseline = 'middle';
    for (var i = 0; i < hx.cols; i++) { var x = toScreen(hc(hx, i, 0)[0], 0, v)[0]; c.fillText(colName(i), x, p0[1] - fs * .9); c.fillText(colName(i), x, p1[1] + fs * .9); }
    for (var j = 0; j < hx.rows; j++) { var y = toScreen(0, hc(hx, 0, j)[1], v)[1]; c.fillText(String(j + 1), p0[0] - fs * 1.1, y); c.fillText(String(j + 1), p1[0] + fs * 1.1, y); }
    c.restore();
  }

  function rgba(hex, a) { var n = parseInt(String(hex).replace('#', ''), 16) || 0; return 'rgba(' + (n >> 16 & 255) + ',' + (n >> 8 & 255) + ',' + (n & 255) + ',' + a + ')'; }
  function drawBackground(c, map, S, v, W, H) {
    var b = mapBounds(map);
    c.fillStyle = S.paper2; c.fillRect(0, 0, W, H);
    var p = toScreen(b.x, b.y, v);
    // papel: grão (js/paperTexture.js) preso ao mapa — 1 px do ladrilho = 1 unidade — + vinheta
    var paper = GDC.paperTexture ? GDC.paperTexture.pattern(c, S.paper, S.grain == null ? 1 : S.grain, v.z, -v.x * v.z, -v.y * v.z, function () { terrainKey = ''; requestDraw(); }) : null;
    var vignette = function (g) { g.addColorStop(0, rgba(S.paper2, 0)); g.addColorStop(0.55, rgba(S.paper2, 0.15)); g.addColorStop(1, rgba(S.paper2, 0.9)); return g; };
    if (map.kind !== 'radial') {
      var cxm = p[0] + b.w * v.z / 2, cym = p[1] + b.h * v.z / 2;
      c.fillStyle = paper || S.paper; c.fillRect(p[0], p[1], b.w * v.z, b.h * v.z);
      c.fillStyle = vignette(c.createRadialGradient(cxm, cym, Math.min(b.w, b.h) * v.z * 0.2, cxm, cym, Math.max(b.w, b.h) * v.z * 0.75));
      c.fillRect(p[0], p[1], b.w * v.z, b.h * v.z);
      c.strokeStyle = S.ink; c.lineWidth = Math.max(1, 3 * v.z); c.strokeRect(p[0], p[1], b.w * v.z, b.h * v.z);
    } else {
      var o = toScreen(0, 0, v);
      var R = map.radial.R * 1.12 * v.z;
      c.beginPath(); c.arc(o[0], o[1], R, 0, Math.PI * 2);
      c.fillStyle = paper || S.paper; c.fill();
      c.fillStyle = vignette(c.createRadialGradient(o[0], o[1], R * 0.1, o[0], o[1], R)); c.fill();
    }
  }

  function drawRadial(c, map, S, v, selSector) {
    var rd = map.radial, R = rd.R, o = toScreen(0, 0, v), z = v.z;
    var rad = function (deg) { return (deg - 90) * Math.PI / 180; };
    rd.rings.forEach(function (ring, ri) {
      var span = 360 / ring.sectors;
      for (var k = 0; k < ring.sectors; k++) {
        var a0 = ring.offset + k * span, a1 = a0 + span;
        var cell = ring.cells[k] || { name: '', c: null };
        var col = cell.c || ring.c || SECTOR_COLORS[(ri * 3 + k) % SECTOR_COLORS.length];
        c.beginPath();
        if (ring.sectors === 1) {
          c.arc(o[0], o[1], ring.r1 * R * z, 0, Math.PI * 2);
          if (ring.r0 > 0) c.arc(o[0], o[1], ring.r0 * R * z, Math.PI * 2, 0, true);
        } else {
          c.arc(o[0], o[1], ring.r1 * R * z, rad(a0), rad(a1));
          c.arc(o[0], o[1], ring.r0 * R * z, rad(a1), rad(a0), true);
        }
        c.closePath();
        c.globalAlpha = 0.28; c.fillStyle = col; c.fill('evenodd');
        c.globalAlpha = 1; c.strokeStyle = S.ink; c.lineWidth = Math.max(1, 2 * z); c.stroke();
        if (selSector && selSector.ring === ri && selSector.sector === k) {
          c.save(); c.strokeStyle = '#f59e0b'; c.lineWidth = Math.max(2, 6 * z); c.stroke(); c.restore();
        }
        if (cell.name) {
          var am = rad(a0 + span / 2), rm = (ring.sectors === 1 && ring.r0 === 0) ? 0 : (ring.r0 + ring.r1) / 2 * R;
          var thick = (ring.r1 - ring.r0) * R, arcLen = ring.sectors === 1 ? Math.PI * 2 * rm : span * Math.PI / 180 * rm;
          var disc = ring.sectors === 1 && ring.r0 === 0;
          var fs = (disc ? Math.min(thick * 0.3, thick * 2 * 1.5 / Math.max(4, cell.name.length), 60) : Math.min(thick * 0.22, arcLen / Math.max(4, cell.name.length) * 1.5, 46)) * z;
          if (fs >= 5) {
            c.save(); c.translate(o[0] + Math.cos(am) * rm * z, o[1] + Math.sin(am) * rm * z);
            var rot = am + Math.PI / 2; if (Math.sin(am) > 0.2) rot += Math.PI; // texto nunca de cabeça pra baixo
            if (ring.sectors > 1) c.rotate(rot);
            c.font = '700 ' + fs + "px Georgia,'Times New Roman',serif"; c.textAlign = 'center'; c.textBaseline = 'middle';
            c.lineWidth = fs * 0.22; c.strokeStyle = S.fill; c.strokeText(cell.name, 0, 0); c.fillStyle = S.ink; c.fillText(cell.name, 0, 0);
            c.restore();
          }
        }
      }
    });
    // ramais radiais (corredores) por cima dos anéis
    var sp = rd.spokes;
    if (sp.count > 0) {
      for (var i = 0; i < sp.count; i++) {
        var a = rad(sp.offset + i * 360 / sp.count);
        var x0 = o[0] + Math.cos(a) * sp.r0 * R * z, y0 = o[1] + Math.sin(a) * sp.r0 * R * z;
        var x1 = o[0] + Math.cos(a) * sp.r1 * R * z, y1 = o[1] + Math.sin(a) * sp.r1 * R * z;
        c.save(); c.lineCap = 'butt';
        c.strokeStyle = S.ink; c.lineWidth = sp.width * z + 2; c.beginPath(); c.moveTo(x0, y0); c.lineTo(x1, y1); c.stroke();
        c.strokeStyle = S.fill; c.lineWidth = Math.max(1, sp.width * z - 2); c.stroke();
        c.setLineDash([6 * Math.max(.4, z), 6 * Math.max(.4, z)]); c.strokeStyle = S.ink; c.globalAlpha = .45; c.lineWidth = 1; c.stroke();
        c.restore();
        if (sp.name && sp.width * z > 9) {
          c.save(); c.translate((x0 + x1) / 2, (y0 + y1) / 2); var rr = a; if (Math.cos(a) < 0) rr += Math.PI; c.rotate(rr);
          var f = Math.min(sp.width * z * 0.6, 22); c.font = '600 ' + f + 'px system-ui,sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillStyle = S.ink;
          c.fillText(sp.name + ' ' + (i + 1), 0, 0); c.restore();
        }
      }
    }
    // contorno externo decorado (anel de hexágonos — muralha, campo de força...)
    if (rd.dome) {
      var Rz = R * z;
      c.save(); c.strokeStyle = S.ink; c.lineWidth = Math.max(1.5, 5 * z); c.beginPath(); c.arc(o[0], o[1], Rz, 0, Math.PI * 2); c.stroke();
      var n = Math.max(24, Math.round(R / 40));
      c.lineWidth = Math.max(1, 1.5 * z); c.globalAlpha = .55;
      for (var h = 0; h < n; h++) {
        var t = h / n * Math.PI * 2, hx = o[0] + Math.cos(t) * (Rz + 14 * z), hy = o[1] + Math.sin(t) * (Rz + 14 * z), hr = 10 * z;
        if (hr < 1.5) break;
        c.beginPath(); for (var q = 0; q < 6; q++) { var qa = q / 6 * Math.PI * 2 + t; c.lineTo(hx + Math.cos(qa) * hr, hy + Math.sin(qa) * hr); } c.closePath(); c.stroke();
      }
      c.restore();
    }
  }

  function drawRegions(c, map, S, v, selId) {
    map.regions.forEach(function (rg) {
      c.save();
      c.beginPath();
      for (var i = 0; i < rg.pts.length; i += 2) { var p = toScreen(rg.pts[i], rg.pts[i + 1], v); if (i) c.lineTo(p[0], p[1]); else c.moveTo(p[0], p[1]); }
      c.closePath();
      c.globalAlpha = 0.16; c.fillStyle = rg.c; c.fill();
      c.globalAlpha = 0.9; c.strokeStyle = rg.c; c.lineWidth = Math.max(1.5, 4 * v.z);
      if (rg.dash) c.setLineDash([14 * Math.max(.5, v.z), 8 * Math.max(.5, v.z)]);
      c.stroke();
      if (selId === rg.id) { c.setLineDash([]); c.globalAlpha = 1; c.strokeStyle = '#3b82f6'; c.lineWidth = 2; c.stroke(); }
      c.restore();
    });
  }
  /** Nomes das regiões num passo separado, depois dos carimbos — senão um carimbo no meio da
   *  região (ex.: a cratera da Zona Vermelha) esconde o nome. */
  function drawRegionNames(c, map, S, v) {
    map.regions.forEach(function (rg) {
      if (rg.name) {
        var ce = centroid(rg.pts), p2 = toScreen(ce[0], ce[1], v), fs = 34 * v.z;
        if (fs >= 5) {
          c.save(); c.font = '700 ' + fs + "px Georgia,'Times New Roman',serif"; c.textAlign = 'center'; c.textBaseline = 'middle';
          c.lineWidth = fs * .2; c.strokeStyle = S.fill; var txt = rg.name.toUpperCase();
          c.strokeText(txt, p2[0], p2[1]); c.fillStyle = rg.c; c.fillText(txt, p2[0], p2[1]); c.restore();
        }
      }
    });
  }

  // ---------- Relevo: cordilheiras (peças desenhadas espalhadas ao longo do traço) ----------
  // Arte em assets/cordilheira/<conjunto>/: principais (main), preenchimento (fill), pontas (tip,
  // inicio, fim), detalhes (det) e trechos alternativos (alt), recortadas no contorno; [nome, l, a] em px
  // da arte original. assets/cordilheira/base/ é comum aos dois conjuntos e faz a transição com o
  // terreno: manchas de grama por baixo (gnd), morros gramados no pé das montanhas (foot) e
  // vegetação solta na borda (veg).
  /** Linha central suavizada (como o traço do caminho) e reamostrada a cada `step` unidades. */
  function pathCenter(pts, step) {
    var q = [], i;
    for (i = 0; i < pts.length; i += 2) q.push([pts[i], pts[i + 1]]);
    for (var it = 0; it < 3 && q.length > 2; it++) { // Chaikin
      var n = [q[0]];
      for (i = 0; i < q.length - 1; i++) { var a = q[i], b = q[i + 1]; n.push([a[0] * .75 + b[0] * .25, a[1] * .75 + b[1] * .25], [a[0] * .25 + b[0] * .75, a[1] * .25 + b[1] * .75]); }
      n.push(q[q.length - 1]); q = n;
    }
    var out = [q[0]], acc = 0;
    for (i = 1; i < q.length; i++) {
      var dx = q[i][0] - q[i - 1][0], dy = q[i][1] - q[i - 1][1], d = Math.hypot(dx, dy), s = step - acc;
      while (s <= d) { out.push([q[i - 1][0] + dx * s / d, q[i - 1][1] + dy * s / d]); s += step; }
      acc = d - (s - step);
    }
    var last = q[q.length - 1], lo = out[out.length - 1];
    if (Math.hypot(last[0] - lo[0], last[1] - lo[1]) > step * .3) out.push(last);
    return out;
  }
  var RANGE_SETS = {"1":{"det":[["det_01",229,86],["det_02",224,73],["det_03",190,72],["det_04",204,95]],"tip":[["tip_01",239,88],["tip_02",254,103],["tip_03",238,59]],"fim":[["fim_01",295,78]],"inicio":[["inicio_01",303,101]],"fill":[["fill_01",239,83],["fill_02",266,99],["fill_03",245,89],["fill_04",240,89],["fill_05",211,80],["fill_06",222,69]],"main":[["main_01",457,193],["main_02",362,165],["main_03",331,204],["main_04",330,179],["main_05",390,161],["main_06",318,153],["main_07",382,153],["main_08",361,159]],"alt":[["alt_01",403,101],["alt_02",422,107]]},"2":{"det":[["det_01",213,79],["det_02",163,76],["det_03",180,101],["det_04",197,130]],"tip":[["tip_01",170,61],["tip_02",210,84],["tip_03",236,128]],"fill":[["fill_01",249,77],["fill_02",236,93],["fill_03",252,99],["fill_04",227,96],["fill_05",250,87],["fill_06",221,83]],"main":[["main_01",419,181],["main_02",344,156],["main_03",398,187],["main_04",318,175],["main_05",363,143],["main_06",392,150],["main_07",444,138],["main_08",327,147]],"alt":[["alt_01",566,152],["alt_02",567,140]]}};
  var RANGE_BASE = {"gnd":[["gnd_01",1459,341],["gnd_02",821,352],["gnd_03",770,327],["gnd_04",819,331],["gnd_05",804,341]],"foot":[["foot_01",258,128],["foot_02",280,128],["foot_03",293,128],["foot_04",297,128],["foot_05",317,150],["foot_06",239,99]],"veg":[["veg_01",186,64],["veg_02",164,72],["veg_03",164,82],["veg_04",159,66],["veg_05",187,80],["veg_06",102,106],["veg_07",193,110],["veg_08",206,95]]};
  var RELIEF_KINDS = { range: 'Cordilheira', range2: 'Cordilheira verde' };
  var RANGE_KIND_SET = { range: '1', range2: '2' }, RANGE_PX = 0.55, rangeImgs = {}, rangeVer = 0, reliefCache = {};
  function isRelief(kind) { return !!RANGE_KIND_SET[kind]; }
  function rangeImg(set, id) {
    var k = set + '/' + id, e = rangeImgs[k];
    if (!e) {
      e = rangeImgs[k] = { img: new Image(), ok: false };
      e.img.onload = function () { e.ok = true; rangeVer++; requestDraw(); };
      trackImg(e.img); e.img.src = 'assets/cordilheira/' + k + '.webp';
    }
    return e.ok ? e.img : null;
  }
  /** Monta a cordilheira (só geometria; as imagens entram em renderRange). `pa.d` = densidade (1 = padrão).
   *  As peças ficam sempre de pé (arte 3/4, luz da esquerda): o traço só diz por onde a serra passa.
   *  Camadas, de baixo pra cima: manchas de grama (transição com o terreno), morros do pé, e então
   *  montanhas, preenchimento e vegetação ordenados pela base — fileira de picos atrás, espinha no
   *  meio, morros e plantas na frente. */
  function rangeGeom(pa) {
    var set = RANGE_KIND_SET[pa.kind], M = RANGE_SETS[set], step = 4, c = pathCenter(pa.pts, step), n = c.length;
    if (n < 2) return null;
    var D = Math.max(.4, Math.min(2, Number(pa.d) || 1)), P = Math.min(1, D);
    var R = rng(hashStr(pa.id)), L = (n - 1) * step, items = [], last = {};
    function at(s) {
      // tangente numa janela larga (~±40 unidades): espaçamento e lados estáveis nas curvas
      var i = Math.max(0, Math.min(n - 1, Math.round(s / step))), a = c[Math.max(0, i - 10)], b = c[Math.min(n - 1, i + 10)];
      var tx = b[0] - a[0], ty = b[1] - a[1], tl = Math.hypot(tx, ty) || 1;
      return { x: c[i][0], y: c[i][1], tx: tx / tl, ty: ty / tl };
    }
    function pick(lib, cat) {
      var arr = lib[cat] || lib.tip, j = Math.floor(R() * arr.length), lk = (lib === RANGE_BASE ? 'b' : '') + cat;
      if (arr.length > 1 && j === last[lk]) j = (j + 1) % arr.length;
      last[lk] = j; return arr[j];
    }
    function prof(s) { return L < 200 ? 1 : .72 + .28 * Math.pow(Math.sin(Math.PI * Math.max(0, Math.min(1, s / L))), .6); }
    // off > 0 = pra frente (lado do traço voltado pra baixo da tela), off < 0 = pra trás
    function put(cat, s, off, mul, layer) {
      var base = cat === 'gnd' || cat === 'foot' || cat === 'veg', pc = pick(base ? RANGE_BASE : M, cat), q = at(s);
      var sc = RANGE_PX * mul * (.85 + R() * .35) * prof(s);
      var fx = -q.ty, fy = q.tx; if (fy < 0 || (fy === 0 && fx < 0)) { fx = -fx; fy = -fy; }
      var it = { set: base ? 'base' : set, id: pc[0], w: pc[1] * sc, h: pc[2] * sc, ay: cat === 'gnd' ? .55 : .86, L: layer || 2,
        x: q.x + fx * off + (R() - .5) * 8, y: q.y + fy * off + (R() - .5) * 8 };
      items.push(it); return { it: it, q: q };
    }
    /** Passo ao longo do traço pra próxima peça encostar nesta: na horizontal pela largura, na
     *  vertical pela faixa da base (as montanhas se empilham como fileiras em 3/4). */
    function stepFor(it, q, k) {
      var ex = it.w * k / D, ey = it.h * k * .8 / D;
      return Math.max(10, 1 / Math.sqrt(Math.pow(q.tx / ex, 2) + Math.pow(q.ty / ey, 2)));
    }
    var mainW = 360 * RANGE_PX, s, e, cat, r0;
    // 0) transição com o terreno: manchas de grama de ponta a ponta, por baixo de tudo
    for (s = 0; s <= L; ) { r0 = put('gnd', s, mainW * (.04 + (R() - .5) * .08), .46, 0); s += Math.max(20, stepFor(r0.it, r0.q, .45) * D); }
    // 1) morros gramados no pé: na frente da espinha e, mais esparsos, atrás
    for (s = mainW * .1; s < L - mainW * .05; ) {
      r0 = put('foot', s, mainW * (.06 + R() * .08), .9, 1);
      if (R() < .5 * P) put('foot', s + (R() - .5) * mainW * .4, -mainW * (.14 + R() * .08), .8, 1);
      s += stepFor(r0.it, r0.q, .55 + R() * .2);
    }
    // 2) espinha (peças principais, menores nas pontas)
    r0 = put(M.inicio ? 'inicio' : 'tip', 0, 0, .9); s = stepFor(r0.it, r0.q, .45);
    while (s < L - 30) {
      e = s / L; cat = (e < .08 || e > .92) ? 'fill' : (R() < .12 ? 'alt' : 'main');
      r0 = put(cat, s, 0, cat === 'main' ? 1.05 : .95);
      s += stepFor(r0.it, r0.q, .5 + R() * .15);
    }
    if (L > 60) put(M.fim ? 'fim' : 'tip', L, 0, .9);
    // fileira de trás: picos um pouco menores, encaixados entre os da espinha (dá volume e altura)
    for (s = mainW * .35; s < L - mainW * .35; ) {
      r0 = put(R() < .8 ? 'main' : 'fill', s, -mainW * (.16 + R() * .1), .82);
      s += stepFor(r0.it, r0.q, .95 + R() * .5);
    }
    // frente: morros de preenchimento, e mais à frente vegetação e rochas soltas (sobe pro terreno)
    for (s = mainW * .2; s < L - mainW * .15; ) {
      r0 = put('fill', s, mainW * (.12 + R() * .1), .78);
      if (R() < .7 * P) put('veg', s + (R() - .5) * mainW * .5, mainW * (.26 + R() * .16), .8);
      if (R() < .2 * P) put('det', s + (R() - .5) * mainW * .4, mainW * (.3 + R() * .12), .72);
      s += stepFor(r0.it, r0.q, .75 + R() * .5);
    }
    // vegetação também atrás e nas pontas, pra a serra não terminar seca
    for (s = 0; s <= L; s += mainW * (.5 + R() * .5) / D) if (R() < .45 * P) put('veg', s, -mainW * (.3 + R() * .12), .7);
    put('veg', -mainW * .05, mainW * .1, .75); if (L > 60) put('veg', L + mainW * .05, mainW * .1, .75);
    items.sort(function (a, b) { return a.L - b.L || a.y - b.y; });
    var x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    items.forEach(function (it) {
      x0 = Math.min(x0, it.x - it.w / 2); x1 = Math.max(x1, it.x + it.w / 2);
      y0 = Math.min(y0, it.y - it.h * it.ay); y1 = Math.max(y1, it.y + it.h * (1 - it.ay));
    });
    return { items: items, bx: x0 - 4, by: y0 - 4, bw: x1 - x0 + 8, bh: y1 - y0 + 8 };
  }
  function renderRange(g, r) {
    var cv = document.createElement('canvas');
    cv.width = Math.max(1, Math.ceil(g.bw * r)); cv.height = Math.max(1, Math.ceil(g.bh * r));
    var c = cv.getContext('2d'), all = true;
    c.setTransform(r, 0, 0, r, -g.bx * r, -g.by * r); c.imageSmoothingQuality = 'high';
    g.items.forEach(function (it) {
      var im = rangeImg(it.set, it.id);
      if (!im) { all = false; return; }
      c.globalAlpha = it.L === 0 ? .9 : 1; // manchas de grama um pouco transparentes: o terreno aparece por baixo
      c.drawImage(im, it.x - it.w / 2, it.y - it.h * it.ay, it.w, it.h); // base da peça sobre o caminho
    });
    cv.complete = all;
    return cv;
  }
  /** Desenha um relevo na tela (canvas em coordenadas de mundo, refeito só quando o traço, a
   *  densidade, as imagens carregadas ou a resolução — zoom em potências de 2 — mudam). `k` = px de tela por px CSS. */
  function drawRelief(c, pa, v, k) {
    var key = pa.kind + '|' + pa.pts.join(',') + '|' + (pa.d || 1), e = reliefCache[pa.id];
    if (!e || e.key !== key) { e = reliefCache[pa.id] = { key: key, g: rangeGeom(pa), cv: null, r: 0, tex: '' }; }
    var g = e.g; if (!g) return;
    var tex = e.cv && e.cv.complete ? e.tex : 'v' + rangeVer;
    var r = Math.min(4, Math.pow(2, Math.ceil(Math.log2(Math.max(v.z * k, 1 / 16))))); // a arte tem ~2 px por unidade: mais que 4× não ganha nitidez
    var maxR = Math.sqrt(6e6 / (g.bw * g.bh)); // teto de ~24 MB por relevo (memória do iPad)
    r = Math.min(r, Math.max(1 / 16, Math.pow(2, Math.floor(Math.log2(maxR)))));
    if (!e.cv || e.r !== r || e.tex !== tex) { var t0 = performance.now(); e.cv = renderRange(g, r); e.r = r; e.tex = tex; if (GDC.ui && GDC.ui.atlas) GDC.ui.atlas.lastReliefMs = Math.round(performance.now() - t0); }
    var p = toScreen(g.bx, g.by, v);
    c.drawImage(e.cv, p[0], p[1], g.bw * v.z, g.bh * v.z);
  }

  function drawPaths(c, map, S, v, selId) {
    var dk = c.getTransform ? c.getTransform().a : 1;
    map.paths.forEach(function (pa) {
      var pts = [];
      for (var i = 0; i < pa.pts.length; i += 2) { var p = toScreen(pa.pts[i], pa.pts[i + 1], v); pts.push(p[0], p[1]); }
      c.save();
      var z = v.z, u = Math.max(0.35, 2 * z);
      if (isRelief(pa.kind)) drawRelief(c, pa, v, dk);
      else { drawPathPts(c, pts, true); strokePathKind(c, pa.kind, u); }
      if (selId === pa.id) {
        // alças de edição: pontos (arrastar move; duplo clique apaga) e meios dos trechos (arrastar cria)
        c.strokeStyle = '#c42a3c'; c.lineWidth = 1.5; c.setLineDash([4, 4]); drawPathPts(c, pts, true); c.stroke(); c.setLineDash([]);
        for (var hi = 0; hi + 3 < pts.length; hi += 2) {
          c.beginPath(); c.arc((pts[hi] + pts[hi + 2]) / 2, (pts[hi + 1] + pts[hi + 3]) / 2, 3.5, 0, Math.PI * 2);
          c.fillStyle = 'rgba(255,255,255,.85)'; c.fill(); c.strokeStyle = '#c42a3c'; c.lineWidth = 1.2; c.stroke();
        }
        for (hi = 0; hi < pts.length; hi += 2) {
          c.beginPath(); c.arc(pts[hi], pts[hi + 1], 5.5, 0, Math.PI * 2);
          c.fillStyle = '#fff'; c.fill(); c.strokeStyle = '#c42a3c'; c.lineWidth = 2; c.stroke();
        }
      }
      c.restore();
      if (pa.name && pts.length >= 4) {
        var m = Math.floor(pts.length / 4) * 2, fs = 22 * z;
        if (fs >= 5) {
          var ang = Math.atan2(pts[m + 1] - pts[m - 1 < 0 ? 1 : m - 1], pts[m] - pts[m - 2 < 0 ? 0 : m - 2]);
          if (Math.cos(ang) < 0) ang += Math.PI;
          c.save(); c.translate(pts[m], pts[m + 1]); c.rotate(ang); c.font = 'italic 600 ' + fs + "px Georgia,serif"; c.textAlign = 'center'; c.textBaseline = 'bottom';
          c.lineWidth = fs * .2; c.strokeStyle = S.fill; c.strokeText(pa.name, 0, -6 * z); c.fillStyle = pa.kind === 'river' ? '#1e4f73' : S.ink; c.fillText(pa.name, 0, -6 * z); c.restore();
        }
      }
    });
  }

  function loadImage(id) {
    if (imgCache[id] || !GDC.imageStore) return imgCache[id] || null;
    imgCache[id] = { img: null, loading: true };
    loadN++; loadingUpdate();
    GDC.imageStore.getURL(id).then(function (url) {
      loadN = Math.max(0, loadN - 1); loadingUpdate();
      if (!url) { imgCache[id] = { img: null, missing: true }; return; }
      var im = new Image(); im.onload = function () { if (typeof wcWarm === 'function') wcWarm(im); imgCache[id] = { img: im }; terrainKey = ''; stampVer++; requestDraw(); }; trackImg(im); im.src = url;
    });
    return imgCache[id];
  }

  function drawStamp(c, st, S, v, selected, handlesOnly) {
    var p = toScreen(st.x, st.y, v), unit = STAMP_UNIT * st.s * v.z;
    if (unit < 0.8) return;
    if (!handlesOnly) {
    c.save(); c.translate(p[0], p[1]); c.rotate(st.r * Math.PI / 180);
    if (st.o > 0 && st.o < 1) c.globalAlpha *= st.o;
    if (st.fx || st.fy) c.scale(st.fx ? -1 : 1, st.fy ? -1 : 1); // espelhar (no eixo da estampa, depois do giro)
    if (LIB_ITEM[st.k]) {
      var le = libImage(st.k);
      if (le) {
        var li = le.img, lw = li.width, lh = li.height, lsc = unit * 2 / Math.max(lw, lh), dk = Math.hypot(c.getTransform().a, c.getTransform().b) || 1; // dk = px do canvas por px CSS
        c.drawImage(stampMip(le, li, unit * 2 * dk), -lw * lsc / 2, -lh * lsc / 2, lw * lsc, lh * lsc);
      }
      else { c.strokeStyle = 'rgba(0,0,0,.25)'; c.setLineDash([3, 3]); c.strokeRect(-unit * .6, -unit * .6, unit * 1.2, unit * 1.2); }
    } else if (PACK_BR[st.k]) {
      var pimg = packImage(st.k);
      if (pimg) { var pe = packImgs[st.k]; if (!pe.mips) pe.mips = []; var pw = pimg.width, ph = pimg.height, psc = unit * 2 / Math.max(pw, ph); c.drawImage(stampMip(pe, pimg, unit * 2 * (Math.hypot(c.getTransform().a, c.getTransform().b) || 1)), -pw * psc / 2, -ph * psc / 2, pw * psc, ph * psc); }
    } else if (st.k === 'image' && st.imageId) {
      var e = loadImage(st.imageId);
      if (e && e.img) { // imagem do usuário (pode ser uma foto enorme): desenhada de um mipmap, não da original
        if (!e.mips) e.mips = [];
        var w = e.img.width, h = e.img.height, sc = unit * 2 / Math.max(w, h), dk2 = Math.hypot(c.getTransform().a, c.getTransform().b) || 1;
        c.drawImage(stampMip(e, e.img, unit * 2 * dk2), -w * sc / 2, -h * sc / 2, w * sc, h * sc); }
      else { c.strokeStyle = S.ink; c.setLineDash([3, 3]); c.strokeRect(-unit, -unit, unit * 2, unit * 2); }
    } else {
      var def = STAMPS[st.k] || STAMPS.poi;
      c.scale(unit, unit);
      c.lineWidth = Math.min(0.12, 1.6 / unit); c.lineJoin = 'round'; c.lineCap = 'round'; c.strokeStyle = S.ink;
      def.draw(c, S.ink, st.c || S.fill);
    }
    c.restore();
    }
    if (selected) {
      // moldura gira junto + alças (mesmo padrão do Designer de Cartas): ● em cima gira (Shift = 15°),
      // ■ no canto escala
      var hd = stampHandles(st, v);
      c.save(); c.translate(p[0], p[1]); c.rotate(st.r * Math.PI / 180);
      c.strokeStyle = '#3b82f6'; c.lineWidth = 1.5; c.setLineDash([4, 3]); c.strokeRect(-hd.box, -hd.box, hd.box * 2, hd.box * 2);
      c.setLineDash([]); c.beginPath(); c.moveTo(0, -hd.box); c.lineTo(0, -hd.box - 18); c.stroke();
      c.restore();
      c.save(); c.fillStyle = '#fff'; c.strokeStyle = '#3b82f6'; c.lineWidth = 2;
      c.beginPath(); c.arc(hd.rot[0], hd.rot[1], 6, 0, Math.PI * 2); c.fill(); c.stroke();
      c.fillRect(hd.scl[0] - 5, hd.scl[1] - 5, 10, 10); c.strokeRect(hd.scl[0] - 5, hd.scl[1] - 5, 10, 10);
      c.restore();
    }
  }
  /** Posições (em px de tela) das alças do carimbo selecionado. */
  function stampHandles(st, v) {
    var p = toScreen(st.x, st.y, v), box = Math.max(10, STAMP_UNIT * st.s * v.z * 1.15), a = st.r * Math.PI / 180;
    var rot = function (x, y) { return [p[0] + x * Math.cos(a) - y * Math.sin(a), p[1] + x * Math.sin(a) + y * Math.cos(a)]; };
    return { box: box, c: p, rot: rot(0, -box - 18), scl: rot(box, box) };
  }

  function labelMetrics(l) {
    var st = LABEL_STYLES[l.style] || LABEL_STYLES.place;
    var text = st.upper ? l.text.toUpperCase() : l.text;
    return { st: st, text: text, px: st.px * l.size };
  }
  var labelWidths = {}, labelWidthsN = 0;
  /** Desenha o texto do rótulo centrado em (0,0) no contexto g, com fonte de fs px; devolve a largura total. */
  function paintLabelText(g, m, l, S, fs) {
    g.font = m.st.weight + ' ' + fs + 'px ' + m.st.font; g.textBaseline = 'middle'; g.textAlign = 'center';
    var spacing = m.st.spacing * fs;
    // larguras das letras medidas uma vez por texto/fonte (a 100 px) e escaladas
    var wk = m.st.weight + '|' + m.st.font + '|' + m.text, base = labelWidths[wk];
    if (!base) {
      g.font = m.st.weight + ' 100px ' + m.st.font; base = labelWidths[wk] = m.text.split('').map(function (ch) { return g.measureText(ch).width; });
      g.font = m.st.weight + ' ' + fs + 'px ' + m.st.font;
      if (++labelWidthsN > 400) { labelWidths = {}; labelWidthsN = 0; }
    }
    var widths = base.map(function (w) { return w * fs / 100 + spacing; });
    var total = widths.reduce(function (a, b) { return a + b; }, 0) - spacing;
    g.lineJoin = 'round'; g.lineWidth = Math.max(2, fs * 0.22); g.strokeStyle = S.fill; g.fillStyle = l.c || S.ink;
    var drawChars = function (place) {
      var acc = -total / 2;
      m.text.split('').forEach(function (ch, i) { var w = widths[i]; place(ch, acc + (w - spacing) / 2); acc += w; });
    };
    if (Math.abs(l.curve) < 0.02) {
      drawChars(function (ch, x) { g.strokeText(ch, x, 0); }); drawChars(function (ch, x) { g.fillText(ch, x, 0); });
    } else {
      // texto ao longo de um arco: curve 1 = meia volta; positivo curva pra cima
      var R = total / (Math.abs(l.curve) * Math.PI), dir = l.curve > 0 ? 1 : -1;
      var place = function (fn) {
        drawChars(function (ch, x) { var a = x / R; g.save(); g.translate(Math.sin(a) * R, dir * (R - Math.cos(a) * R)); g.rotate(dir * a); fn(ch); g.restore(); });
      };
      place(function (ch) { g.strokeText(ch, 0, 0); }); place(function (ch) { g.fillText(ch, 0, 0); });
    }
    return total;
  }
  function labelTotal(m, fs) {
    var base = labelWidths[m.st.weight + '|' + m.st.font + '|' + m.text]; if (!base) return null;
    return base.reduce(function (a, w) { return a + w * fs / 100 + m.st.spacing * fs; }, 0) - m.st.spacing * fs;
  }
  // Rótulos prontos em imagem (por texto, estilo, cor, curva e nível de tamanho em 1/4 de oitava):
  // desenhar letra por letra com contorno a cada quadro era o que mais pesava no arrasto e no zoom.
  var labelBmp = new Map();
  function labelBitmap(m, l, S, fs, dk) {
    var fb = Math.pow(2, Math.round(Math.log2(fs) * 4) / 4), key = [m.text, l.style, l.c || '', S.fill, S.ink, l.curve.toFixed(2), fb.toFixed(3), dk].join('|'), e = labelBmp.get(key);
    if (e) { labelBmp.delete(key); labelBmp.set(key, e); return e; }
    var tot = labelTotal(m, fb); if (tot == null) return null; // larguras ainda não medidas: o 1º quadro desenha direto
    var bend = Math.abs(l.curve) < 0.02 ? 0 : tot * Math.min(1, Math.abs(l.curve)) * .7;
    var w = tot + fb * 2, h = fb * 2.2 + bend * 2, cv = document.createElement('canvas');
    cv.width = Math.max(1, Math.ceil(w * dk)); cv.height = Math.max(1, Math.ceil(h * dk));
    var g = cv.getContext('2d'); g.setTransform(dk, 0, 0, dk, w * dk / 2, h * dk / 2); paintLabelText(g, m, l, S, fb);
    e = { cv: cv, w: w, h: h, fb: fb }; labelBmp.set(key, e);
    while (labelBmp.size > 160) labelBmp.delete(labelBmp.keys().next().value);
    return e;
  }
  var labelWidths = {}, labelWidthsN = 0;
  function drawLabel(c, l, S, v, selected) {
    var m = labelMetrics(l), fs = m.px * v.z;
    if (fs < 3) return;
    var p = toScreen(l.x, l.y, v);
    // fora da tela (com folga do tamanho do texto): não desenha
    var cw = c.canvas.width / (c.getTransform().a || 1), chh = c.canvas.height / (c.getTransform().d || 1), ext = fs * (m.text.length * .7 + 2);
    if (!selected && (p[0] < -ext || p[1] < -ext || p[0] > cw + ext || p[1] > chh + ext)) return;
    c.save(); c.translate(p[0], p[1]); c.rotate(l.r * Math.PI / 180);
    var dk = Math.round((Math.hypot(c.getTransform().a, c.getTransform().b) || 1) * 4) / 4, total;
    var bm = fs <= 400 && labelBitmap(m, l, S, fs, dk);
    if (bm) { var k = fs / bm.fb; c.drawImage(bm.cv, -bm.w * k / 2, -bm.h * k / 2, bm.w * k, bm.h * k); total = labelTotal(m, fs); }
    else total = paintLabelText(c, m, l, S, fs);
    if (selected) { c.strokeStyle = '#3b82f6'; c.lineWidth = 1.5; c.setLineDash([4, 3]); c.strokeRect(-total / 2 - 6, -fs * .7, total + 12, fs * 1.4); }
    c.restore();
  }

  function drawCompass(c, map, S, v, selected) {
    var cp = map.compass; if (!cp.on) return;
    var p = toScreen(cp.x, cp.y, v), R = cp.size * v.z;
    if (R < 6) return;
    c.save(); c.translate(p[0], p[1]);
    c.strokeStyle = S.ink; c.lineWidth = Math.max(1, R * 0.02);
    c.beginPath(); c.arc(0, 0, R * 0.78, 0, Math.PI * 2); c.stroke();
    c.beginPath(); c.arc(0, 0, R * 0.7, 0, Math.PI * 2); c.stroke();
    for (var t = 0; t < 32; t++) { var a = t / 32 * Math.PI * 2, r0 = t % 4 ? .72 : .66; c.beginPath(); c.moveTo(Math.cos(a) * R * r0, Math.sin(a) * R * r0); c.lineTo(Math.cos(a) * R * .78, Math.sin(a) * R * .78); c.stroke(); }
    var star = function (n, outer, inner, rot, fillA, fillB) {
      for (var k = 0; k < n; k++) {
        var a = rot + k * Math.PI * 2 / n, aL = a - Math.PI / n, aR = a + Math.PI / n;
        c.beginPath(); c.moveTo(0, 0); c.lineTo(Math.cos(a) * outer, Math.sin(a) * outer); c.lineTo(Math.cos(aL) * inner, Math.sin(aL) * inner); c.closePath(); c.fillStyle = fillA; c.fill(); c.stroke();
        c.beginPath(); c.moveTo(0, 0); c.lineTo(Math.cos(a) * outer, Math.sin(a) * outer); c.lineTo(Math.cos(aR) * inner, Math.sin(aR) * inner); c.closePath(); c.fillStyle = fillB; c.fill(); c.stroke();
      }
    };
    star(4, R * 0.62, R * 0.12, -Math.PI / 4, S.fill, S.ink);
    star(4, R * 0.95, R * 0.15, -Math.PI / 2, S.ink, S.fill);
    var fs = R * 0.22; c.font = '700 ' + fs + "px Georgia,serif"; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.lineWidth = fs * .2; c.strokeStyle = S.fill;
    [['N', 0, -1.12], ['S', 0, 1.12], ['L', 1.12, 0], ['O', -1.12, 0]].forEach(function (d) { c.strokeText(d[0], d[1] * R, d[2] * R); c.fillStyle = S.ink; c.fillText(d[0], d[1] * R, d[2] * R); });
    c.restore();
    if (selected) { c.save(); c.strokeStyle = '#3b82f6'; c.lineWidth = 1.5; c.setLineDash([4, 3]); c.strokeRect(p[0] - R * 1.3, p[1] - R * 1.3, R * 2.6, R * 2.6); c.restore(); }
  }

  /** Grade cartesiana na superfície do mapa (js/paperTexture.js), por baixo do conteúdo. Unidade:
   *  1/5 do quadrante no mapa-múndi (a linha forte cai na divisa dos quadrantes A1, B2...); no
   *  hexagonal, o lado do hexágono; no radial, 1/20 do raio. */
  function drawSurfaceGrid(c, map, S, v, W, H) {
    if (!GDC.paperTexture || !GDC.paperTexture.drawGrid) return;
    var b = mapBounds(map);
    var unit = map.kind === 'world' ? (map.grid.cell || 100) / 5 : map.kind === 'hex' ? (map.hex.size || 60) : Math.max(5, Math.round(map.radial.R / 20));
    var o = toScreen(0, 0, v);
    c.save();
    if (map.kind === 'radial') { c.beginPath(); c.arc(o[0], o[1], map.radial.R * 1.12 * v.z, 0, Math.PI * 2); c.clip(); }
    GDC.paperTexture.drawGrid(c, { z: v.z, ox: o[0], oy: o[1], x0: b.x, y0: b.y, x1: b.x + b.w, y1: b.y + b.h, W: W, H: H, unit: unit, color: S.grid });
    c.restore();
  }

  function drawGrid(c, map, S, v, W, H) {
    if (map.kind !== 'world' || !map.grid.on) return;
    var cell = map.grid.cell, b = mapBounds(map);
    var step = cell * v.z;
    if (step < 4) return;
    c.save(); c.strokeStyle = S.grid; c.lineWidth = 1;
    var p0 = toScreen(0, 0, v), p1 = toScreen(b.w, b.h, v);
    if (map.grid.shape === 'hex') { drawHexGrid(c, map, S, v, W, H, p0, p1); c.restore(); return; }
    c.beginPath();
    for (var x = 0; x <= b.w + 0.01; x += cell) { var sx = Math.round(p0[0] + x * v.z) + .5; c.moveTo(sx, p0[1]); c.lineTo(sx, p1[1]); }
    for (var y = 0; y <= b.h + 0.01; y += cell) { var sy = Math.round(p0[1] + y * v.z) + .5; c.moveTo(p0[0], sy); c.lineTo(p1[0], sy); }
    c.stroke();
    if (map.grid.labels && step >= 16) {
      var fs = clamp(step * 0.3, 9, 22);
      c.font = '600 ' + fs + 'px system-ui,sans-serif'; c.fillStyle = S.ink; c.textAlign = 'center'; c.textBaseline = 'middle';
      var cols = Math.ceil(b.w / cell), rows = Math.ceil(b.h / cell);
      for (var i = 0; i < cols; i++) { var cx = p0[0] + (i + .5) * step; c.fillText(colName(i), cx, p0[1] - fs * .9); c.fillText(colName(i), cx, p1[1] + fs * .9); }
      for (var j = 0; j < rows; j++) { var cy = p0[1] + (j + .5) * step; c.fillText(String(j + 1), p0[0] - fs * 1.1, cy); c.fillText(String(j + 1), p1[0] + fs * 1.1, cy); }
    }
    c.restore();
  }

  function drawHexGrid(c, map, S, v, W, H, p0, p1) {
    var cell = map.grid.cell, d = hexDims(cell), b = mapBounds(map);
    var cols = Math.ceil(b.w / d.w), rows = Math.ceil((b.h - d.h / 4) / d.dy);
    // só os hexágonos visíveis (mapa grande com célula pequena teria dezenas de milhares)
    var vx0 = v.x, vy0 = v.y, vx1 = v.x + W / v.z, vy1 = v.y + H / v.z;
    var rA = Math.max(0, Math.floor((vy0 - d.h) / d.dy)), rB = Math.min(rows - 1, Math.ceil(vy1 / d.dy));
    var cA = Math.max(0, Math.floor(vx0 / d.w) - 1), cB = Math.min(cols - 1, Math.ceil(vx1 / d.w));
    c.save();
    c.beginPath(); c.rect(p0[0], p0[1], p1[0] - p0[0], p1[1] - p0[1]); c.clip(); // hexágonos cortados na borda do mapa
    c.beginPath();
    for (var r = rA; r <= rB; r++) for (var col = cA; col <= cB; col++) {
      var ce = hexCenter(cell, col, r);
      for (var k = 0; k < 6; k++) {
        var a = Math.PI / 180 * (60 * k - 30), x = ce[0] + d.h / 2 * Math.cos(a), y = ce[1] + d.h / 2 * Math.sin(a);
        var sp = toScreen(x, y, v);
        if (k) c.lineTo(sp[0], sp[1]); else c.moveTo(sp[0], sp[1]);
      }
      c.closePath();
    }
    c.stroke();
    c.restore();
    var step = cell * v.z;
    if (map.grid.labels && step >= 16) {
      var fs = clamp(step * 0.3, 9, 22);
      c.font = '600 ' + fs + 'px system-ui,sans-serif'; c.fillStyle = S.ink; c.textAlign = 'center'; c.textBaseline = 'middle';
      for (var i = 0; i < cols; i++) { var cx = toScreen(hexCenter(cell, i, 0)[0], 0, v)[0]; c.fillText(colName(i), cx, p0[1] - fs * .9); c.fillText(colName(i), cx, p1[1] + fs * .9); }
      for (var j = 0; j < rows; j++) { var cy = toScreen(0, hexCenter(cell, 0, j)[1], v)[1]; c.fillText(String(j + 1), p0[0] - fs * 1.1, cy); c.fillText(String(j + 1), p1[0] + fs * 1.1, cy); }
    }
  }

  // ---------- Campo: decoração procedural (camada própria, por cima da textura-base) ----------
  // Tufos, flores, pedras, terra batida e arbustos (assets/campo) espalhados por REGIÃO: o mundo é
  // dividido em células de DECO_CELL unidades, cada uma com semente própria (id do mapa + célula), então
  // a mesma região sempre gera o mesmo arranjo e pintar só refaz as células tocadas. Distribuição
  // orgânica: fundo de tufos numa grade com jitter, aceito por um ruído contínuo de mundo (sem emenda
  // entre células), mais aglomerados (canteiros de flores, grupos de pedras, terra batida com seixos).
  // Cada peça só aparece onde o Campo é o terreno visível (o traço mais recente que cobre o ponto é
  // Campo). LOD: cada peça tem um "rank"; com o zoom diminuindo, só as de rank baixo ficam, até sumir
  // tudo no mapa bem afastado. Células prontas ficam em cache (LRU) por resolução e nível de LOD.
  var DECO = {"grass":[["grass_1",56,40],["grass_2",89,72],["grass_3",143,79],["grass_4",114,70],["grass_5",95,53],["grass_6",95,44],["grass_7",90,49]],"flower":[["flower_1",130,81],["flower_2",122,79],["flower_3",114,95],["flower_4",133,96]],"stone":[["stone_1",112,69],["stone_2",151,76],["stone_3",114,53]],"dirt":[["dirt_1",152,61],["dirt_2",132,55],["dirt_3",130,56],["dirt_4",121,51]],"bush":[["bush_1",124,60],["bush_2",143,64],["bush_3",131,57]]};
  var DECO_CELL = 256, DECO_PX = 0.34, decoImgs = {}, decoVer = 0, decoCells = new Map(), decoBytes = 0, DECO_BUDGET = WC_BUDGET / 2, decoSigs = {}, decoLast = {};
  function decoImg(id) {
    var e = decoImgs[id];
    if (!e) { e = decoImgs[id] = { img: new Image(), ok: false }; e.img.onload = function () { e.ok = true; decoVer++; requestDraw(); }; trackImg(e.img); e.img.src = 'assets/campo/' + id + '.webp'; }
    return e.ok ? e.img : null;
  }
  function hash3(a, b, c) { var h = (a * 374761393 + b * 668265263 + c * 2147483647) | 0; h = (h ^ (h >>> 13)) * 1274126177 | 0; return ((h ^ (h >>> 16)) >>> 0) / 4294967296; }
  /** Ruído de valor contínuo no mundo (escala em unidades), 0..1 — o mesmo dos dois lados de uma célula. */
  function decoNoise(seed, x, y, sc) {
    var X = x / sc, Y = y / sc, i = Math.floor(X), j = Math.floor(Y), fx = X - i, fy = Y - j;
    fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);
    var a = hash3(i, j, seed), b = hash3(i + 1, j, seed), c = hash3(i, j + 1, seed), d = hash3(i + 1, j + 1, seed);
    return (a + (b - a) * fx) * (1 - fy) + (c + (d - c) * fx) * fy;
  }
  var strokeBoxes = new WeakMap(), fillBits = new WeakMap();
  function strokeBox(st) {
    var b = strokeBoxes.get(st), n = st.fill ? -1 : st.p.length;
    if (!b || b.n !== n) { // o traço ao vivo cresce: a caixa é refeita quando o número de pontos muda
      if (st.fill) { var f = st.fill; b = [f.x, f.y, f.x + f.w * f.r, f.y + f.h * f.r]; }
      else { var x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9, r = (st.s || 0) / 2; for (var i = 0; i < st.p.length; i += 2) { x0 = Math.min(x0, st.p[i]); x1 = Math.max(x1, st.p[i]); y0 = Math.min(y0, st.p[i + 1]); y1 = Math.max(y1, st.p[i + 1]); } b = [x0 - r, y0 - r, x1 + r, y1 + r]; }
      b.n = n; strokeBoxes.set(st, b);
    }
    return b;
  }
  function fillHas(st, x, y) {
    var f = st.fill, bits = fillBits.get(st);
    if (!bits) { bits = new Uint8Array(f.w * f.h); var runs = f.d.split(','), pos = 0, on = false; for (var i = 0; i < runs.length; i++) { var n = parseInt(runs[i], 36) || 0; if (on) bits.fill(1, pos, Math.min(bits.length, pos + n)); pos += n; on = !on; } fillBits.set(st, bits); }
    var cx = Math.floor((x - f.x) / f.r), cy = Math.floor((y - f.y) / f.r);
    return cx >= 0 && cy >= 0 && cx < f.w && cy < f.h && bits[cy * f.w + cx] === 1;
  }
  /** O Campo é o terreno visível em (x, y)? O traço mais recente que cobre o ponto decide (no miolo
   *  do traço, longe da borda aquarelada). `list` = traços que tocam a célula, em ordem. */
  function meadowAt(list, x, y) {
    for (var i = list.length - 1; i >= 0; i--) {
      var st = list[i], b = strokeBox(st);
      if (x < b[0] || x > b[2] || y < b[1] || y > b[3]) continue;
      if (st.fill) { if (fillHas(st, x, y)) return st.t === 'meadow'; continue; }
      var r = st.s * (st.t === 'meadow' ? .36 : .5), p = st.p;
      if (p.length === 2) { if (Math.hypot(x - p[0], y - p[1]) <= r) return st.t === 'meadow'; continue; }
      for (var k = 0; k + 3 < p.length; k += 2) if (distToSeg(x, y, p[k], p[k + 1], p[k + 2], p[k + 3]) <= r) return st.t === 'meadow';
    }
    return false;
  }
  /** Peças da célula (cx, cy): só geometria e sorteio, independente de zoom. */
  /** Ponto dentro do mapa (com folga pra peça não passar da moldura) e, na Carta, em terra firme
   *  (distância à costa > 6 unidades: o Campo pintado no mar não aparece, então a decoração também não). */
  function decoGround(map) {
    var b = mapBounds(map), cs = chartMode(map) ? ensureCoast(map) : null, R2 = map.kind === 'radial' ? Math.pow(map.radial.R * 1.12 - 14, 2) : 0;
    return function (x, y, hw) {
      if (R2) { if (x * x + y * y > R2) return false; }
      else if (x - hw < b.x + 4 || x + hw > b.x + b.w - 4 || y < b.y + 14 || y > b.y + b.h - 4) return false;
      if (!cs) return true;
      var X = Math.floor((x - cs.ox) / cs.rpx), Y = Math.floor((y - cs.oy) / cs.rpx);
      return X >= 0 && Y >= 0 && X < cs.W && Y < cs.H && cs.D[Y * cs.W + X] > 6;
    };
  }
  function decoCellItems(map, cx, cy, list) {
    var ground = decoGround(map), seed = hashStr(map.id) % 100000, R = rng(hashStr(map.id + ':' + cx + ':' + cy)), out = [], X0 = cx * DECO_CELL, Y0 = cy * DECO_CELL;
    function pick(cat) { var a = DECO[cat]; return a[Math.floor(R() * a.length)]; }
    function add(cat, x, y, sc, rank) {
      var pc = pick(cat), s = DECO_PX * sc;
      if (!meadowAt(list, x, y) || !ground(x, y, pc[1] * s / 2)) return;
      out.push({ id: pc[0], x: x, y: y, w: pc[1] * s, h: pc[2] * s, flip: cat !== 'stone' && R() < .5, rot: (R() - .5) * .16, rank: rank });
    }
    // fundo: tufos (e alguns arbustos/terra) numa grade com jitter, densidade por ruído de mundo
    var G = 33;
    for (var gy = 0; gy < DECO_CELL; gy += G) for (var gx = 0; gx < DECO_CELL; gx += G) {
      var x = X0 + gx + R() * G, y = Y0 + gy + R() * G, nz = decoNoise(seed, x, y, 520), nz2 = decoNoise(seed + 7, x, y, 160);
      var keep = .12 + .68 * Math.pow(nz, 1.4) * (.6 + .8 * nz2), q = R();
      if (q > keep) continue;
      var u = R(), cat = u < .76 ? 'grass' : u < .93 ? 'bush' : 'dirt';
      add(cat, x, y, .7 + R() * .55, R());
    }
    // aglomerados: 0–3 por célula (canteiro de flores, grupo de pedras, terra batida com seixos)
    var nCl = Math.floor(R() * 4.4 * (.45 + decoNoise(seed + 3, X0 + DECO_CELL / 2, Y0 + DECO_CELL / 2, 900)));
    for (var c = 0; c < nCl; c++) {
      var ccx = X0 + R() * DECO_CELL, ccy = Y0 + R() * DECO_CELL, kind = R(), rank = R() * .6;
      if (kind < .5) { var fid = pick('flower')[0], nf = 2 + Math.floor(R() * 5); for (var f = 0; f < nf; f++) { var a = R() * 6.283, d = Math.sqrt(R()) * 50; if (meadowAt(list, ccx + Math.cos(a) * d, ccy + Math.sin(a) * d * .6) && ground(ccx + Math.cos(a) * d, ccy + Math.sin(a) * d * .6, 14)) out.push({ id: R() < .75 ? fid : pick('flower')[0], x: ccx + Math.cos(a) * d, y: ccy + Math.sin(a) * d * .6, w: 0, h: 0, sc: .55 + R() * .4, flip: R() < .5, rot: (R() - .5) * .12, rank: rank + f * .04 }); } }
      else if (kind < .78) { var ns = 1 + Math.floor(R() * 3); for (var t = 0; t < ns; t++) add('stone', ccx + (R() - .5) * 60, ccy + (R() - .5) * 26, t ? .45 + R() * .3 : .7 + R() * .4, rank + t * .05); add('grass', ccx + 14, ccy + 6, .6, rank + .1); }
      else { add('dirt', ccx, ccy, .8 + R() * .5, rank); add('stone', ccx + (R() - .5) * 30, ccy + (R() - .3) * 10, .35 + R() * .2, rank + .05); }
    }
    out.forEach(function (it) { if (!it.w) { var m = DECO.flower.filter(function (q) { return q[0] === it.id; })[0]; it.w = m[1] * DECO_PX * it.sc; it.h = m[2] * DECO_PX * it.sc; } });
    out.sort(function (a, b) { return a.y - b.y; });
    return out;
  }
  function decoEvict() {
    while (decoBytes > DECO_BUDGET && decoCells.size) { var k = decoCells.keys().next().value, e = decoCells.get(k); decoBytes -= e.bytes; decoCells.delete(k); }
  }
  /** Desenha a decoração do Campo. As peças são sorteadas por célula-base (DECO_CELL, semente por
   *  região), mas a tela é montada em blocos (quadtree): de perto, 1 bloco = 1 célula; afastando, cada
   *  bloco junta 2×2, 4×4… células, pra ficarem sempre ~20 imagens na tela (eram centenas de células
   *  pequenas com o mapa afastado, e pintar tantas imagens pesava mais que montá-las). Monta no máximo
   *  ~4 ms de blocos novos por quadro; durante o zoom só reaproveita os prontos (esticados). */
  var decoDrawnN = 0;
  function drawMeadowDeco(c, map, v, W, H, budgetMs) {
    decoDrawnN = 0;
    var strokes = map.strokes; if (!strokes.length || map.kind === 'hex') return false;
    var k = c.getTransform ? c.getTransform().a : 1, q = v.z * k; // px do canvas por unidade (resolução)
    // LOD pelo zoom em px CSS (não muda com a densidade de pixels da tela): nada abaixo de 15%, tudo a partir de 80%
    var frac = Math.max(0, Math.min(1, (v.z - .15) / .65)); frac = frac * frac * (3 - 2 * frac);
    if (frac <= .02) return false;
    var hasMeadow = false; for (var i = 0; i < strokes.length; i++) if (strokes[i].t === 'meadow') { hasMeadow = true; break; }
    if (!hasMeadow) return false;
    var lod = Math.ceil(frac * 4) / 4, r = Math.min(2, Math.max(1 / 8, Math.pow(2, Math.round(Math.log2(Math.max(q, 1 / 8)))))); // ~1 px de bloco por px de tela
    var ver = map.id + '|' + terrSig(map);
    if (decoSigs.ver !== ver) decoSigs = { ver: ver, cells: {} };
    var lvl = Math.max(0, Math.ceil(Math.log2(1 / Math.max(v.z, .01)))), nC = Math.pow(2, lvl), T = DECO_CELL * nC; // bloco ≥ ~256 px CSS
    var t0 = performance.now(), pending = false, maxMs = budgetMs || 6, nDrawn = 0;
    var T0 = c.getTransform(); // recorte na moldura do mapa (em coordenadas do mundo), depois volta à transformação da tela
    c.save(); c.translate(-v.x * v.z, -v.y * v.z); c.scale(v.z, v.z); clipPaper(c, map); c.setTransform(T0);
    function cellSig(cx, cy) {
      var ck = cx + ',' + cy, sig = decoSigs.cells[ck];
      if (!sig) {
        var bx0 = cx * DECO_CELL - 40, by0 = cy * DECO_CELL - 40, bx1 = bx0 + DECO_CELL + 80, by1 = by0 + DECO_CELL + 80, list = [], ids = [], any = false;
        for (var j = 0; j < strokes.length; j++) { var b = strokeBox(strokes[j]); if (b[2] < bx0 || b[0] > bx1 || b[3] < by0 || b[1] > by1) continue; list.push(strokes[j]); ids.push(strokes[j].id + ':' + (strokes[j].p ? strokes[j].p.length : 0)); if (strokes[j].t === 'meadow') any = true; }
        var key = any ? map.id + '|' + ck + '|' + ids.join(',') : '';
        sig = decoSigs.cells[ck] = { list: list, key: key, h: key ? hashStr(key) : 0 };
      }
      return sig;
    }
    var pad = 40, tx0 = Math.floor((v.x - pad) / T), ty0 = Math.floor((v.y - pad) / T), tx1 = Math.floor((v.x + W / v.z + pad) / T), ty1 = Math.floor((v.y + H / v.z + pad) / T);
    for (var ty = ty0; ty <= ty1; ty++) for (var tx = tx0; tx <= tx1; tx++) {
      // assinatura do bloco = assinaturas das células-base dentro dele
      var hs = [], cells = [];
      for (var cy = ty * nC; cy < (ty + 1) * nC; cy++) for (var cx = tx * nC; cx < (tx + 1) * nC; cx++) { var sg = cellSig(cx, cy); if (sg.h) { hs.push(sg.h); cells.push([cx, cy, sg]); } }
      if (!cells.length) continue;
      var bk = lvl + ':' + tx + ',' + ty, full = map.id + '|' + bk + '|' + hs.join('.') + '|' + r + '|' + lod + '|' + decoVer, e = decoCells.get(full);
      if (!e) {
        if (maxMs > 0 && performance.now() - t0 < maxMs) {
          var X0 = tx * T - pad, Y0 = ty * T - pad, size = Math.ceil((T + pad * 2) * r), cv = document.createElement('canvas'); cv.width = cv.height = size;
          var g = cv.getContext('2d'), complete = true, drawn = 0;
          cells.forEach(function (cl) {
            var sig = cl[2]; if (!sig.items || sig.itemsKey !== sig.key) { sig.items = decoCellItems(map, cl[0], cl[1], sig.list); sig.itemsKey = sig.key; }
            sig.items.forEach(function (it) {
              if (it.rank > lod || it.w * v.z < 2.5) return;
              var im = decoImg(it.id); if (!im) { complete = false; return; }
              var ca = Math.cos(it.rot) * r, sa = Math.sin(it.rot) * r, fl = it.flip ? -1 : 1; // transformação direta (sem save/restore por peça)
              g.setTransform(ca * fl, sa * fl, -sa, ca, (it.x - X0) * r, (it.y - Y0) * r);
              g.drawImage(im, -it.w / 2, -it.h * .85, it.w, it.h); drawn++;
            });
          });
          e = drawn ? { cv: cv, x: X0, y: Y0, s: T + pad * 2, bytes: size * size * 4 } : { empty: true, bytes: 0 }; // bloco sem peça visível: nada a desenhar
          if (!drawn) { cv.width = cv.height = 0; }
          if (complete) { decoCells.set(full, e); decoBytes += e.bytes; decoEvict(); decoLast[bk] = e; }
          else { pending = true; decoLast[bk] = e; }
        } else { pending = true; e = decoLast[bk]; }
      } else { decoCells.delete(full); decoCells.set(full, e); decoLast[bk] = e; } // LRU: usado agora
      if (e && !e.empty) { var p = toScreen(e.x, e.y, v); c.drawImage(e.cv, p[0], p[1], e.s * v.z, e.s * v.z); nDrawn++; }
    }
    c.restore();
    decoDrawnN = nDrawn;
    if (GDC.ui && GDC.ui.atlas) GDC.ui.atlas.decoCells = nDrawn; // medição (testes)
    return pending;
  }


  /** Desenha o mapa inteiro (tela ou export). `opts.terrain` = canvas de cache já pronto (tela). */
  function drawScene(c, map, v, W, H, opts) {
    opts = opts || {};
    var S = STYLES[map.style] || STYLES.wasteland;
    var L = map.layers;
    var vis = function (id) { return !L[id] || L[id].visible; };
    if (opts.onlyStamps) { vis = function (id) { return id === 'stamps' && (!L[id] || L[id].visible); }; } // camada de carimbos da tela
    else drawBackground(c, map, S, v, W, H);
    if (map.kind === 'radial' && vis('structure')) drawRadial(c, map, S, v, opts.selSector);
    if (vis('terrain')) {
      if (opts.terrain && opts.terrainXform) { var tx = opts.terrainXform; c.drawImage(opts.terrain, tx.dx, tx.dy, W * tx.s, H * tx.s); }
      else if (opts.terrain) c.drawImage(opts.terrain, 0, 0, W, H);
      else { var off = document.createElement('canvas'); off.width = c.canvas.width; off.height = c.canvas.height; renderTerrainLayer(off, map, v, W, H); c.drawImage(off, 0, 0, W, H); }
    }
    if (vis('terrain') && map.kind !== 'hex') {
      // decoração do Campo: na tela vem pronta numa camada (opts.deco, refeita só quando a vista para ou o
      // conteúdo muda, e deslocada/escalada enquanto isso); na exportação, desenhada direto
      if (opts.deco === 'none') { /* sem decoração na tela: não pinta uma camada vazia do tamanho da tela */ }
      else if (opts.deco) { var dx = opts.deco.xf; if (dx) c.drawImage(opts.deco.cv, dx.dx, dx.dy, W * dx.s, H * dx.s); else c.drawImage(opts.deco.cv, 0, 0, W, H); }
      else if (!opts.terrain) drawMeadowDeco(c, map, v, W, H, 1e9);
    }
    if (vis('decor')) drawSurfaceGrid(c, map, S, v, W, H);
    var sel = opts.selected || {};
    // regiões, caminhos, relevos, carimbos e rótulos ficam dentro da moldura do mapa (nada vaza pela borda)
    var T1 = c.getTransform(); c.save(); c.translate(-v.x * v.z, -v.y * v.z); c.scale(v.z, v.z); clipPaper(c, map); c.setTransform(T1);
    if (vis('regions')) drawRegions(c, map, S, v, sel.type === 'region' ? sel.id : null);
    if (vis('paths')) drawPaths(c, map, S, v, sel.type === 'path' ? sel.id : null);
    if (vis('stamps') && opts.stamps) {
      // tela: camada pronta (refeita com a vista parada; deslocada/escalada no arrasto e no zoom) + o selecionado por cima
      var sx = opts.stamps.xf; if (sx) c.drawImage(opts.stamps.cv, sx.dx, sx.dy, W * sx.s, H * sx.s); else c.drawImage(opts.stamps.cv, 0, 0, W, H);
      if (sel.type === 'stamp') { var ss0 = findItem(map, sel); if (ss0) drawStamp(c, ss0, S, v, true, true); } // só a moldura e as alças: a ordem das camadas continua valendo
    } else if (vis('stamps')) {
      // só os carimbos na tela (com folga), na ordem em que foram postos
      var tree = stampIndex(map), list = map.stamps;
      if (tree && map.stamps.length > 40) {
        var mg = 60 / v.z, hits = tree.search({ minX: v.x - mg, minY: v.y - mg, maxX: v.x + W / v.z + mg, maxY: v.y + H / v.z + mg });
        hits.sort(function (a, b) { return a.i - b.i; }); list = hits.map(function (h) { return h.st; });
        if (sel.type === 'stamp' && !hits.some(function (h) { return h.st.id === sel.id; })) { var ss = findItem(map, sel); if (ss) list.push(ss); }
      }
      list.forEach(function (st) { if (opts.skipStamp !== st.id) drawStamp(c, st, S, v, sel.type === 'stamp' && sel.id === st.id); });
      if (GDC.ui && GDC.ui.atlas) GDC.ui.atlas.stampsDrawn = list.length; // medição (testes)
    }
    if (vis('regions')) drawRegionNames(c, map, S, v);
    c.restore();
    if (vis('decor')) { if (map.kind === 'hex') drawHexEdgeLabels(c, map, S, v); else drawGrid(c, map, S, v, W, H); }
    if (map.kind === 'hex' && sel.type === 'hex') {
      var hp = sel.key.split(','), pts = hCorners(map.hex, Number(hp[0]), Number(hp[1]));
      c.save(); c.beginPath();
      for (var q = 0; q < 12; q += 2) { var sp = toScreen(pts[q], pts[q + 1], v); if (q) c.lineTo(sp[0], sp[1]); else c.moveTo(sp[0], sp[1]); }
      c.closePath(); c.strokeStyle = '#f59e0b'; c.lineWidth = 3; c.stroke(); c.restore();
    }
    if (vis('labels')) map.labels.forEach(function (l) { drawLabel(c, l, S, v, sel.type === 'label' && sel.id === l.id); });
    if (vis('decor')) drawCompass(c, map, S, v, sel.type === 'compass');
  }

  // ---------- Tela ----------
  function requestDraw() {
    if (drawQueued) return;
    drawQueued = true;
    (global.requestAnimationFrame || setTimeout)(function () { drawQueued = false; draw(); });
  }
  var cacheView = null, cacheContent = '', settleTimer = null, settledKey = '';
  /** O que o terreno desenhado depende, fora a vista. */
  /** Assinatura só do TERRENO (traços, balde, peças hex, tamanho e estilo do mapa). Antes as chaves das
   *  camadas usavam o contador geral _sv: carimbar, espelhar, mover um rótulo… refaziam o terreno inteiro
   *  (100–600 ms num mapa cheio). Traços só são acrescentados ou removidos (desfazer), então quantidade +
   *  id e pontos do último bastam; desfazer e trocar por outro traço muda o id. */
  var terrMemo = { k: '', sig: '' };
  /** Igual a terrSig, mas sem os pontos do último traço: as camadas da Carta acompanham Terra/Mar trecho a
   *  trecho (e midKey já soma os pontos dos outros traços), então crescer o traço não as invalida. */
  function terrSigNoPts(map) { var sg = terrSig(map).split(','); sg[1] = sg[1].split(':')[0]; return sg.join(','); }
  function terrSig(map) {
    var n = map.strokes.length, last = n ? map.strokes[n - 1] : null, lk = last ? last.id + ':' + (last.p ? last.p.length : 'f') : '';
    var mk = map.id + '|' + (map._sv || 0) + '|' + n + '|' + lk; // recalcula só quando o mapa muda (hex: conteúdo das peças)
    if (terrMemo.k !== mk) {
      var b = mapBounds(map);
      terrMemo = { k: mk, sig: [n, lk, b.x, b.y, b.w, b.h, map.style, map.kind === 'hex' ? hashStr(JSON.stringify(map.hex.tiles) + JSON.stringify(map.tileset || [])) : 0].join(',') };
    }
    return terrMemo.sig;
  }
  function contentKey(map) { return [map.id, canvas.width, canvas.height, terrSig(map)].join('|'); }
  function syncTerrainCache(map) {
    if (!terrainCache || !canvas) return;
    var key = viewKey(map);
    if (key === terrainKey) return;
    clearTimeout(settleTimer);
    var W = canvas.width / dpr, H = canvas.height / dpr;
    renderTerrainLayer(terrainCache, map, view, W, H); terrainKey = key; settledKey = '';
    cacheView = { x: view.x, y: view.y, z: view.z, map: map.id }; cacheContent = contentKey(map);
  }
  function viewKey(map) { return [map.id, view.x.toFixed(2), view.y.toFixed(2), view.z.toFixed(5), canvas.width, canvas.height, terrSig(map)].join('|'); }

  function draw() {
    if (!canvas || !root) return;
    var dT0 = performance.now();
    try { drawInner(); } finally { var A = GDC.ui.atlas; if (A) { A.drawMs = A.drawMs || []; A.drawMs.push(performance.now() - dT0); if (A.drawMs.length > 300) A.drawMs.shift(); } } // medição (testes)
  }
  function drawInner() {
    var chartBusy = false;
    var map = activeMap();
    var W = canvas.width / dpr, H = canvas.height / dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (!map) { ctx.clearRect(0, 0, W, H); return; }
    if (!terrainCache) terrainCache = document.createElement('canvas');
    if (terrainCache.width !== canvas.width || terrainCache.height !== canvas.height) { terrainCache.width = canvas.width; terrainCache.height = canvas.height; terrainKey = ''; }
    var key = viewKey(map), xform = null;
    if (key !== terrainKey && !(draft && draft.type === 'stroke')) {
      // Só a vista mudou (arrastar / zoom)? Reaproveita o terreno já pintado, deslocado/escalado, e
      // repinta de verdade quando a vista para — repintar todos os traços a cada quadro travava.
      var content = contentKey(map), oldXf = cacheView && terrainKey !== '' ? { dx: (cacheView.x - view.x) * view.z, dy: (cacheView.y - view.y) * view.z, s: view.z / cacheView.z } : null;
      if (settledKey && settledKey !== key) settledKey = '';
      if (cacheView && cacheContent === content && terrainKey && !settledKey) {
        xform = oldXf;
        clearTimeout(settleTimer);
        settleTimer = setTimeout(function () { settledKey = viewKey(map); requestDraw(); }, 140);
      } else if (chartMode(map) && oldXf && cacheView.map === map.id) {
        // Carta: refaz as camadas em etapas de ≤6 ms por quadro, mostrando a imagem anterior enquanto
        // isso (antes, com muitos traços, a tela parava ~0,2 s depois do zoom ou do desfazer)
        if (midJobStep(map, view, W, H, terrainCache.width, terrainCache.height, 6)) {
          renderTerrainLayer(terrainCache, map, view, W, H); terrainKey = key; settledKey = '';
          cacheView = { x: view.x, y: view.y, z: view.z, map: map.id }; cacheContent = content;
        } else { xform = oldXf; chartBusy = true; requestDraw(); }
      } else if (chartMode(map) && map.strokes.length > 30) {
        // 1ª montagem da Carta (abrir o mapa, trocar de mapa): também em etapas — antes era um bloco único
        // (~1 s num mapa cheio, a aba "parava"); o papel aparece na hora e o terreno entra em seguida
        if (!firstBuild || firstBuild !== map.id) { firstBuild = map.id; var fc = terrainCache.getContext('2d'); fc.setTransform(1, 0, 0, 1, 0, 0); fc.clearRect(0, 0, terrainCache.width, terrainCache.height); }
        if (midJobStep(map, view, W, H, terrainCache.width, terrainCache.height, 8)) {
          renderTerrainLayer(terrainCache, map, view, W, H); terrainKey = key; settledKey = ''; firstBuild = null;
          cacheView = { x: view.x, y: view.y, z: view.z, map: map.id }; cacheContent = content;
        } else { chartBusy = true; requestDraw(); }
      } else {
        renderTerrainLayer(terrainCache, map, view, W, H); terrainKey = key; settledKey = '';
        cacheView = { x: view.x, y: view.y, z: view.z, map: map.id }; cacheContent = content;
      }
    }
    // camada de decoração do Campo: refeita quando o terreno acabou de ser refeito (vista parada ou
    // conteúdo novo) ou enquanto faltam blocos; senão acompanha a vista como o terreno (1 imagem por quadro)
    if (!decoLayer) decoLayer = document.createElement('canvas');
    if (decoLayer.width !== canvas.width || decoLayer.height !== canvas.height) { decoLayer.width = canvas.width; decoLayer.height = canvas.height; decoLayerKey = ''; }
    var dKey = terrainKey + '|' + decoVer, decoXf = null;
    if (!xform && (dKey !== decoLayerKey || decoPending)) {
      var dc = decoLayer.getContext('2d'); dc.setTransform(1, 0, 0, 1, 0, 0); dc.clearRect(0, 0, decoLayer.width, decoLayer.height); dc.setTransform(dpr, 0, 0, dpr, 0, 0);
      decoPending = drawMeadowDeco(dc, map, view, W, H, 8); decoLayerKey = dKey; decoView = { x: view.x, y: view.y, z: view.z }; decoHas = decoDrawnN > 0;
      if (decoPending) requestDraw();
    } else if (decoView && (decoView.x !== view.x || decoView.y !== view.y || decoView.z !== view.z)) decoXf = { dx: (decoView.x - view.x) * view.z, dy: (decoView.y - view.y) * view.z, s: view.z / decoView.z };
    // camada dos carimbos: com muitos carimbos, desenhar um por um a cada quadro de arrasto/zoom pesava.
    // Refeita com a vista parada quando o conteúdo muda; enquanto a vista se move, acompanha como o terreno.
    // Arrastando/girando um carimbo (o mapa muda sem _sv), desenha direto.
    var stampOpt = null, editing = drag && /^(move|mmove|rotate|scale)$/.test(drag.type) || (draft && draft.type === 'scatter');
    if (map.stamps.length > 60 && !editing && (map.layers.stamps || { visible: true }).visible !== false) {
      if (!stampLayer) stampLayer = document.createElement('canvas');
      if (stampLayer.width !== canvas.width || stampLayer.height !== canvas.height) { stampLayer.width = canvas.width; stampLayer.height = canvas.height; stampLayerKey = ''; }
      var selSid = selected && selected.type === 'stamp' ? selected.id : '', cKey = map.id + '|' + (map._sv || 0) + '|' + map.stamps.length + '|' + stampVer + '|' + map.style;
      if (!xform && (stampLayerKey !== terrainKey + '|' + cKey)) {
        var sc2 = stampLayer.getContext('2d'); sc2.setTransform(1, 0, 0, 1, 0, 0); sc2.clearRect(0, 0, stampLayer.width, stampLayer.height); sc2.setTransform(dpr, 0, 0, dpr, 0, 0);
        var S2 = STYLES[map.style] || STYLES.wasteland;
        drawScene(sc2, map, view, W, H, { onlyStamps: true });
        stampLayerKey = terrainKey + '|' + cKey; stampContent = cKey; stampView = { x: view.x, y: view.y, z: view.z };
      }
      if (stampView && stampContent === cKey) {
        var sxf = (stampView.x !== view.x || stampView.y !== view.y || stampView.z !== view.z) ? { dx: (stampView.x - view.x) * view.z, dy: (stampView.y - view.y) * view.z, s: view.z / stampView.z } : null;
        stampOpt = { cv: stampLayer, xf: sxf };
      }
    }
    var terrainImg = terrainCache;
    if (draft && draft.type === 'stroke' && draft.live && liveLayer) {
      // compõe cache + traço ao vivo numa cópia (o cache continua limpo pro redesenho final)
      if (!liveComp) liveComp = document.createElement('canvas');
      if (liveComp.width !== terrainCache.width || liveComp.height !== terrainCache.height) { liveComp.width = terrainCache.width; liveComp.height = terrainCache.height; }
      var lc = liveComp.getContext('2d');
      lc.setTransform(1, 0, 0, 1, 0, 0); lc.globalAlpha = 1; lc.globalCompositeOperation = 'source-over';
      lc.clearRect(0, 0, liveComp.width, liveComp.height); lc.drawImage(terrainCache, 0, 0);
      lc.globalAlpha = draft.st.o || 1; if (draft.st.t === 'erase') lc.globalCompositeOperation = 'destination-out';
      lc.drawImage(liveLayer, 0, 0);
      lc.globalAlpha = 1; lc.globalCompositeOperation = 'source-over';
      terrainImg = liveComp;
    }
    drawScene(ctx, map, view, W, H, { terrain: terrainImg, terrainXform: xform, deco: decoHas ? { cv: decoLayer, xf: decoXf } : 'none', stamps: stampOpt, selected: selected, selSector: selected && selected.type === 'sector' ? selected : null });
    drawMulti(ctx, map);
    drawDraft(map);
    loadBusy = chartBusy || decoPending; loadingUpdate();
  }

  function drawDraft(map) {
    if (!draft) return;
    var S = STYLES[map.style] || STYLES.wasteland;
    if (draft.type === 'path' && draft.free) {
      var fp = [];
      for (var fi = 0; fi < draft.pts.length; fi += 2) { var fq = toScreen(draft.pts[fi], draft.pts[fi + 1], view); fp.push(fq[0], fq[1]); }
      ctx.save(); drawPathPts(ctx, fp, true); strokePathKind(ctx, draft.kind || ui.pathKind, Math.max(0.35, 2 * view.z)); ctx.restore();
      return;
    }
    if (draft.type === 'region' || draft.type === 'path') {
      var pts = draft.pts.concat(draft.hover ? [draft.hover.x, draft.hover.y] : []);
      ctx.save(); ctx.strokeStyle = draft.type === 'region' ? ui.regionColor : S.ink; ctx.lineWidth = 2; ctx.setLineDash([6, 4]);
      ctx.beginPath();
      for (var i = 0; i < pts.length; i += 2) { var p = toScreen(pts[i], pts[i + 1], view); if (i) ctx.lineTo(p[0], p[1]); else ctx.moveTo(p[0], p[1]); }
      if (draft.type === 'region' && pts.length >= 6) ctx.closePath();
      ctx.stroke();
      ctx.setLineDash([]); ctx.fillStyle = '#3b82f6';
      for (var j = 0; j < draft.pts.length; j += 2) { var q = toScreen(draft.pts[j], draft.pts[j + 1], view); ctx.beginPath(); ctx.arc(q[0], q[1], 3.5, 0, 7); ctx.fill(); }
      ctx.restore();
    }
    if (draft.type === 'cursor') {
      var c = toScreen(draft.x, draft.y, view);
      ctx.save(); ctx.strokeStyle = 'rgba(59,130,246,.9)'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(c[0], c[1], draft.r * view.z / 2, 0, 7); ctx.stroke(); ctx.restore();
    }
  }

  function resizeCanvas() {
    if (!canvas || !wrapEl) return;
    var r = wrapEl.getBoundingClientRect();
    if (!r.width || !r.height) return;
    dpr = global.devicePixelRatio || 1;
    canvas.width = Math.round(r.width * dpr); canvas.height = Math.round(r.height * dpr);
    canvas.style.width = r.width + 'px'; canvas.style.height = r.height + 'px';
    if (needsFit) { needsFit = false; fitView(); }
    requestDraw();
  }

  function fitView() {
    var map = activeMap();
    if (!map || !canvas || !canvas.width) { needsFit = true; return; }
    var W = canvas.width / dpr, H = canvas.height / dpr, b = mapBounds(map), pad = map.kind !== 'radial' ? 60 : 24;
    view.z = clamp(Math.min((W - pad * 2) / b.w, (H - pad * 2) / b.h), Z_MIN, Z_MAX);
    view.x = b.x + b.w / 2 - W / 2 / view.z; view.y = b.y + b.h / 2 - H / 2 / view.z;
    updateZoomLabel(); requestDraw();
  }
  function zoomAt(mx, my, nz) {
    nz = clamp(nz, Z_MIN, Z_MAX);
    var wx = view.x + mx / view.z, wy = view.y + my / view.z;
    view.z = nz; view.x = wx - mx / nz; view.y = wy - my / nz;
    updateZoomLabel(); requestDraw();
  }
  function updateZoomLabel() { var el = root && root.querySelector('#at-zoom'); if (el) el.textContent = Math.round(view.z * 100) + '%'; }

  // ---------- Mutação / desfazer ----------
  function hist(map) { return history[map.id] || (history[map.id] = { u: [], r: [] }); }
  function mutate(fn, opts) {
    var map = activeMap(); if (!map) return;
    var before = JSON.stringify(map);
    fn(map);
    var h = hist(map); h.u.push(before); if (h.u.length > 60) h.u.shift(); h.r = [];
    map._sv = (map._sv || 0) + 1;
    changed(opts);
  }
  /** Teto de memória do desfazer: cada passo guarda o mapa inteiro em JSON; com muitos traços longos,
   *  60 passos chegavam a centenas de MB (o Safari do iPad fecha a aba). Mantém até ~48 MB por mapa. */
  function trimHist(map) {
    var h = hist(map), tot = 0, i;
    for (i = 0; i < h.u.length; i++) tot += h.u[i].length;
    for (i = 0; i < h.r.length; i++) tot += h.r[i].length;
    while (tot > 24e6 && h.u.length > 3) tot -= h.u.shift().length; // ~2 bytes por caractere
  }
  function changed(opts) {
    var hm = activeMap(); if (hm) trimHist(hm);
    if (onChange) onChange();
    if (!(opts && opts.noPanel)) refreshPanel();
    requestDraw();
  }
  function restore(map, json) {
    var data = JSON.parse(json);
    Object.keys(map).forEach(function (k) { delete map[k]; });
    Object.assign(map, data); map._sv = (map._sv || 0) + 1;
  }
  function undo() { var map = activeMap(); if (!map) return; var h = hist(map); if (!h.u.length) return; h.r.push(JSON.stringify(map)); restore(map, h.u.pop()); selected = null; multi = []; changed(); }
  function redo() { var map = activeMap(); if (!map) return; var h = hist(map); if (!h.r.length) return; h.u.push(JSON.stringify(map)); restore(map, h.r.pop()); selected = null; multi = []; changed(); }

  function layerOk(map, layer) { var l = map.layers[layer]; return !l || (l.visible && !l.locked); }

  /** Alça do caminho selecionado sob o ponteiro: { idx } de um ponto ou { idx, mid } do meio do trecho idx→idx+1. */
  function pathHandleAt(map, p) {
    if (!selected || selected.type !== 'path' || !layerOk(map, 'paths')) return null;
    var pa = findItem(map, selected); if (!pa) return null;
    var best = null, bd = 9;
    for (var i = 0; i < pa.pts.length; i += 2) {
      var sp = toScreen(pa.pts[i], pa.pts[i + 1], view), d = Math.hypot(p.mx - sp[0], p.my - sp[1]);
      if (d < bd) { bd = d; best = { idx: i / 2 }; }
    }
    if (best) return best;
    bd = 7;
    for (i = 0; i + 3 < pa.pts.length; i += 2) {
      var m = toScreen((pa.pts[i] + pa.pts[i + 2]) / 2, (pa.pts[i + 1] + pa.pts[i + 3]) / 2, view), dm = Math.hypot(p.mx - m[0], p.my - m[1]);
      if (dm < bd) { bd = dm; best = { idx: i / 2, mid: true }; }
    }
    return best;
  }

  // ---------- Hit test ----------
  function hitTest(map, x, y) {
    var z = view.z, tol = 8 / z;
    var L = function (id) { return layerOk(map, id); };
    if (L('decor') && map.compass.on && Math.hypot(x - map.compass.x, y - map.compass.y) < map.compass.size) return { type: 'compass' };
    var i;
    if (L('labels')) for (i = map.labels.length - 1; i >= 0; i--) {
      var l = map.labels[i], m = labelMetrics(l), w = m.text.length * m.px * 0.6;
      if (Math.abs(x - l.x) < w / 2 + tol && Math.abs(y - l.y) < m.px * 0.7 + tol) return { type: 'label', id: l.id };
    }
    if (L('stamps')) {
      var tr = map.stamps.length > 40 && stampIndex(map), cand = tr ? tr.search({ minX: x - tol, minY: y - tol, maxX: x + tol, maxY: y + tol }).sort(function (a, b) { return b.i - a.i; }).map(function (h) { return h.st; }) : map.stamps.slice().reverse();
      for (i = 0; i < cand.length; i++) { var st = cand[i]; if (Math.hypot(x - st.x, y - st.y) < STAMP_UNIT * st.s * 1.05 + tol) return { type: 'stamp', id: st.id }; }
    }
    if (L('paths')) for (i = map.paths.length - 1; i >= 0; i--) {
      var pa = map.paths[i];
      for (var k = 0; k + 3 < pa.pts.length; k += 2) if (distToSeg(x, y, pa.pts[k], pa.pts[k + 1], pa.pts[k + 2], pa.pts[k + 3]) < tol + 10) return { type: 'path', id: pa.id };
    }
    if (L('regions')) for (i = map.regions.length - 1; i >= 0; i--) {
      if (pointInPoly(x, y, map.regions[i].pts)) return { type: 'region', id: map.regions[i].id };
    }
    if (map.kind === 'radial' && L('structure')) { var sec = sectorAt(map, x, y); if (sec) return { type: 'sector', ring: sec.ring, sector: sec.sector }; }
    if (map.kind === 'hex') { var hh = hAt(map.hex, x, y); if (hh) return { type: 'hex', key: hh.key }; }
    return null;
  }
  function findItem(map, sel) {
    if (!sel) return null;
    var list = { stamp: map.stamps, label: map.labels, region: map.regions, path: map.paths }[sel.type];
    return list ? list.filter(function (it) { return it.id === sel.id; })[0] || null : null;
  }
  var MULTI_LIST = { stamp: 'stamps', label: 'labels', region: 'regions', path: 'paths' };
  /** Caixa (mundo) de um objeto: [x0, y0, x1, y1]. */
  function itemBox(type, it) {
    if (it.pts) { var x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; for (var i = 0; i < it.pts.length; i += 2) { x0 = Math.min(x0, it.pts[i]); x1 = Math.max(x1, it.pts[i]); y0 = Math.min(y0, it.pts[i + 1]); y1 = Math.max(y1, it.pts[i + 1]); } return [x0, y0, x1, y1]; }
    if (type === 'label') { var m = labelMetrics(it), w = m.text.length * m.px * 0.6; return [it.x - w / 2, it.y - m.px * .7, it.x + w / 2, it.y + m.px * .7]; }
    var r = STAMP_UNIT * (it.s || 1); return [it.x - r, it.y - r, it.x + r, it.y + r];
  }
  /** Objetos dentro do retângulo: carimbos e rótulos pelo ponto de ancoragem, regiões, caminhos e
   *  relevos pelo centro da caixa (um caminho longo que só cruza o retângulo não entra). */
  function itemsInRect(map, x0, y0, x1, y1) {
    var out = [], ax = Math.min(x0, x1), bx = Math.max(x0, x1), ay = Math.min(y0, y1), by = Math.max(y0, y1);
    Object.keys(MULTI_LIST).forEach(function (type) {
      var layer = { stamp: 'stamps', label: 'labels', region: 'regions', path: 'paths' }[type];
      if (!layerOk(map, layer)) return;
      map[MULTI_LIST[type]].forEach(function (it) {
        var b = itemBox(type, it), cx = it.pts ? (b[0] + b[2]) / 2 : it.x, cy = it.pts ? (b[1] + b[3]) / 2 : it.y;
        if (cx >= ax && cx <= bx && cy >= ay && cy <= by) out.push({ type: type, id: it.id });
      });
    });
    return out;
  }
  function multiItems(map) { return multi.map(function (m) { return findItem(map, m); }).filter(Boolean); }
  function multiBox(map) {
    var b = null;
    multi.forEach(function (m) { var it = findItem(map, m); if (!it) return; var q = itemBox(m.type, it); b = b ? [Math.min(b[0], q[0]), Math.min(b[1], q[1]), Math.max(b[2], q[2]), Math.max(b[3], q[3])] : q; });
    return b;
  }
  /** Ordem das estampas (camadas): a lista map.stamps é a ordem de desenho (o último fica por cima).
   *  how: 'front' | 'up' | 'down' | 'back'; vale pro carimbo selecionado ou pros da seleção em área
   *  (que mantêm a ordem entre si). */
  function orderStamps(how) {
    var ids = {};
    if (multi.length) multi.forEach(function (m) { if (m.type === 'stamp') ids[m.id] = 1; });
    else if (selected && selected.type === 'stamp') ids[selected.id] = 1;
    if (!Object.keys(ids).length) return;
    mutate(function (m) {
      var a = m.stamps, i;
      if (how === 'front' || how === 'back') {
        var picked = a.filter(function (st) { return ids[st.id]; }), rest = a.filter(function (st) { return !ids[st.id]; });
        m.stamps = how === 'front' ? rest.concat(picked) : picked.concat(rest);
      } else if (how === 'up') { for (i = a.length - 2; i >= 0; i--) if (ids[a[i].id] && !ids[a[i + 1].id]) { var t = a[i]; a[i] = a[i + 1]; a[i + 1] = t; } }
      else { for (i = 1; i < a.length; i++) if (ids[a[i].id] && !ids[a[i - 1].id]) { var t2 = a[i]; a[i] = a[i - 1]; a[i - 1] = t2; } }
    });
  }
  function orderButtons() {
    var b = function (how, ic, tip) { return '<button type="button" class="lp-mini-btn" data-at="order-' + how + '" title="' + tip + '">' + ic + '</button>'; };
    return '<span class="at-flip at-order">' + b('back', '⤓', 'Enviar para trás de todas (Ctrl+Shift+[)') + b('down', '↓', 'Uma camada para trás (Ctrl+[)') + b('up', '↑', 'Uma camada para frente (Ctrl+])') + b('front', '⤒', 'Trazer para a frente de todas (Ctrl+Shift+])') + '</span>';
  }
  /** Espelha o carimbo selecionado ou os carimbos da seleção em área (f = 'fx' | 'fy'). */
  function flipSelection(f) {
    var ids = {};
    if (multi.length) multi.forEach(function (m) { if (m.type === 'stamp') ids[m.id] = 1; });
    else if (selected && selected.type === 'stamp') ids[selected.id] = 1;
    if (!Object.keys(ids).length) return;
    mutate(function (m) { m.stamps.forEach(function (st) { if (ids[st.id]) { if (st[f]) delete st[f]; else st[f] = 1; } }); });
  }
  function deleteMulti() {
    if (!multi.length) return;
    var gone = {}; multi.forEach(function (m) { gone[m.type + ':' + m.id] = 1; });
    mutate(function (m) { Object.keys(MULTI_LIST).forEach(function (type) { var k = MULTI_LIST[type]; m[k] = m[k].filter(function (it) { return !gone[type + ':' + it.id]; }); }); });
    flash(multi.length + (multi.length === 1 ? ' objeto apagado' : ' objetos apagados'));
    multi = []; refreshPanel(); requestDraw();
  }
  function drawMulti(c, map) {
    var mq = drag && drag.type === 'marquee' ? drag : null;
    if (!multi.length && !mq) return;
    c.save(); c.setLineDash([5, 4]); c.lineWidth = 1.2;
    if (multi.length) {
      c.strokeStyle = 'rgba(196,42,60,.75)';
      multi.forEach(function (m) { var it = findItem(map, m); if (!it) return; var b = itemBox(m.type, it), p0 = toScreen(b[0], b[1], view), p1 = toScreen(b[2], b[3], view); c.strokeRect(p0[0] - 3, p0[1] - 3, p1[0] - p0[0] + 6, p1[1] - p0[1] + 6); });
      var mb = multiBox(map);
      if (mb) { var q0 = toScreen(mb[0], mb[1], view), q1 = toScreen(mb[2], mb[3], view); c.setLineDash([]); c.lineWidth = 1.5; c.strokeStyle = '#c42a3c'; c.strokeRect(q0[0] - 8, q0[1] - 8, q1[0] - q0[0] + 16, q1[1] - q0[1] + 16); }
    }
    if (mq) {
      var a = toScreen(mq.x0, mq.y0, view), b2 = toScreen(mq.x1, mq.y1, view);
      c.setLineDash([6, 4]); c.lineWidth = 1.5; c.strokeStyle = '#2563eb'; c.fillStyle = 'rgba(37,99,235,.08)';
      c.fillRect(Math.min(a[0], b2[0]), Math.min(a[1], b2[1]), Math.abs(b2[0] - a[0]), Math.abs(b2[1] - a[1]));
      c.strokeRect(Math.min(a[0], b2[0]), Math.min(a[1], b2[1]), Math.abs(b2[0] - a[0]), Math.abs(b2[1] - a[1]));
    }
    c.restore();
  }
  function deleteSelected() {
    var map = activeMap(); if (!map) return;
    if (multi.length) { deleteMulti(); return; }
    if (!selected) return;
    if (selected.type === 'compass') { mutate(function (m) { m.compass.on = false; }); selected = null; return; }
    if (selected.type === 'sector') return;
    if (selected.type === 'hex') { var hk = selected.key; mutate(function (m) { delete m.hex.tiles[hk]; delete m.hex.notes[hk]; }); refreshPanel(); return; }
    var key = { stamp: 'stamps', label: 'labels', region: 'regions', path: 'paths' }[selected.type];
    var id = selected.id;
    mutate(function (m) { m[key] = m[key].filter(function (it) { return it.id !== id; }); });
    selected = null; refreshPanel();
    if (returnTool && ui.tool === 'select') { var rt3 = returnTool; returnTool = null; setTool(rt3); }
  }

  // ---------- Entrada ----------
  function worldOf(e) { var r = canvas.getBoundingClientRect(); var mx = e.clientX - r.left, my = e.clientY - r.top; return { x: view.x + mx / view.z, y: view.y + my / view.z, mx: mx, my: my }; }
  function currentTool() { return spaceDown ? 'pan' : ui.tool; }

  function onPointerDown(e) {
    if (e.button === 1 || (e.button === 0 && currentTool() === 'pan')) { drag = { type: 'pan', sx: e.clientX, sy: e.clientY, vx: view.x, vy: view.y }; try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* ponteiro já solto */ } return; }
    if (e.button !== 0) return;
    var map = activeMap(); if (!map) return;
    if (textEdit) commitText();
    var p = worldOf(e), tool = currentTool();
    if (TOOL_LAYER[tool] && !layerOk(map, TOOL_LAYER[tool])) { flash('A camada "' + LAYER_LABELS[TOOL_LAYER[tool]] + '" está oculta ou travada.'); return; }
    try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* ponteiro já solto */ }
    if (tool === 'marquee') {
      // dentro da seleção atual: arrasta todos juntos; fora: começa um retângulo novo
      var mb = multi.length && multiBox(map), pad = 10 / view.z;
      if (mb && p.x >= mb[0] - pad && p.x <= mb[2] + pad && p.y >= mb[1] - pad && p.y <= mb[3] + pad) { drag = { type: 'mmove', sx: p.x, sy: p.y, before: JSON.stringify(map), moved: false }; return; }
      selected = null; multi = []; drag = { type: 'marquee', x0: p.x, y0: p.y, x1: p.x, y1: p.y }; refreshPanel(); requestDraw(); return;
    }
    if (map.kind === 'hex' && (tool === 'tile' || tool === 'eraser' || tool === 'fill')) {
      var h0 = hAt(map.hex, p.x, p.y); if (!h0) return;
      var tid = tool === 'eraser' ? null : ui.tileId;
      if (tid && !tileById(map, tid)) { tid = (map.tileset[0] || {}).id || null; ui.tileId = tid; }
      if (tool !== 'eraser' && !tid) { flash('Crie uma peça no painel "Tileset" primeiro.'); return; }
      if (tool === 'fill') {
        var keys = hFlood(map.hex, h0.c, h0.r);
        if ((map.hex.tiles[h0.key] || null) === tid) return;
        mutate(function (m) { keys.forEach(function (k) { if (tid) m.hex.tiles[k] = tid; else delete m.hex.tiles[k]; }); });
        return;
      }
      draft = { type: 'tiles', before: JSON.stringify(map), tid: tid, last: null };
      paintHex(map, h0); return;
    }
    if (tool === 'fill' && map.kind !== 'hex') {
      var res = computeFill(map, p.x, p.y, ui.terrain);
      if (res.error) { flash(res.error); return; }
      var fst = { id: mid('st'), t: ui.terrain, s: res.fill.r, p: [Math.round(p.x), Math.round(p.y), Math.round(p.x), Math.round(p.y)], fill: res.fill };
      if (ui.opacity < 1) fst.o = ui.opacity;
      if (WC_TEX.indexOf(fst.t) !== -1) fst.ts = ui.texScale;
      mutate(function (m) { m.strokes.push(fst); }, { noPanel: true });
      terrainKey = ''; return;
    }
    if (tool === 'brush' || tool === 'eraser' || tool === 'decal') {
      if (tool === 'decal' && !PACK_BR[ui.decal]) { flash('Escolha um pincel na barra de opções.'); return; }
      syncTerrainCache(map); // o traço é desenhado direto no cache: ele precisa estar na vista atual
      var before = JSON.stringify(map);
      var st = { id: mid('st'), t: tool === 'eraser' ? 'erase' : (tool === 'decal' ? ui.decal : ui.terrain), s: ui.brush, p: [Math.round(p.x * 10) / 10, Math.round(p.y * 10) / 10] };
      if (ui.opacity < 1) st.o = ui.opacity;
      var tintLive = tool === 'brush' && isTint(st.t);
      if (tintLive) { st.f = ui.flow; if (WC_TEX.indexOf(st.t) !== -1) st.ts = ui.texScale; }
      var lt = tintLive ? startLiveTint(map, st) : null; // antes de entrar na lista: as camadas são do mapa sem ele
      var tw0 = terrainCache && terrainCache.width, th0 = terrainCache && terrainCache.height;
      var midOk0 = !tintLive && chartMid && terrainCache && chartMid.key === midKey(map, view, tw0, th0);
      map.strokes.push(st);
      // as camadas da Carta estavam em dia sem o traço novo (ainda vazio): só a chave muda — antes o 1º
      // trecho refazia todas as camadas (~0,5 s em mapa cheio)
      if (midOk0) chartMid.key = midKey(map, view, tw0, th0);
      draft = { type: 'stroke', st: st, before: before, decalDrawn: 0, lt: lt, midSync: !!midOk0, live: !tintLive && st.o < 1 && !chartMode(map) };
      if (draft.live) startLiveLayer();
      paintIncremental(map, st, st.p.length - 2);
      return;
    }
    if (tool === 'stamp') {
      var add = function (x, y) {
        var jitter = ui.scatter ? (0.75 + Math.random() * 0.5) : 1;
        var sp = { id: mid('sp'), k: ui.stamp, x: Math.round(x), y: Math.round(y), s: Math.round(ui.stampScale * jitter * 100) / 100, r: ui.stampRandRot ? Math.round(Math.random() * 360 - 180) : (ui.scatter ? ui.stampRot + Math.round((Math.random() - .5) * 16) : ui.stampRot), c: null, imageId: ui.stamp === 'image' ? ui.stampImage : null };
        if (ui.stampOpacity < 1) sp.o = ui.stampOpacity;
        var fx = ui.stampRandFlip ? Math.random() < .5 : ui.stampFx;
        if (fx) sp.fx = 1; if (ui.stampFy) sp.fy = 1;
        return sp;
      };
      if (ui.stamp === 'image' && !ui.stampImage) { flash('Envie uma imagem PNG primeiro (botão "Imagem" nas opções do carimbo).'); return; }
      var first = add(p.x, p.y);
      if (ui.scatter) {
        var b2 = JSON.stringify(map);
        map.stamps.push(first);
        draft = { type: 'scatter', before: b2, lx: p.x, ly: p.y, add: add };
        requestDraw();
      } else {
        mutate(function (m) { m.stamps.push(first); });
        // carimbo único: vai pra seta com ele selecionado (alças de tamanho e giro, painel, F espelha);
        // pra carimbar de novo, é só voltar à ferramenta (S). Com "Espalhar", continua no Carimbo.
        ui.tool = 'select'; renderRail(); renderOptbar(); setCursor(); returnTool = 'stamp';
        selected = { type: 'stamp', id: first.id }; refreshPanel();
      }
      return;
    }
    if (tool === 'text') { startText(p.x, p.y, null); return; }
    // Relevo usa o mesmo traço do Caminho; muda só o tipo (cordilheira) e a densidade
    var pathKindNow = tool === 'relief' ? ui.rangeKind : ui.pathKind;
    if (tool === 'relief') tool = 'path';
    if (tool === 'path' && e.pointerType && e.pointerType !== 'mouse') {
      // iPad: a Pencil (ou o dedo, antes de o app ver uma Pencil) desenha o caminho num traço só
      draft = { type: 'path', free: true, kind: pathKindNow, pts: [Math.round(p.x), Math.round(p.y)] };
      try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      requestDraw(); return;
    }
    if (tool === 'region' || tool === 'path') {
      if (!draft || draft.type !== tool || (tool === 'path' && draft.kind !== pathKindNow)) draft = { type: tool, pts: [], kind: tool === 'path' ? pathKindNow : undefined };
      var last = draft.pts.length ? [draft.pts[draft.pts.length - 2], draft.pts[draft.pts.length - 1]] : null;
      if (!last || Math.hypot(last[0] - p.x, last[1] - p.y) > 4 / view.z) draft.pts.push(Math.round(p.x), Math.round(p.y));
      requestDraw(); return;
    }
    // select — alças do carimbo selecionado têm prioridade
    if (selected && selected.type === 'stamp' && layerOk(map, 'stamps')) {
      var sit = findItem(map, selected);
      if (sit) {
        var hd = stampHandles(sit, view);
        if (Math.hypot(p.mx - hd.rot[0], p.my - hd.rot[1]) < 10) { drag = { type: 'rotate', sel: selected, c: hd.c, before: JSON.stringify(map), moved: false }; return; }
        if (Math.hypot(p.mx - hd.scl[0], p.my - hd.scl[1]) < 10) { drag = { type: 'scale', sel: selected, c: hd.c, d0: Math.max(4, Math.hypot(p.mx - hd.c[0], p.my - hd.c[1])), s0: sit.s, before: JSON.stringify(map), moved: false }; return; }
      }
    }
    var ph = pathHandleAt(map, p);
    if (ph) {
      var before2 = JSON.stringify(map), pa2 = findItem(map, selected);
      if (ph.mid) { pa2.pts.splice(ph.idx * 2 + 2, 0, Math.round(p.x), Math.round(p.y)); ph = { idx: ph.idx + 1 }; requestDraw(); }
      drag = { type: 'ptmove', sel: selected, idx: ph.idx, before: before2, moved: false };
      return;
    }
    var hit = hitTest(map, p.x, p.y);
    // ajuste do carimbo terminado (clique num espaço vazio): volta pro Carimbo — carimbo › seta › carimbo
    if (!hit && returnTool && ui.tool === 'select') { var rt = returnTool; returnTool = null; selected = null; setTool(rt); refreshPanel(); return; }
    selected = hit;
    if (hit && hit.type !== 'sector' && hit.type !== 'hex') drag = { type: 'move', sel: hit, sx: p.x, sy: p.y, before: JSON.stringify(map), moved: false };
    refreshPanel(); requestDraw();
  }

  function paintHex(map, h) {
    if (!draft || draft.type !== 'tiles' || draft.last === h.key) return;
    draft.last = h.key;
    var any = false;
    hArea(map.hex, h.c, h.r, ui.tileRadius - 1).forEach(function (k) {
      if ((map.hex.tiles[k] || null) === draft.tid) return; any = true;
      if (draft.tid) map.hex.tiles[k] = draft.tid; else delete map.hex.tiles[k];
    });
    if (any) { map._sv = (map._sv || 0) + 1; draft.dirty = true; requestDraw(); }
  }

  function paintIncremental(map, st, from) {
    // desenha só o trecho novo direto no cache de terreno (sem refazer todos os traços)
    if (!terrainCache) return;
    var W = canvas.width / dpr, H = canvas.height / dpr;
    var c = terrainCache.getContext('2d'), k = terrainCache.width / W;
    c.setTransform(view.z * k, 0, 0, view.z * k, -view.x * view.z * k, -view.y * view.z * k);
    var live = draft && draft.st === st && draft.live;
    if (draft && draft.st === st && draft.lt) {
      // tingimento ao vivo: só o retângulo em volta do trecho novo
      liveTintSeg(draft.lt, st, from === 0 ? st.p.slice(0, 2) : st.p.slice(Math.max(0, from - 2)));
      requestDraw();
      return;
    }
    if (chartMode(map) && !isDecal(st)) {
      // Carta: Terra/Mar/borracha vão pra costa (refeita só em volta do pincel, uma vez por quadro);
      // tingimentos e outros traços vão pra camada deles e tudo é recomposto recortado pela terra
      var seg2 = { t: st.t, s: st.s, p: st.p.slice(Math.max(0, from - 2)) };
      // Durante o traço as camadas já estão em dia (o próprio trecho é pintado nelas logo abaixo): não
      // conferir a chave aqui — ela conta os pontos do traço e mudava a cada trecho, e a borracha (e os
      // pincéis do pacote) refaziam TODAS as camadas por quadro (~230 ms em mapa cheio)
      var cur = draft && draft.st === st;
      if (!(cur && draft.midSync && chartMid && chartMid.tint.width === terrainCache.width && chartMid.tint.height === terrainCache.height)) {
        buildChartMid(map, view, W, H, terrainCache.width, terrainCache.height);
        if (cur) draft.midSync = true;
      }
      var z2 = view.z * k, setT = function (cc) { cc.setTransform(z2, 0, 0, z2, -view.x * z2, -view.y * z2); };
      if (st.t === 'land' || cutsLand(st)) {
        var tl2 = chartMid.tint.getContext('2d'); setT(tl2); eraseTint(tl2, st.s, seg2.p, true); tl2.setTransform(1, 0, 0, 1, 0, 0);
        if (cutsLand(st)) { var oc2 = chartMid.other.getContext('2d'); setT(oc2); paintRaw(oc2, { t: 'erase', s: st.s, p: seg2.p }, z2); oc2.setTransform(1, 0, 0, 1, 0, 0); }
        chartMid.key = midKey(map, view, terrainCache.width, terrainCache.height);
        coastAddSegment(map, seg2);
        return;
      }
      var lc2 = chartMid.other.getContext('2d');
      setT(lc2);
      lc2.save(); clipPaper(lc2, map); paintStroke(lc2, seg2, z2); lc2.restore();
      lc2.setTransform(1, 0, 0, 1, 0, 0);
      chartMid.key = midKey(map, view, terrainCache.width, terrainCache.height);
      composeChart(terrainCache, map, view, k);
      requestDraw();
      return;
    }
    if (live) { c = liveLayer.getContext('2d'); c.setTransform(view.z * k, 0, 0, view.z * k, -view.x * view.z * k, -view.y * view.z * k); }
    c.save(); clipPaper(c, map);
    if (isDecal(st)) {
      // carimbos: desenha só os que ainda não foram desenhados (a lista é determinística)
      if (draft && draft.st === st) draft.decalDrawn = drawDecals(c, st, draft.decalDrawn);
    } else {
      var seg = { t: st.t, s: st.s, p: st.p.slice(Math.max(0, from - 2)) };
      if (live && st.t === 'erase') paintRaw(c, seg, view.z * k, true); else paintStroke(c, seg, view.z * k);
    }
    c.restore();
    c.setTransform(1, 0, 0, 1, 0, 0);
    requestDraw();
  }
  // Traço translúcido em andamento: vai pra uma camada própria, com opacidade cheia, que o draw()
  // compõe com a opacidade do traço — assim o traço não escurece onde passa por cima de si mesmo.
  var liveLayer = null, liveComp = null;
  function startLiveLayer() {
    if (!liveLayer) liveLayer = document.createElement('canvas');
    liveLayer.width = canvas.width; liveLayer.height = canvas.height;
  }

  function onPointerMove(e) {
    var map = activeMap();
    var p = worldOf(e);
    if (statusEl && map) {
      var cell = map.kind === 'hex' ? null : cellName(map, p.x, p.y), sec = map.kind === 'radial' ? sectorAt(map, p.x, p.y) : null, txt = '';
      if (cell) txt = (map.grid.shape === 'hex' ? 'Hexágono ' : 'Quadrante ') + cell;
      if (map.kind === 'hex') { var hs = hAt(map.hex, p.x, p.y); if (hs) { var tl = tileById(map, map.hex.tiles[hs.key]); txt = 'Hexágono ' + colName(hs.c) + (hs.r + 1) + (tl ? ' · ' + tl.name : ' · vazio') + (map.hex.notes[hs.key] ? ' · tem nota' : ''); } }
      if (sec) { var ring = map.radial.rings[sec.ring], nm = (ring.cells[sec.sector] || {}).name; txt = (ring.name || 'Anel ' + (sec.ring + 1)) + (nm ? ' · ' + nm : ' · setor ' + (sec.sector + 1)); }
      statusEl.textContent = txt + (txt ? ' · ' : '') + 'x ' + Math.round(p.x) + ', y ' + Math.round(p.y);
    }
    if (drag && drag.type === 'pan') { view.x = drag.vx - (e.clientX - drag.sx) / view.z; view.y = drag.vy - (e.clientY - drag.sy) / view.z; requestDraw(); return; }
    if (!map) return;
    if (draft && draft.type === 'tiles') { var hm = hAt(map.hex, p.x, p.y); if (hm) paintHex(map, hm); return; }
    if (draft && draft.type === 'stroke') {
      // todos os pontos do movimento (o navegador junta vários por quadro) e uma pintura por quadro
      var st = draft.st, n0 = st.p.length, gap = Math.max(2 / view.z, st.s * (draft.lt ? 0.05 : 0.12));
      var evs = e.getCoalescedEvents ? e.getCoalescedEvents() : null;
      (evs && evs.length ? evs : [e]).forEach(function (ev) {
        var q = ev === e ? p : worldOf(ev), lx = st.p[st.p.length - 2], ly = st.p[st.p.length - 1];
        // teto de pontos igual ao do salvamento (data.js, 4000): sem ele um traço longo voltava cortado
        if (st.p.length < 7998 && Math.hypot(q.x - lx, q.y - ly) >= gap) st.p.push(Math.round(q.x * 10) / 10, Math.round(q.y * 10) / 10);
      });
      if (st.p.length > n0) {
        if (draft.paintFrom == null) draft.paintFrom = n0;
        if (!draft.raf) draft.raf = requestAnimationFrame(function () { flushStrokePaint(map); });
      }
      return;
    }
    if (draft && draft.type === 'scatter') {
      var spacing = STAMP_UNIT * ui.stampScale * 1.6;
      if (Math.hypot(p.x - draft.lx, p.y - draft.ly) >= spacing) {
        var jx = (Math.random() - .5) * spacing * .6, jy = (Math.random() - .5) * spacing * .6;
        map.stamps.push(draft.add(p.x + jx, p.y + jy)); draft.lx = p.x; draft.ly = p.y; requestDraw();
      }
      return;
    }
    if ((ui.tool === 'brush' || ui.tool === 'eraser' || ui.tool === 'decal') && !spaceDown && map.kind !== 'hex') { draft = draft && draft.type !== 'cursor' ? draft : { type: 'cursor', x: p.x, y: p.y, r: ui.brush }; if (draft.type === 'cursor') { draft.x = p.x; draft.y = p.y; draft.r = ui.brush; } requestDraw(); }
    if (draft && draft.type === 'path' && draft.free) {
      var fl = draft.pts.length;
      if (Math.hypot(p.x - draft.pts[fl - 2], p.y - draft.pts[fl - 1]) > 3 / view.z) { draft.pts.push(Math.round(p.x), Math.round(p.y)); requestDraw(); }
      return;
    }
    if (draft && (draft.type === 'region' || draft.type === 'path')) { draft.hover = p; requestDraw(); }
    if (drag && (drag.type === 'rotate' || drag.type === 'scale')) {
      var ri = findItem(map, drag.sel); if (!ri) return;
      drag.moved = true;
      if (drag.type === 'rotate') {
        // ângulo medido a partir do NORTE, sentido horário (a alça nasce em cima, giro 0°)
        var ang = Math.atan2(p.mx - drag.c[0], -(p.my - drag.c[1])) * 180 / Math.PI;
        if (e.shiftKey) ang = Math.round(ang / 15) * 15;
        ri.r = Math.round(((ang + 540) % 360) - 180);
      } else {
        ri.s = clamp(Math.round(drag.s0 * Math.hypot(p.mx - drag.c[0], p.my - drag.c[1]) / drag.d0 * 100) / 100, 0.1, 50);
      }
      requestDraw(); return;
    }
    if (drag && drag.type === 'marquee') { drag.x1 = p.x; drag.y1 = p.y; requestDraw(); return; }
    if (drag && drag.type === 'mmove') {
      var mdx = p.x - drag.sx, mdy = p.y - drag.sy; if (!mdx && !mdy) return;
      drag.sx = p.x; drag.sy = p.y; drag.moved = true;
      multiItems(map).forEach(function (it) { if (it.pts) for (var i = 0; i < it.pts.length; i += 2) { it.pts[i] += mdx; it.pts[i + 1] += mdy; } else { it.x += mdx; it.y += mdy; } });
      requestDraw(); return;
    }
    if (drag && drag.type === 'ptmove') {
      var pp = findItem(map, drag.sel); if (!pp) return;
      pp.pts[drag.idx * 2] = p.x; pp.pts[drag.idx * 2 + 1] = p.y; drag.moved = true; requestDraw(); return;
    }
    if (drag && drag.type === 'move') {
      var dx = p.x - drag.sx, dy = p.y - drag.sy; if (!dx && !dy) return;
      drag.sx = p.x; drag.sy = p.y; drag.moved = true;
      var sel = drag.sel;
      if (sel.type === 'compass') { map.compass.x += dx; map.compass.y += dy; }
      else {
        var it = findItem(map, sel); if (!it) return;
        if (it.pts) for (var i = 0; i < it.pts.length; i += 2) { it.pts[i] += dx; it.pts[i + 1] += dy; }
        else { it.x += dx; it.y += dy; }
      }
      requestDraw();
    }
  }

  /** Pinta o que o traço em andamento acumulou desde o último quadro. */
  function flushStrokePaint(map) {
    if (!draft || draft.type !== 'stroke') return;
    if (draft.raf) { cancelAnimationFrame(draft.raf); draft.raf = 0; }
    if (draft.paintFrom == null) return;
    var from = draft.paintFrom, t0 = performance.now(); draft.paintFrom = null;
    paintIncremental(map, draft.st, from);
    // medição (testes): tempo de cada atualização de pintura, últimas 300
    var A = GDC.ui.atlas; if (A) { A.paintMs = A.paintMs || []; A.paintMs.push(performance.now() - t0); if (A.paintMs.length > 300) A.paintMs.shift(); }
  }

  function onPointerUp() {
    var map = activeMap();
    if (draft && draft.type === 'stroke' && map) flushStrokePaint(map);
    if (draft && draft.type === 'path' && draft.free) {
      // simplifica o traço (≈2 px de tela de tolerância): fica leve e editável pelas alças
      draft.pts = simplifyPts(draft.pts, 2 / view.z);
      if (draft.pts.length < 4) { draft = null; requestDraw(); return; }
      finishDraft(); return;
    }
    if (drag && (drag.type === 'rotate' || drag.type === 'scale') && drag.moved && map) {
      var hr = hist(map); hr.u.push(drag.before); hr.r = []; changed();
    }
    if (drag && drag.type === 'ptmove' && map) {
      var pq = findItem(map, drag.sel);
      if (pq) pq.pts = pq.pts.map(function (v) { return Math.round(v); });
      if (drag.moved || pq && pq.pts.length !== JSON.parse(drag.before).paths.filter(function (x) { return x.id === pq.id; })[0].pts.length) { var hp = hist(map); hp.u.push(drag.before); hp.r = []; changed(); }
    }
    if (drag && drag.type === 'marquee' && map) {
      var tiny = Math.abs(drag.x1 - drag.x0) * view.z < 4 && Math.abs(drag.y1 - drag.y0) * view.z < 4;
      if (tiny) { var h1 = hitTest(map, drag.x0, drag.y0); multi = h1 && MULTI_LIST[h1.type] ? [{ type: h1.type, id: h1.id }] : []; } // clique: pega o objeto sob o ponteiro
      else multi = itemsInRect(map, drag.x0, drag.y0, drag.x1, drag.y1);
      drag = null; refreshPanel(); requestDraw(); return;
    }
    if (drag && drag.type === 'mmove' && map) {
      if (drag.moved) {
        multiItems(map).forEach(function (it) { if (it.pts) it.pts = it.pts.map(function (v) { return Math.round(v); }); else { it.x = Math.round(it.x); it.y = Math.round(it.y); } });
        var hm = hist(map); hm.u.push(drag.before); if (hm.u.length > 60) hm.u.shift(); hm.r = []; map._sv = (map._sv || 0) + 1; changed();
      }
      drag = null; return;
    }
    if (drag && drag.type === 'move' && drag.moved && map) {
      var it = findItem(map, drag.sel);
      if (it) { if (it.pts) it.pts = it.pts.map(function (v) { return Math.round(v); }); else { it.x = Math.round(it.x); it.y = Math.round(it.y); } }
      if (drag.sel.type === 'compass') { map.compass.x = Math.round(map.compass.x); map.compass.y = Math.round(map.compass.y); }
      var h = hist(map); h.u.push(drag.before); h.r = []; map._sv = (map._sv || 0) + 1; changed();
    }
    if (draft && draft.type === 'tiles') {
      if (draft.dirty && map) { var ht = hist(map); ht.u.push(draft.before); if (ht.u.length > 60) ht.u.shift(); ht.r = []; terrainKey = ''; draft = null; changed(); }
      else draft = null;
    }
    if (draft && (draft.type === 'stroke' || draft.type === 'scatter') && map) {
      var hh = hist(map); hh.u.push(draft.before); if (hh.u.length > 60) hh.u.shift(); hh.r = [];
      var committed = draft.lt && commitLiveTint(draft.lt, draft.st);
      var midOk = !committed && draft.st && (draft.st.t === 'land' || cutsLand(draft.st)) && chartMode(map) && chartMid && terrainCache && chartMid.key === midKey(map, view, terrainCache.width, terrainCache.height);
      map._sv = (map._sv || 0) + 1;
      // Carta: o traço já está na camada de tingimentos — só a chave muda (não refaz os outros traços)
      // (Terra/Mar/borracha também: a costa e os apagamentos já foram feitos trecho a trecho)
      if (committed || midOk) chartMid.key = midKey(map, view, terrainCache.width, terrainCache.height);
      draft = null; terrainKey = ''; releaseLiveBufs(); changed({ noPanel: true });
    }
    drag = null;
  }

  /** Ramer–Douglas–Peucker sobre [x0,y0,x1,y1,...]. */
  function simplifyPts(pts, tol) {
    var n = pts.length / 2; if (n <= 2) return pts.slice();
    var keep = new Uint8Array(n); keep[0] = keep[n - 1] = 1;
    var stack = [[0, n - 1]];
    while (stack.length) {
      var seg = stack.pop(), a = seg[0], b = seg[1], best = -1, bd = tol;
      for (var i = a + 1; i < b; i++) {
        var d = distToSeg(pts[i * 2], pts[i * 2 + 1], pts[a * 2], pts[a * 2 + 1], pts[b * 2], pts[b * 2 + 1]);
        if (d > bd) { bd = d; best = i; }
      }
      if (best >= 0) { keep[best] = 1; stack.push([a, best], [best, b]); }
    }
    var out = [];
    for (i = 0; i < n; i++) if (keep[i]) out.push(pts[i * 2], pts[i * 2 + 1]);
    return out;
  }

  function finishDraft() {
    if (!draft) return;
    var d = draft; draft = null;
    if (d.type === 'region' && d.pts.length >= 6) {
      var rg = { id: mid('rg'), name: '', pts: d.pts.slice(), c: ui.regionColor, dash: true };
      mutate(function (m) { m.regions.push(rg); }); selected = { type: 'region', id: rg.id }; refreshPanel();
      var ni = root.querySelector('[data-asel="name"]'); if (ni) ni.focus();
    } else if (d.type === 'path' && d.pts.length >= 4) {
      var pa = { id: mid('pa'), name: '', pts: d.pts.slice(), kind: d.kind || ui.pathKind };
      if (isRelief(pa.kind) && ui.rangeDensity !== 1) pa.d = ui.rangeDensity;
      mutate(function (m) { m.paths.push(pa); });
      if (d.free) {
        // desenhado com a Pencil: continua na ferramenta (Caminho ou Relevo), pronta pro próximo traço
        selected = null; refreshPanel();
      } else {
        // mouse (ponto a ponto): volta pra seta, já com ele selecionado (alças pra ajustar)
        ui.tool = 'select'; renderRail(); renderOptbar(); setCursor();
        selected = { type: 'path', id: pa.id }; refreshPanel();
      }
    }
    requestDraw();
  }

  function startText(x, y, label) {
    textEdit = { x: x, y: y, label: label };
    var p = toScreen(x, y, view);
    textInput.style.display = 'block'; textInput.style.left = p[0] + 'px'; textInput.style.top = p[1] + 'px';
    textInput.value = label ? label.text : '';
    setTimeout(function () { textInput.focus(); textInput.select(); }, 0);
  }
  function commitText() {
    if (!textEdit) return;
    var t = textInput.value.trim(), te = textEdit; textEdit = null; textInput.style.display = 'none';
    if (!t) return;
    if (te.label) { var id = te.label.id; mutate(function (m) { var l = m.labels.filter(function (x) { return x.id === id; })[0]; if (l) l.text = t; }); return; }
    var lb = { id: mid('lb'), text: t, x: Math.round(te.x), y: Math.round(te.y), style: ui.labelStyle, size: 1, curve: 0, r: 0, c: null };
    mutate(function (m) { m.labels.push(lb); }); selected = { type: 'label', id: lb.id }; refreshPanel();
  }

  function isTyping(t) { return t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable); }
  function isVisible() { return root && root.offsetParent !== null; }
  function onKeyDown(e) {
    if (!isVisible()) return;
    if (e.target === textInput) {
      if (e.key === 'Enter') { e.preventDefault(); commitText(); } else if (e.key === 'Escape') { e.preventDefault(); textEdit = null; textInput.style.display = 'none'; }
      return;
    }
    if (isTyping(e.target)) return;
    var k = e.key.toLowerCase();
    if ((e.ctrlKey || e.metaKey) && k === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
    if ((e.ctrlKey || e.metaKey) && k === 'y') { e.preventDefault(); redo(); return; }
    if ((e.ctrlKey || e.metaKey) && (e.key === '[' || e.key === ']' || e.code === 'BracketLeft' || e.code === 'BracketRight') && ((selected && selected.type === 'stamp') || multi.length)) {
      e.preventDefault(); var fwd = e.key === ']' || e.code === 'BracketRight'; orderStamps(e.shiftKey ? (fwd ? 'front' : 'back') : (fwd ? 'up' : 'down')); return;
    }
    if ((e.ctrlKey || e.metaKey) && k === 'd' && selected && selected.type === 'stamp') { e.preventDefault(); var db = root.querySelector('[data-at="dup-sel"]'); if (db) db.click(); return; }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === ' ') { if (!spaceDown) { spaceDown = true; setCursor(); } e.preventDefault(); return; }
    if (e.key === 'Escape') { if (draft && (draft.type === 'region' || draft.type === 'path')) { draft = null; requestDraw(); e.preventDefault(); return; } if (selected || multi.length) { selected = null; multi = []; refreshPanel(); requestDraw(); e.preventDefault(); } if (returnTool && ui.tool === 'select') { var rt2 = returnTool; returnTool = null; setTool(rt2); } return; }
    if (e.key === 'Enter') { finishDraft(); return; }
    if (e.key === 'Delete' || e.key === 'Backspace') { if (selected || multi.length) { e.preventDefault(); deleteSelected(); } return; }
    if ((e.key === 'f' || e.key === 'F') && ((selected && selected.type === 'stamp') || multi.length)) { e.preventDefault(); flipSelection(e.shiftKey ? 'fy' : 'fx'); return; }
    if (selected && selected.type === 'stamp' && (e.key === '[' || e.key === ']')) {
      var stepR = (e.key === '[' ? -1 : 1) * 15, sid0 = selected.id;
      mutate(function (m) { var x = findItem(m, { type: 'stamp', id: sid0 }); if (x) x.r = Math.round((((x.r || 0) + stepR + 540) % 360) - 180); });
      e.preventDefault(); return;
    }
    var nud = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (nud && selected && (selected.type === 'stamp' || selected.type === 'label')) {
      var stepN = (e.shiftKey ? 10 : 1) / view.z, sel0 = selected;
      mutate(function (m) { var x = findItem(m, sel0); if (x) { x.x = Math.round((x.x + nud[0] * stepN) * 10) / 10; x.y = Math.round((x.y + nud[1] * stepN) * 10) / 10; } }, { noPanel: true });
      e.preventDefault(); return;
    }
    if (k === 'f') { fitView(); return; }
    var km = activeMap();
    if (k === 'g' && !(km && km.kind === 'hex')) { if (km && km.kind === 'world') mutate(function (m) { m.grid.on = !m.grid.on; }); return; }
    if (k === '+' || k === '=') { zoomAt(canvas.width / dpr / 2, canvas.height / dpr / 2, view.z * 1.25); return; }
    if (k === '-') { zoomAt(canvas.width / dpr / 2, canvas.height / dpr / 2, view.z / 1.25); return; }
    var order = toolOrder(); for (var ti = 0; ti < order.length; ti++) if (keyOf(order[ti]) === k) { setTool(order[ti]); return; }
  }
  function onKeyUp(e) { if (e.key === ' ' && spaceDown) { spaceDown = false; setCursor(); } }

  function setCursor() {
    if (!canvas) return;
    var t = currentTool();
    canvas.style.cursor = t === 'pan' ? (drag ? 'grabbing' : 'grab') : (t === 'select' ? 'default' : (t === 'text' ? 'text' : 'crosshair'));
  }
  var returnTool = null; // ferramenta pra voltar quando o ajuste do carimbo recém-posto termina
  function setTool(name) {
    returnTool = null; // trocar de ferramenta à mão cancela a volta automática
    if (draft && (draft.type === 'region' || draft.type === 'path')) finishDraft();
    if (name !== 'marquee' && multi.length) { multi = []; refreshPanel(); }
    ui.tool = name; draft = null; renderRail(); renderOptbar(); setCursor(); requestDraw();
  }
  var flashTimer = null;
  function flash(msg) {
    var h = root.querySelector('#at-hint'); if (!h) return;
    h.textContent = msg; h.classList.add('lp-hint-warn');
    clearTimeout(flashTimer); flashTimer = setTimeout(function () { h.classList.remove('lp-hint-warn'); h.textContent = toolHint(ui.tool); }, 2600);
  }

  // ---------- Biblioteca do pacote (popover em grade, por categoria) ----------
  var pickerEl = null;
  function closePicker() {
    if (!pickerEl) return;
    pickerEl.remove(); pickerEl = null;
    document.removeEventListener('mousedown', pickerOutside, true); document.removeEventListener('keydown', pickerKey, true);
  }
  function pickerOutside(e) { if (pickerEl && !pickerEl.contains(e.target)) closePicker(); }
  function pickerKey(e) { if (e.key === 'Escape' && pickerEl) { e.preventDefault(); e.stopPropagation(); closePicker(); } }
  function remember(list, id) { var i = list.indexOf(id); if (i !== -1) list.splice(i, 1); list.unshift(id); if (list.length > 8) list.length = 8; }
  /** Biblioteca de estampas: abas por tema (+ Recentes), categorias com miniaturas vindas de uma folha
   *  por categoria (uma requisição por categoria, não por imagem) e busca aproximada (Fuse.js) por nome,
   *  tema, categoria e nome original do arquivo, sem acento. */
  var libFuse = null;
  function libNorm(t) { return String(t).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase(); }
  function libThumb(d, size) {
    var cell = 72, k = size / cell, i = d.i, n = d.cat.items.length, rows = Math.ceil(n / 6);
    return 'background-image:url(assets/estampas/' + d.theme.id + '/' + d.cat.id + '/miniaturas.webp);background-size:' + (6 * size) + 'px ' + (rows * size) + 'px;background-position:-' + ((i % 6) * size) + 'px -' + (Math.floor(i / 6) * size) + 'px';
  }
  function openLibPicker(anchor) {
    closePicker();
    if (!LIB_LIST.length) { flash('Biblioteca de estampas não carregada.'); return; }
    var theme = ui.libTheme || (ui.recentLib.length ? '_rec' : LIB.themes[0].id), q = '';
    pickerEl = document.createElement('div');
    pickerEl.className = 'at-picker at-lib';
    pickerEl.innerHTML = '<div class="at-picker-head"><strong>Biblioteca de estampas</strong><input type="search" class="input-field py-1 text-xs" placeholder="Buscar (ex.: navio, castelo)…" data-lib-q /></div>' +
      '<div class="at-lib-tabs" role="tablist">' + (ui.recentLib.length ? '<button type="button" data-lib-theme="_rec">Recentes</button>' : '') +
      LIB.themes.map(function (th) { return '<button type="button" data-lib-theme="' + th.id + '">' + escapeHtml(th.name) + '</button>'; }).join('') + '</div><div class="at-picker-body" data-lib-body></div>';
    document.body.appendChild(pickerEl);
    var body = pickerEl.querySelector('[data-lib-body]');
    function cell(d) { return '<button type="button" class="at-picker-item at-picker-alpha at-lib-item' + (d.k === ui.stamp ? ' at-picker-on' : '') + '" data-pk="' + d.k + '" title="' + escapeHtml(d.name + ' · ' + d.theme.name + ' › ' + d.cat.name) + '"><span style="' + libThumb(d, 56) + '"></span><em>' + escapeHtml(d.name) + '</em></button>'; }
    function grid(list) { return '<div class="at-picker-grid at-lib-grid">' + list.map(cell).join('') + '</div>'; }
    function render() {
      pickerEl.querySelectorAll('[data-lib-theme]').forEach(function (b) { b.classList.toggle('at-lib-tab-on', !q && b.getAttribute('data-lib-theme') === theme); });
      var html;
      if (q) {
        // nome pesa mais; nome original do arquivo (inglês), categoria e tema ajudam a achar
        if (!libFuse && typeof Fuse === 'function') libFuse = new Fuse(LIB_LIST.map(function (d) { return { k: d.k, n: libNorm(d.name), f: d.k.split('/').pop().replace(/_/g, ' '), c: libNorm(d.cat.name + ' ' + d.theme.name) }; }), { keys: [{ name: 'n', weight: 4 }, { name: 'f', weight: 2 }, { name: 'c', weight: 1 }], threshold: .34, ignoreLocation: true });
        var res = libFuse ? libFuse.search(libNorm(q), { limit: 120 }).map(function (r) { return LIB_ITEM[r.item.k]; }) : LIB_LIST.filter(function (d) { return libNorm(d.name).indexOf(libNorm(q)) !== -1; });
        html = res.length ? '<p class="at-picker-cat">' + res.length + ' resultado' + (res.length === 1 ? '' : 's') + '</p>' + grid(res) : '<p class="text-xs text-muted" style="padding:1rem 0">Nada encontrado.</p>';
      } else if (theme === '_rec') html = '<p class="at-picker-cat">Usadas recentemente</p>' + grid(ui.recentLib.map(function (k) { return LIB_ITEM[k]; }).filter(Boolean));
      else {
        var th = LIB.themes.filter(function (x) { return x.id === theme; })[0] || LIB.themes[0];
        html = th.cats.map(function (ct) { return '<p class="at-picker-cat">' + escapeHtml(ct.name) + '</p>' + grid(ct.items.map(function (x) { return LIB_ITEM['e:' + th.id + '/' + ct.id + '/' + x[0]]; })); }).join('');
      }
      body.innerHTML = html; body.scrollTop = 0;
    }
    render();
    var r = anchor.getBoundingClientRect(), W = Math.min(560, window.innerWidth - 16);
    pickerEl.style.width = W + 'px';
    pickerEl.style.left = Math.max(8, Math.min(r.left, window.innerWidth - W - 8)) + 'px';
    pickerEl.style.top = Math.min(r.bottom + 6, window.innerHeight - 260) + 'px';
    pickerEl.style.maxHeight = Math.max(260, window.innerHeight - r.bottom - 20) + 'px';
    pickerEl.addEventListener('click', function (e) {
      var tb = e.target.closest('[data-lib-theme]');
      if (tb) { theme = tb.getAttribute('data-lib-theme'); ui.libTheme = theme === '_rec' ? null : theme; q = ''; pickerEl.querySelector('[data-lib-q]').value = ''; render(); return; }
      var b = e.target.closest('[data-pk]'); if (!b) return;
      var id = b.getAttribute('data-pk'); libImage(id);
      ui.stamp = id; remember(ui.recentLib, id); if (ui.recentLib.length > 8) ui.recentLib.length = 8;
      if (ui.tool !== 'stamp') setTool('stamp');
      closePicker(); renderOptbar();
    });
    pickerEl.querySelector('[data-lib-q]').addEventListener('input', function (e) { q = e.target.value.trim(); render(); });
    setTimeout(function () { var qi = pickerEl && pickerEl.querySelector('[data-lib-q]'); if (qi && !('ontouchstart' in window)) qi.focus(); document.addEventListener('mousedown', pickerOutside, true); document.addEventListener('keydown', pickerKey, true); }, 0);
  }
  function openPackPicker(anchor, mode) {
    closePicker();
    var tex = mode === 'pick-tex', items = tex ? PACK.textures : mode === 'pick-stamp' ? OBJ.concat(PACK.brushes) : PACK.brushes;
    var cats = []; items.forEach(function (x) { if (cats.indexOf(x.cat) === -1) cats.push(x.cat); });
    var cur = tex ? ui.terrain : (mode === 'pick-decal' ? ui.decal : ui.stamp);
    pickerEl = document.createElement('div');
    pickerEl.className = 'at-picker';
    pickerEl.innerHTML = '<div class="at-picker-head"><strong>' + (tex ? 'Texturas de terreno' : mode === 'pick-decal' ? 'Pincéis de carimbo' : 'Carimbos do pacote') + '</strong>' +
      '<input type="search" class="input-field py-1 text-xs" placeholder="Filtrar…" data-pk-filter /></div><div class="at-picker-body">' +
      cats.map(function (cat) {
        return '<p class="at-picker-cat">' + escapeHtml(cat) + '</p><div class="at-picker-grid">' + items.filter(function (x) { return x.cat === cat; }).map(function (x) {
          return '<button type="button" class="at-picker-item' + (x.id === cur ? ' at-picker-on' : '') + (tex ? '' : ' at-picker-alpha') + '" data-pk="' + x.id + '" title="' + escapeHtml(x.name) + '" data-name="' + escapeHtml(x.name.toLowerCase()) + '"><img src="' + x.src + '" alt="" loading="lazy" /></button>';
        }).join('') + '</div>';
      }).join('') + '</div>';
    document.body.appendChild(pickerEl);
    var r = anchor.getBoundingClientRect(), W = Math.min(440, window.innerWidth - 16);
    pickerEl.style.width = W + 'px';
    pickerEl.style.left = Math.max(8, Math.min(r.left, window.innerWidth - W - 8)) + 'px';
    pickerEl.style.top = Math.min(r.bottom + 6, window.innerHeight - 220) + 'px';
    pickerEl.style.maxHeight = Math.max(220, window.innerHeight - r.bottom - 20) + 'px';
    pickerEl.addEventListener('click', function (e) {
      var b = e.target.closest('[data-pk]'); if (!b) return;
      var id = b.getAttribute('data-pk');
      preloadPack(id);
      if (tex) { ui.terrain = id; remember(ui.recentTex, id); if (ui.tool !== 'brush' && ui.tool !== 'fill') setTool('brush'); }
      else if (mode === 'pick-decal') { ui.decal = id; remember(ui.recentDecal, id); if (ui.tool !== 'decal') setTool('decal'); }
      else {
        ui.stamp = id;
        // objetos são desenhos detalhados: começam num tamanho em que dá pra ver alguma coisa
        if (PACK_BR[id].kind === 'object' && ui.stampScale < 5) ui.stampScale = 5;
        if (ui.tool !== 'stamp') setTool('stamp');
      }
      closePicker(); renderOptbar();
    });
    pickerEl.querySelector('[data-pk-filter]').addEventListener('input', function (e) {
      var q = e.target.value.trim().toLowerCase();
      pickerEl.querySelectorAll('[data-pk]').forEach(function (b) { b.style.display = !q || b.getAttribute('data-name').indexOf(q) !== -1 ? '' : 'none'; });
    });
    setTimeout(function () { document.addEventListener('mousedown', pickerOutside, true); document.addEventListener('keydown', pickerKey, true); }, 0);
  }

  // ---------- Painéis ----------
  function shellMarkup() {
    return (
      '<div class="lp-stage wp-stage at-stage" id="at-stage">' +
      '  <div class="wp-stage-bar" id="at-topbar"></div>' +
      '  <div class="lp-body">' +
      '    <div class="lp-rail" id="at-rail"></div>' +
      '    <div class="lp-canvas-col">' +
      '      <div class="lp-optbar" id="at-optbar"></div>' +
      '      <div class="lp-canvas-wrap" id="at-canvas-wrap">' +
      '        <canvas id="at-canvas"></canvas>' +
      '        <div class="at-loading" id="at-loading" role="status" aria-live="polite" hidden><span class="at-loading-spin" aria-hidden="true">🪄</span><span>Carregando…</span></div>' +
      '        <input type="text" class="lp-text-input" id="at-text-input" maxlength="120" style="display:none" />' +
      '        <div class="lp-empty" id="at-empty" style="display:none"><div class="lp-empty-card">' +
      '          <p class="font-semibold text-primary text-sm">Nenhum mapa de mundo ainda</p>' +
      '          <p class="text-xs text-secondary mt-1">Crie um mapa livre (terreno, carimbos, rosa dos ventos e quadrantes) ou uma planta radial (anéis, setores e ramais — cidade circular, base, estação).</p>' +
      '          <div class="flex flex-wrap justify-center gap-2 mt-3">' +
      '            <button type="button" class="btn-ghost py-1.5 text-xs" data-at="new-world">' + GDC.icon('map', { size: 13 }) + 'Mapa de mundo</button>' +
      '            <button type="button" class="btn-ghost py-1.5 text-xs" data-at="new-radial">' + GDC.icon('circle-dot', { size: 13 }) + 'Planta radial</button>' +
      '            <button type="button" class="btn-ghost py-1.5 text-xs" data-at="example-radial">' + GDC.icon('sparkles', { size: 13, className: 'text-amber-400' }) + 'Exemplo: planta radial</button>' +
      '            <button type="button" class="btn-ghost py-1.5 text-xs" data-at="example-world">' + GDC.icon('sparkles', { size: 13, className: 'text-amber-400' }) + 'Exemplo: mapa de mundo</button>' +
      '          </div></div></div>' +
      '        <div class="lp-hint" id="at-hint"></div>' +
      '        <div class="at-status" id="at-status"></div>' +
      '      </div>' +
      '    </div>' +
      '    <aside class="lp-panel at-panel" id="at-panel"></aside>' +
      '  </div>' +
      '</div>'
    );
  }

  function renderTopbar() {
    var el = root.querySelector('#at-topbar'), map = activeMap();
    el.innerHTML =
      '<span class="at-title">' + (map ? GDC.icon(map.kind === 'radial' ? 'circle-dot' : (map.kind === 'hex' ? 'hexagon' : 'map'), { size: 14 }) + escapeHtml(map.name) : 'Mundo e radial') + '</span>' +
      '<span class="wp-stage-spacer"></span>' +
      '<button type="button" class="wp-icon-btn" data-at="undo" title="Desfazer (Ctrl+Z)">' + GDC.icon('undo-2', { size: 15 }) + '</button>' +
      '<button type="button" class="wp-icon-btn" data-at="redo" title="Refazer (Ctrl+Y)">' + GDC.icon('redo-2', { size: 15 }) + '</button>' +
      '<span class="wp-bar-sep"></span>' +
      '<button type="button" class="wp-icon-btn" data-at="zoom-out" title="Diminuir zoom (-)">' + GDC.icon('zoom-out', { size: 15 }) + '</button>' +
      '<span class="lp-zoom-label" id="at-zoom">' + Math.round(view.z * 100) + '%</span>' +
      '<button type="button" class="wp-icon-btn" data-at="zoom-in" title="Aumentar zoom (+)">' + GDC.icon('zoom-in', { size: 15 }) + '</button>' +
      '<button type="button" class="wp-icon-btn" data-at="fit" title="Ajustar à tela (F)">' + GDC.icon('scan', { size: 15 }) + '</button>' +
      (map ? '<span class="wp-bar-sep"></span><select class="input-field lp-style-select" data-at-style title="Estilo do mapa">' + Object.keys(STYLES).map(function (k) { return '<option value="' + k + '"' + (k === map.style ? ' selected' : '') + '>' + STYLES[k].label + '</option>'; }).join('') + '</select>' : '') +
      '<span class="wp-bar-sep"></span>' +
      '<select class="input-field lp-style-select" data-at-exportw title="Largura do PNG exportado">' + [2048, 4096, 8192].map(function (w) { return '<option value="' + w + '"' + (w === ui.exportW ? ' selected' : '') + '>' + (w / 1024) + 'K</option>'; }).join('') + '</select>' +
      '<button type="button" class="wp-icon-btn" data-at="export" title="Exportar PNG">' + GDC.icon('download', { size: 15 }) + '</button>' +
      GDC.fullscreen.buttonMarkup('wp-icon-btn', !!(stageEl && GDC.fullscreen.isActive(stageEl)), 'data-at="fullscreen"') +
      '<button type="button" class="wp-icon-btn' + (ui.panelOpen ? ' wp-btn-on' : '') + '" data-at="panel" title="Painel lateral">' + GDC.icon('panel-right', { size: 15 }) + '</button>';
  }

  function renderRail() {
    var el = root.querySelector('#at-rail');
    if (toolOrder().indexOf(ui.tool) === -1) ui.tool = (activeMap() || {}).kind === 'hex' ? 'tile' : (ui.tool === 'tile' || ui.tool === 'fill' ? 'brush' : 'select');
    el.innerHTML = toolOrder().map(function (t, i) {
      return (i === 2 ? '<span class="lp-rail-sep"></span>' : '') +
        '<button type="button" class="lp-tool' + (ui.tool === t ? ' lp-tool-active' : '') + '" data-at-tool="' + t + '" title="' + escapeHtml(TOOLS[t].label) + ' (' + keyOf(t).toUpperCase() + ')">' + GDC.icon(TOOLS[t].icon, { size: 18 }) + '</button>';
    }).join('');
    var h = root.querySelector('#at-hint'); if (h && !h.classList.contains('lp-hint-warn')) h.textContent = toolHint(ui.tool);
  }

  function stampIcon(k, size) {
    var cv = document.createElement('canvas'), n = size || 30; cv.width = n * 2; cv.height = n * 2;
    var c = cv.getContext('2d'); c.scale(2, 2); c.translate(n / 2, n / 2); c.scale(n * 0.38, n * 0.38);
    c.lineWidth = 0.1; c.strokeStyle = '#3a2c1f'; c.lineJoin = 'round'; c.lineCap = 'round';
    (STAMPS[k] || STAMPS.poi).draw(c, '#3a2c1f', '#efe2c2');
    return cv.toDataURL();
  }
  var stampIconCache = {};

  function renderOptbar() {
    var t = ui.tool, html = '';
    var pct = function (v) { return Math.round(Number(v) * 100) + '%'; };
    var range = function (attr, min, max, step, val, label, fmt) {
      return '<label class="at-opt">' + label + '<input type="range" min="' + min + '" max="' + max + '" step="' + step + '" value="' + val + '" data-at-opt="' + attr + '" /><span data-at-optval="' + attr + '">' + (fmt ? fmt(val) : val) + '</span></label>';
    };
    // Controles extras (opacidade, força, textura, giro...) atrás de um ">" — a barra cabia mal em telas
    // menores e ganhava rolagem; o estado aberto/fechado é lembrado neste navegador.
    var moreOpen = function () {
      return '<button type="button" class="at-more-btn" data-at="toggle-more" aria-expanded="' + !!ui.moreOpts + '" title="' + (ui.moreOpts ? 'Ocultar controles adicionais' : 'Mostrar controles adicionais') + '">' +
        GDC.icon(ui.moreOpts ? 'chevron-left' : 'chevron-right', { size: 14 }) + '</button><span class="at-more"' + (ui.moreOpts ? '' : ' hidden') + '>';
    };
    var om = activeMap();
    if (om && om.kind === 'hex' && (t === 'tile' || t === 'fill' || t === 'eraser')) {
      if (t !== 'eraser') {
        if (!tileById(om, ui.tileId)) ui.tileId = (om.tileset[0] || {}).id || null;
        html += '<div class="at-terrains">' + om.tileset.map(function (tl) {
          return '<button type="button" class="at-terrain at-tile' + (ui.tileId === tl.id ? ' at-terrain-on' : '') + '" data-at-tile="' + tl.id + '" title="' + escapeHtml(tl.name) + '" style="' + tileSwatchStyle(tl) + '"></button>';
        }).join('') + '<span class="at-opt-label">' + escapeHtml((tileById(om, ui.tileId) || { name: 'Sem peças — crie no painel' }).name) + '</span></div>';
      }
      if (t !== 'fill') html += '<label class="at-opt">Raio<input type="range" min="1" max="6" step="1" value="' + ui.tileRadius + '" data-at-opt="tileRadius" /><span data-at-optval="tileRadius">' + ui.tileRadius + '</span></label>';
      else html += '<span class="text-xs text-muted">' + escapeHtml(TOOLS.fill.hint) + '</span>';
    } else if (t === 'brush' || t === 'eraser' || t === 'fill') {
      if (t !== 'eraser') {
        // procedurais + texturas do pacote usadas por último; a biblioteca completa abre no botão
        var texIds = TERRAINS.filter(function (tr) { return !tr.hidden || ui.terrain === tr.id; }).map(function (tr) { return tr.id; }).concat(ui.recentTex.filter(function (id) { return PACK_TEX[id]; }));
        if (PACK_TEX[ui.terrain] && texIds.indexOf(ui.terrain) === -1) texIds.push(ui.terrain);
        html += '<div class="at-terrains">' + texIds.map(function (id) {
          return '<button type="button" class="at-terrain' + (ui.terrain === id ? ' at-terrain-on' : '') + '" data-at-terrain="' + id + '" title="' + escapeHtml(terrainInfo(id).label) + '" style="background-image:url(' + terrainThumb(id) + ')"></button>';
        }).join('') +
          (PACK.textures.length ? '<button type="button" class="btn-ghost py-1 text-xs at-lib-btn" data-at="pick-tex" title="Todas as texturas do pacote (' + PACK.textures.length + ')">' + GDC.icon('layout-grid', { size: 12 }) + 'Texturas</button>' : '') +
          '</div>';
      }
      if (t !== 'fill') html += range('brush', 10, 800, 5, ui.brush, 'Tamanho');
      html += moreOpen();
      html += range('opacity', 0.05, 1, 0.05, ui.opacity, 'Opacidade', pct);
      if (t === 'brush' && isTint(ui.terrain)) html += range('flow', 0.05, 1, 0.05, ui.flow, '<span title="Quanto cada passada cobre: baixa = véu suave que encorpa com mais passadas; alta = cor cheia de primeira">Força</span>', pct);
      if (t !== 'eraser' && WC_TEX.indexOf(ui.terrain) !== -1) html += range('texScale', 0.1, 1.5, 0.05, ui.texScale, '<span title="Tamanho dos detalhes da textura do material (pedras, tufos, rachaduras)">Textura</span>', function (v) { return Number(v).toFixed(2) + '×'; });
      html += '</span>';
      if (t === 'fill') html += '<span class="text-xs text-muted">Preenche até a borda de outro terreno ou do mapa</span>';
    } else if (t === 'decal') {
      var decIds = ui.recentDecal.filter(function (id) { return PACK_BR[id]; });
      if (!decIds.length) decIds = PACK.brushes.slice(0, 8).map(function (b) { return b.id; });
      if (PACK_BR[ui.decal] && decIds.indexOf(ui.decal) === -1) decIds.unshift(ui.decal);
      html += '<div class="at-terrains">' + decIds.slice(0, 10).map(function (id) {
        return '<button type="button" class="at-terrain at-decal' + (ui.decal === id ? ' at-terrain-on' : '') + '" data-at-decal="' + id + '" title="' + escapeHtml(PACK_BR[id].name) + '" style="background-image:url(' + PACK_BR[id].src + ')"></button>';
      }).join('') +
        '<button type="button" class="btn-ghost py-1 text-xs at-lib-btn" data-at="pick-decal" title="Todos os pincéis">' + GDC.icon('layout-grid', { size: 12 }) + 'Pincéis (' + PACK.brushes.length + ')</button>' +
        '<span class="at-opt-label">' + escapeHtml((PACK_BR[ui.decal] || { name: '' }).name) + '</span></div>';
      html += range('brush', 10, 800, 5, ui.brush, 'Tamanho');
      html += moreOpen() + range('opacity', 0.05, 1, 0.05, ui.opacity, 'Opacidade', pct) + '</span>';
    } else if (t === 'stamp') {
      html += '<div class="at-stamps">' + STAMP_ORDER.map(function (k) {
        if (!stampIconCache[k]) stampIconCache[k] = stampIcon(k);
        return '<button type="button" class="at-stamp' + (ui.stamp === k ? ' at-stamp-on' : '') + '" data-at-stamp="' + k + '" title="' + escapeHtml(STAMPS[k].label) + '"><img src="' + stampIconCache[k] + '" alt="" /></button>';
      }).join('') +
        '<label class="at-stamp at-stamp-upload' + (ui.stamp === 'image' ? ' at-stamp-on' : '') + '" title="Usar uma imagem sua (PNG com fundo transparente)">' + GDC.icon('image', { size: 14 }) + '<input type="file" accept="image/*" class="hidden" data-at-stamp-upload /></label>' +
        (LIB_ITEM[ui.stamp] ? '<button type="button" class="at-stamp at-stamp-on at-lib-cur" data-at="pick-lib" title="' + escapeHtml(LIB_ITEM[ui.stamp].name) + '"><span style="' + libThumb(LIB_ITEM[ui.stamp], 30) + '"></span></button>' : '') +
        (LIB_LIST.length ? '<button type="button" class="btn-ghost py-1 text-xs at-lib-btn" data-at="pick-lib" title="Biblioteca de estampas: ' + LIB_LIST.length + ' desenhos em ' + LIB.themes.length + ' temas">' + GDC.icon('layout-grid', { size: 12 }) + 'Biblioteca</button>' : '') +
        (PACK_BR[ui.stamp] ? '<button type="button" class="at-stamp at-stamp-on" data-at="pick-stamp" title="' + escapeHtml(PACK_BR[ui.stamp].name) + '"><img src="' + PACK_BR[ui.stamp].src + '" alt="" /></button>' : '') +
        (PACK.brushes.length ? '<button type="button" class="btn-ghost py-1 text-xs at-lib-btn" data-at="pick-stamp" title="Biblioteca de carimbos: objetos (sci-fi e ruínas), árvores, rochas, cristais...">' + GDC.icon('layout-grid', { size: 12 }) + 'Pacote</button>' : '') + '</div>';
      html += range('stampScale', 0.3, 12, 0.1, ui.stampScale, 'Escala', function (v) { return Number(v).toFixed(1) + '×'; });
      html += '<span class="at-opt at-flip"><button type="button" class="lp-mini-btn' + (ui.stampFx ? ' at-flip-on' : '') + '" data-at="stamp-fx" title="Espelhar na horizontal" aria-pressed="' + ui.stampFx + '">⇋</button><button type="button" class="lp-mini-btn' + (ui.stampFy ? ' at-flip-on' : '') + '" data-at="stamp-fy" title="Espelhar na vertical" aria-pressed="' + ui.stampFy + '">⇵</button></span>';
      html += moreOpen();
      html += range('stampRot', -180, 180, 15, ui.stampRot, 'Giro', function (v) { return v + '°'; });
      html += '<label class="at-opt" title="Cada carimbo sai com um giro sorteado — bom pra árvores e pedras"><input type="checkbox" data-at-opt="stampRandRot"' + (ui.stampRandRot ? ' checked' : '') + ' /> Giro aleatório</label>';
      html += '<label class="at-opt" title="Cada carimbo sai espelhado ou não, por sorteio — quebra a repetição de florestas e montanhas"><input type="checkbox" data-at-opt="stampRandFlip"' + (ui.stampRandFlip ? ' checked' : '') + ' /> Espelhar aleatório</label>';
      html += range('stampOpacity', 0.05, 1, 0.05, ui.stampOpacity, 'Opacidade', pct);
      html += '<label class="at-opt"><input type="checkbox" data-at-opt="scatter"' + (ui.scatter ? ' checked' : '') + ' /> Espalhar (arrastar)</label></span>';
    } else if (t === 'text') {
      html += '<label class="at-opt">Estilo <select class="input-field py-1 text-xs" data-at-opt="labelStyle">' + Object.keys(LABEL_STYLES).map(function (k) { return '<option value="' + k + '"' + (k === ui.labelStyle ? ' selected' : '') + '>' + LABEL_STYLES[k].label + '</option>'; }).join('') + '</select></label>';
    } else if (t === 'region') {
      html += '<label class="at-opt">Cor <input type="color" class="gdd-layout-color" data-at-opt="regionColor" value="' + ui.regionColor + '" /></label>' +
        (draft && draft.type === 'region' ? '<button type="button" class="btn-ghost py-1 text-xs" data-at="finish">Fechar região</button>' : '');
    } else if (t === 'path') {
      html += pathKindButtons('data-at-pathkind', ui.pathKind);
    } else if (t === 'relief') {
      html += pathKindButtons('data-at-rangekind', ui.rangeKind, RELIEF_KINDS);
      html += range('rangeDensity', 0.4, 2, 0.1, ui.rangeDensity, '<span title="Quantas montanhas, morros e plantas por trecho do traço">Densidade</span>', function (v) { return Math.round(Number(v) * 100) + '%'; });
    } else {
      html += '<span class="text-xs text-muted">' + escapeHtml(toolHint(t)) + '</span>';
    }
    optbarEl.innerHTML = html;
  }
  var tileSwatchCache = {};
  function tileSwatchStyle(tl) {
    if (tl.imageId) { var e = loadImage(tl.imageId); if (e && e.img) { try { if (!tileSwatchCache[tl.imageId]) { var cv = document.createElement('canvas'); cv.width = cv.height = 64; var c = cv.getContext('2d'), sc = Math.max(64 / e.img.width, 64 / e.img.height); c.drawImage(e.img, 32 - e.img.width * sc / 2, 32 - e.img.height * sc / 2, e.img.width * sc, e.img.height * sc); tileSwatchCache[tl.imageId] = cv.toDataURL(); } return 'background-image:url(' + tileSwatchCache[tl.imageId] + ')'; } catch (er) { /* canvas sujo */ } } return 'background:#64748b'; }
    if (tl.terrain && isTerrainId(tl.terrain)) return 'background-image:url(' + terrainThumb(tl.terrain) + ');background-size:cover';
    return 'background:' + (tl.color || '#9ca3af');
  }

  function tilesetMarkup(map) {
    var counts = {};
    Object.keys(map.hex.tiles).forEach(function (k) { var id = map.hex.tiles[k]; counts[id] = (counts[id] || 0) + 1; });
    var list = map.tileset.map(function (tl) {
      var kindSel = tl.imageId ? '<span class="text-xs text-muted">imagem</span>' :
        '<select class="input-field py-1 text-xs" data-atile="terrain" data-tile-id="' + tl.id + '" title="Textura"><option value="">Cor sólida</option><optgroup label="Procedurais">' + TERRAINS.map(function (tr) { return '<option value="' + tr.id + '"' + (tl.terrain === tr.id ? ' selected' : '') + '>' + escapeHtml(tr.label) + '</option>'; }).join('') + '</optgroup>' +
        PACK.textureCats.map(function (cat) { return '<optgroup label="' + escapeHtml(cat) + '">' + PACK.textures.filter(function (x) { return x.cat === cat; }).map(function (x) { return '<option value="' + x.id + '"' + (tl.terrain === x.id ? ' selected' : '') + '>' + escapeHtml(x.name) + '</option>'; }).join('') + '</optgroup>'; }).join('') + '</select>' +
        (tl.terrain ? '' : '<input type="color" class="gdd-layout-color" data-atile="color" data-tile-id="' + tl.id + '" value="' + (tl.color || '#9ca3af') + '" />');
      return '<li class="at-tile-row' + (ui.tileId === tl.id ? ' at-tile-row-on' : '') + '">' +
        '<button type="button" class="at-terrain at-tile" data-at-tile="' + tl.id + '" title="Usar esta peça" style="' + tileSwatchStyle(tl) + '"></button>' +
        '<input type="text" class="input-field py-1 text-xs flex-1" data-atile="name" data-tile-id="' + tl.id + '" maxlength="60" value="' + escapeHtml(tl.name) + '" />' +
        '<span class="text-xs text-muted" title="Hexágonos com esta peça">' + (counts[tl.id] || 0) + '</span>' +
        '<button type="button" class="lp-mini-btn" data-at-tile-del="' + tl.id + '" title="Excluir peça (limpa os hexágonos dela)">' + GDC.icon('trash-2', { size: 12 }) + '</button>' +
        '<div class="at-tile-kind">' + kindSel + '</div></li>';
    }).join('');
    return '<ul class="at-tileset">' + (list || '<li class="text-xs text-muted">Nenhuma peça. Adicione uma textura, cor ou imagem sua.</li>') + '</ul>' +
      '<div class="flex flex-wrap gap-1 mt-2">' +
      '<button type="button" class="btn-ghost py-1 text-xs" data-at="tile-add">' + GDC.icon('plus', { size: 12 }) + 'Peça</button>' +
      '<label class="btn-ghost py-1 text-xs cursor-pointer" title="Imagem sua (PNG/JPG). Ela é recortada no formato do hexágono.">' + GDC.icon('image', { size: 12 }) + 'Peça de imagem<input type="file" accept="image/*" class="hidden" data-at-tile-upload /></label></div>';
  }

  function secHead(title, icon, extra) { return '<div class="lp-sec-head">' + GDC.icon(icon, { size: 13 }) + '<span class="flex-1">' + escapeHtml(title) + '</span>' + (extra || '') + '</div>'; }

  function selectionMarkup(map) {
    if (multi.length) {
      var cnt = {}; multi.forEach(function (m) { cnt[m.type] = (cnt[m.type] || 0) + 1; });
      var NAMES = { stamp: ['carimbo', 'carimbos'], label: ['rótulo', 'rótulos'], region: ['região', 'regiões'], path: ['caminho/relevo', 'caminhos/relevos'] };
      return '<p class="at-sel-title">' + multi.length + (multi.length === 1 ? ' objeto selecionado' : ' objetos selecionados') + '</p>' +
        '<p class="text-xs text-muted">' + Object.keys(cnt).map(function (k) { return cnt[k] + ' ' + NAMES[k][cnt[k] === 1 ? 0 : 1]; }).join(' · ') + '</p>' +
        '<p class="text-xs text-muted">Arraste dentro da seleção pra mover todos · Delete apaga · Esc limpa.</p>' +
        (cnt.stamp ? '<div class="flex gap-2 flex-wrap"><button type="button" class="btn-ghost py-1 text-xs" data-at="flip-x" title="Espelhar os carimbos na horizontal">⇋ Espelhar</button><button type="button" class="btn-ghost py-1 text-xs" data-at="multi-scale-dn" title="Diminuir os carimbos 10%">−10%</button><button type="button" class="btn-ghost py-1 text-xs" data-at="multi-scale-up" title="Aumentar os carimbos 10%">+10%</button></div>' +
          '<label class="at-prop"><span>Camada</span>' + orderButtons() + '</label>' : '') +
        '<button type="button" class="btn-ghost py-1 text-xs text-rose-500" data-at="delete-sel">' + GDC.icon('trash-2', { size: 12 }) + 'Apagar ' + multi.length + '</button>';
    }
    if (!selected) return '<p class="text-xs text-muted">Nada selecionado. Use a seta (V) e clique em algo no mapa.</p>';
    var it = findItem(map, selected), rows = '';
    var row = function (label, input) { return '<label class="at-prop"><span>' + label + '</span>' + input + '</label>'; };
    var num = function (f, val, min, max, step) { return '<input type="range" data-asel="' + f + '" min="' + min + '" max="' + max + '" step="' + step + '" value="' + val + '" />'; };
    var del = '<button type="button" class="btn-ghost py-1 text-xs text-rose-500" data-at="delete-sel">' + GDC.icon('trash-2', { size: 12 }) + 'Remover</button>';
    if (selected.type === 'stamp' && it) {
      var isPack = !!PACK_BR[it.k], isLib = !!LIB_ITEM[it.k], plain = it.k !== 'image' && !isPack && !isLib;
      rows = (isLib ? '<p class="text-xs text-muted">' + escapeHtml(LIB_ITEM[it.k].name) + ' · ' + escapeHtml(LIB_ITEM[it.k].theme.name + ' › ' + LIB_ITEM[it.k].cat.name) + '</p>' : '') + (isPack ? '<p class="text-xs text-muted">' + escapeHtml(PACK_BR[it.k].name) + ' · ' + escapeHtml(PACK_BR[it.k].cat) + '</p>' : '') + (plain ? row('Tipo', '<select class="input-field py-1 text-xs" data-asel="k">' + STAMP_ORDER.map(function (k) { return '<option value="' + k + '"' + (k === it.k ? ' selected' : '') + '>' + STAMPS[k].label + '</option>'; }).join('') + '</select>') : '') +
        row('Escala', num('s', it.s, 0.3, 12, 0.1)) + row('Rotação', num('r', it.r, -180, 180, 1)) +
        row('Espelhar', '<span class="at-flip"><button type="button" class="lp-mini-btn' + (it.fx ? ' at-flip-on' : '') + '" data-at="flip-x" title="Espelhar na horizontal (F)">⇋</button><button type="button" class="lp-mini-btn' + (it.fy ? ' at-flip-on' : '') + '" data-at="flip-y" title="Espelhar na vertical (Shift+F)">⇵</button></span>') +
        row('Opacidade', num('o', it.o > 0 ? it.o : 1, 0.05, 1, 0.05)) +
        row('Camada', orderButtons() + '<span class="text-xs text-muted at-order-pos">' + (map.stamps.indexOf(it) + 1) + ' de ' + map.stamps.length + '</span>') +
        (plain ? row('Cor', '<input type="color" class="gdd-layout-color" data-asel="c" value="' + (it.c || (STYLES[map.style] || STYLES.wasteland).fill) + '" /><button type="button" class="lp-mini-btn" data-at="color-reset" title="Cor padrão do estilo">' + GDC.icon('rotate-ccw', { size: 12 }) + '</button>') : '') +
        '<div class="flex gap-2"><button type="button" class="btn-ghost py-1 text-xs" data-at="dup-sel">' + GDC.icon('copy', { size: 12 }) + 'Duplicar</button>' + del + '</div>';
      return '<p class="at-sel-title">Carimbo</p>' + rows;
    }
    if (selected.type === 'label' && it) {
      rows = row('Texto', '<input type="text" class="input-field py-1 text-xs" data-asel="text" value="' + escapeHtml(it.text) + '" />') +
        row('Estilo', '<select class="input-field py-1 text-xs" data-asel="style">' + Object.keys(LABEL_STYLES).map(function (k) { return '<option value="' + k + '"' + (k === it.style ? ' selected' : '') + '>' + LABEL_STYLES[k].label + '</option>'; }).join('') + '</select>') +
        row('Tamanho', num('size', it.size, 0.2, 6, 0.05)) + row('Curva', num('curve', it.curve, -1, 1, 0.05)) + row('Rotação', num('r', it.r, -180, 180, 1)) +
        row('Cor', '<input type="color" class="gdd-layout-color" data-asel="c" value="' + (it.c || (STYLES[map.style] || STYLES.wasteland).ink) + '" /><button type="button" class="lp-mini-btn" data-at="color-reset" title="Cor padrão do estilo">' + GDC.icon('rotate-ccw', { size: 12 }) + '</button>') + del;
      return '<p class="at-sel-title">Rótulo</p>' + rows;
    }
    if (selected.type === 'region' && it) {
      rows = row('Nome', '<input type="text" class="input-field py-1 text-xs" data-asel="name" value="' + escapeHtml(it.name) + '" placeholder="Ex.: Zona Vermelha" />') +
        row('Cor', '<input type="color" class="gdd-layout-color" data-asel="c" value="' + it.c + '" />') +
        row('Borda tracejada', '<input type="checkbox" data-asel="dash"' + (it.dash ? ' checked' : '') + ' />') + del;
      return '<p class="at-sel-title">Região</p>' + rows;
    }
    if (selected.type === 'path' && it && isRelief(it.kind)) {
      rows = row('Nome', '<input type="text" class="input-field py-1 text-xs" data-asel="name" value="' + escapeHtml(it.name) + '" placeholder="Ex.: Montes Cinzentos" />') +
        '<div class="at-pathkinds-row">' + pathKindButtons('data-at-setkind', it.kind, RELIEF_KINDS) + '</div>' +
        row('Densidade', num('d', it.d || 1, 0.4, 2, 0.1)) +
        '<p class="text-xs text-muted">Arraste os pontos pra mudar o traçado; arraste uma bolinha do meio pra criar um ponto; duplo clique num ponto apaga.</p>' + del;
      return '<p class="at-sel-title">Relevo</p>' + rows;
    }
    if (selected.type === 'path' && it) {
      rows = row('Nome', '<input type="text" class="input-field py-1 text-xs" data-asel="name" value="' + escapeHtml(it.name) + '" />') +
        '<div class="at-pathkinds-row">' + pathKindButtons('data-at-setkind', it.kind) + '</div>' +
        '<p class="text-xs text-muted">Arraste os pontos pra mudar o traçado; arraste uma bolinha do meio pra criar um ponto; duplo clique num ponto apaga.</p>' + del;
      return '<p class="at-sel-title">Caminho</p>' + rows;
    }
    if (selected.type === 'compass') {
      return '<p class="at-sel-title">Rosa dos ventos</p>' + row('Tamanho', '<input type="range" data-acomp="size" min="30" max="1500" step="5" value="' + map.compass.size + '" />') +
        '<button type="button" class="btn-ghost py-1 text-xs" data-at="delete-sel">' + GDC.icon('eye-off', { size: 12 }) + 'Ocultar</button>';
    }
    if (selected.type === 'hex' && map.kind === 'hex') {
      var hp = selected.key.split(','), hk = selected.key;
      return '<p class="at-sel-title">Hexágono ' + colName(Number(hp[0])) + (Number(hp[1]) + 1) + '</p>' +
        row('Peça', '<select class="input-field py-1 text-xs" data-ahex="tile"><option value="">— vazio —</option>' + map.tileset.map(function (tl) { return '<option value="' + tl.id + '"' + (map.hex.tiles[hk] === tl.id ? ' selected' : '') + '>' + escapeHtml(tl.name) + '</option>'; }).join('') + '</select>') +
        '<label class="at-prop at-prop-col"><span>Nota</span><textarea class="input-field py-1 text-xs" rows="4" data-ahex="note" maxlength="2000" placeholder="Encontro, recurso, segredo, gancho de quest…">' + escapeHtml(map.hex.notes[hk] || '') + '</textarea></label>' +
        '<button type="button" class="btn-ghost py-1 text-xs text-rose-500" data-at="delete-sel">' + GDC.icon('eraser', { size: 12 }) + 'Limpar hexágono</button>';
    }
    if (selected.type === 'sector' && map.kind === 'radial') {
      var ring = map.radial.rings[selected.ring]; if (!ring) return '';
      var cell = ring.cells[selected.sector] || { name: '', c: null };
      var autoCol = ring.c || SECTOR_COLORS[(selected.ring * 3 + selected.sector) % SECTOR_COLORS.length];
      return '<p class="at-sel-title">Setor ' + (selected.sector + 1) + ' · ' + escapeHtml(ring.name || 'Anel ' + (selected.ring + 1)) + '</p>' +
        row('Nome', '<input type="text" class="input-field py-1 text-xs" data-asec="name" value="' + escapeHtml(cell.name) + '" placeholder="Ex.: Mercado" />') +
        row('Cor', '<input type="color" class="gdd-layout-color" data-asec="c" value="' + (cell.c || autoCol) + '" /><button type="button" class="lp-mini-btn" data-at="sector-color-reset" title="Cor do anel">' + GDC.icon('rotate-ccw', { size: 12 }) + '</button>');
    }
    return '';
  }

  function radialMarkup(map) {
    var rd = map.radial;
    var rings = rd.rings.map(function (ring, i) {
      return (
        '<div class="at-ring" data-ring="' + i + '">' +
        '  <div class="at-ring-head"><input type="color" class="gdd-layout-color" data-aring="c" value="' + (ring.c || SECTOR_COLORS[(i * 3) % SECTOR_COLORS.length]) + '" title="Cor do anel" />' +
        '    <input type="text" class="input-field py-1 text-xs" data-aring="name" value="' + escapeHtml(ring.name) + '" placeholder="Nome do anel" />' +
        '    <button type="button" class="lp-mini-btn" data-at="ring-remove" title="Remover anel">' + GDC.icon('trash-2', { size: 12 }) + '</button></div>' +
        '  <div class="at-ring-grid">' +
        '    <label>Interno %<input type="number" min="0" max="100" step="1" class="input-field py-1 text-xs" data-aring="r0" value="' + Math.round(ring.r0 * 100) + '" /></label>' +
        '    <label>Externo %<input type="number" min="0" max="100" step="1" class="input-field py-1 text-xs" data-aring="r1" value="' + Math.round(ring.r1 * 100) + '" /></label>' +
        '    <label>Setores<input type="number" min="1" max="48" step="1" class="input-field py-1 text-xs" data-aring="sectors" value="' + ring.sectors + '" /></label>' +
        '    <label>Giro °<input type="number" min="-360" max="360" step="5" class="input-field py-1 text-xs" data-aring="offset" value="' + ring.offset + '" /></label>' +
        '  </div>' +
        '</div>'
      );
    }).join('');
    var sp = rd.spokes;
    return (
      '<p class="text-xs text-muted">Clique num setor (ferramenta seta) pra dar nome e cor. Percentuais são do raio total.</p>' +
      rings +
      '<button type="button" class="btn-ghost py-1 text-xs" data-at="ring-add">' + GDC.icon('plus', { size: 12 }) + 'Anel</button>' +
      '<p class="at-sel-title mt-2">Ramais radiais</p>' +
      '<div class="at-ring-grid">' +
      '  <label>Quantidade<input type="number" min="0" max="48" step="1" class="input-field py-1 text-xs" data-aspoke="count" value="' + sp.count + '" /></label>' +
      '  <label>Giro °<input type="number" min="-360" max="360" step="5" class="input-field py-1 text-xs" data-aspoke="offset" value="' + sp.offset + '" /></label>' +
      '  <label>De %<input type="number" min="0" max="120" step="1" class="input-field py-1 text-xs" data-aspoke="r0" value="' + Math.round(sp.r0 * 100) + '" /></label>' +
      '  <label>Até %<input type="number" min="0" max="120" step="1" class="input-field py-1 text-xs" data-aspoke="r1" value="' + Math.round(sp.r1 * 100) + '" /></label>' +
      '  <label>Largura<input type="number" min="1" max="2000" step="1" class="input-field py-1 text-xs" data-aspoke="width" value="' + sp.width + '" /></label>' +
      '  <label>Nome<input type="text" class="input-field py-1 text-xs" data-aspoke="name" value="' + escapeHtml(sp.name) + '" placeholder="Ramal" /></label>' +
      '</div>' +
      '<label class="at-prop"><span>Contorno externo (anel de hexágonos)</span><input type="checkbox" data-amap="dome"' + (rd.dome ? ' checked' : '') + ' /></label>' +
      '<label class="at-prop"><span>Raio (unidades)</span><input type="number" min="50" max="20000" step="10" class="input-field py-1 text-xs" data-amap="R" value="' + rd.R + '" /></label>'
    );
  }

  function settingsMarkup(map) {
    if (map.kind === 'radial') return '';
    if (map.kind === 'hex') {
      var hx = map.hex;
      return (
        '<div class="at-ring-grid">' +
        '  <label>Colunas<input type="number" min="1" max="200" step="1" class="input-field py-1 text-xs" data-ahexmap="cols" value="' + hx.cols + '" /></label>' +
        '  <label>Linhas<input type="number" min="1" max="200" step="1" class="input-field py-1 text-xs" data-ahexmap="rows" value="' + hx.rows + '" /></label>' +
        '  <label>Tamanho<input type="number" min="10" max="2000" step="5" class="input-field py-1 text-xs" data-ahexmap="size" value="' + hx.size + '" /></label>' +
        '</div>' +
        '<label class="at-prop"><span>Orientação</span><select class="input-field py-1 text-xs" data-ahexmap="orient"><option value="pointy"' + (hx.orient !== 'flat' ? ' selected' : '') + '>Vértice pra cima</option><option value="flat"' + (hx.orient === 'flat' ? ' selected' : '') + '>Lado pra cima</option></select></label>' +
        '<label class="at-prop"><span>Linhas da malha</span><input type="checkbox" data-ahexmap="lines"' + (hx.lines ? ' checked' : '') + ' /></label>' +
        '<label class="at-prop"><span>Coordenadas nas bordas</span><input type="checkbox" data-amap="gridLabels"' + (map.grid.labels ? ' checked' : '') + ' /></label>' +
        '<label class="at-prop"><span>Coordenada em cada hexágono</span><input type="checkbox" data-ahexmap="coordsIn"' + (hx.coordsIn ? ' checked' : '') + ' /></label>' +
        '<label class="at-prop"><span>Rosa dos ventos</span><input type="checkbox" data-amap="compassOn"' + (map.compass.on ? ' checked' : '') + ' /></label>' +
        '<p class="text-xs text-muted mt-1">Reduzir colunas/linhas descarta as peças e notas que ficarem fora.</p>'
      );
    }
    return (
      '<div class="at-ring-grid">' +
      '  <label>Largura<input type="number" min="200" max="40000" step="50" class="input-field py-1 text-xs" data-amap="width" value="' + map.width + '" /></label>' +
      '  <label>Altura<input type="number" min="200" max="40000" step="50" class="input-field py-1 text-xs" data-amap="height" value="' + map.height + '" /></label>' +
      '  <label>' + (map.grid.shape === 'hex' ? 'Hexágono' : 'Quadrante') + '<input type="number" min="10" max="5000" step="10" class="input-field py-1 text-xs" data-amap="cell" value="' + map.grid.cell + '" /></label>' +
      '</div>' +
      '<label class="at-prop"><span>Grade (G)</span><input type="checkbox" data-amap="gridOn"' + (map.grid.on ? ' checked' : '') + ' /></label>' +
      '<label class="at-prop"><span>Formato da grade</span><select class="input-field py-1 text-xs" data-amap="gridShape"><option value="square"' + (map.grid.shape !== 'hex' ? ' selected' : '') + '>Quadrada</option><option value="hex"' + (map.grid.shape === 'hex' ? ' selected' : '') + '>Hexagonal</option></select></label>' +
      '<label class="at-prop"><span>Coordenadas nas bordas</span><input type="checkbox" data-amap="gridLabels"' + (map.grid.labels ? ' checked' : '') + ' /></label>' +
      '<label class="at-prop"><span>Rosa dos ventos</span><input type="checkbox" data-amap="compassOn"' + (map.compass.on ? ' checked' : '') + ' /></label>'
    );
  }

  function refreshPanel() {
    var el = root && root.querySelector('#at-panel'); if (!el) return;
    el.style.display = ui.panelOpen ? '' : 'none';
    var map = activeMap();
    var mapsHtml = '<ul class="lp-map-list">' + modeMaps().map(function (m) {
      return '<li class="lp-map-item' + (map && m.id === map.id ? ' lp-map-item-active' : '') + '">' +
        '<button type="button" class="lp-map-open" data-at-open="' + m.id + '">' + GDC.icon(m.kind === 'radial' ? 'circle-dot' : (m.kind === 'hex' ? 'hexagon' : 'map'), { size: 12 }) + '<span>' + escapeHtml(m.name) + '</span></button>' +
        '<button type="button" class="lp-mini-btn" data-at-dup="' + m.id + '" title="Duplicar">' + GDC.icon('copy', { size: 12 }) + '</button>' +
        '<button type="button" class="lp-mini-btn" data-at-del="' + m.id + '" title="Excluir">' + GDC.icon('trash-2', { size: 12 }) + '</button></li>';
    }).join('') + '</ul>';
    var html =
      '<div class="lp-sec">' + secHead(mode === 'hex' ? 'Tilesets' : 'Mapas', mode === 'hex' ? 'hexagon' : 'map', mode === 'hex' ?
        '<button type="button" class="lp-mini-btn" data-at="new-hex" title="Novo tileset hexagonal">' + GDC.icon('plus', { size: 12 }) + '</button>' :
        '<button type="button" class="lp-mini-btn" data-at="new-world" title="Novo mapa de mundo">' + GDC.icon('map', { size: 12 }) + '</button>' +
        '<button type="button" class="lp-mini-btn" data-at="new-radial" title="Nova planta radial">' + GDC.icon('circle-dot', { size: 12 }) + '</button>') +
      (map ? '<input type="text" class="input-field lp-name-input" data-amap="name" maxlength="80" value="' + escapeHtml(map.name) + '" />' : '') + mapsHtml + '</div>';
    if (map) {
      html += '<div class="lp-sec">' + secHead('Camadas', 'layers') + '<ul class="at-layers">' +
        GDC.ATLAS_LAYER_IDS.filter(function (id) { return id !== 'structure' || map.kind === 'radial'; }).map(function (id) {
          var l = map.layers[id];
          return '<li><span class="flex-1">' + (id === 'terrain' && map.kind === 'hex' ? 'Peças' : LAYER_LABELS[id]) + '</span>' +
            '<button type="button" class="lp-mini-btn' + (l.visible ? '' : ' at-off') + '" data-at-layer-vis="' + id + '" title="' + (l.visible ? 'Ocultar' : 'Mostrar') + '">' + GDC.icon(l.visible ? 'eye' : 'eye-off', { size: 12 }) + '</button>' +
            '<button type="button" class="lp-mini-btn' + (l.locked ? ' wp-btn-on' : '') + '" data-at-layer-lock="' + id + '" title="' + (l.locked ? 'Destravar' : 'Travar') + '">' + GDC.icon(l.locked ? 'lock' : 'lock-open', { size: 12 }) + '</button></li>';
        }).join('') + '</ul></div>';
      if (map.kind === 'hex') html += '<div class="lp-sec">' + secHead('Tileset', 'hexagon') + tilesetMarkup(map) + '</div>';
      html += '<div class="lp-sec">' + secHead('Seleção', 'mouse-pointer-2') + selectionMarkup(map) + '</div>';
      if (map.kind === 'radial') html += '<div class="lp-sec">' + secHead('Estrutura radial', 'circle-dot') + radialMarkup(map) + '</div>';
      else html += '<div class="lp-sec">' + secHead('Mapa', 'settings-2') + settingsMarkup(map) + '</div>';
      html += '<div class="lp-sec">' + secHead('Resumo', 'list') + '<p class="text-xs text-muted">' + (map.kind === 'hex' ? Object.keys(map.hex.tiles).length + ' de ' + (map.hex.cols * map.hex.rows) + ' hexágonos pintados · ' + Object.keys(map.hex.notes).length + ' notas · ' : map.strokes.length + ' traços de terreno · ') + '' + map.stamps.length + ' carimbos · ' + map.labels.length + ' rótulos · ' + map.regions.length + ' regiões · ' + map.paths.length + ' caminhos</p></div>';
    }
    el.innerHTML = html;
    var empty = root.querySelector('#at-empty'); if (empty) { empty.style.display = map ? 'none' : ''; empty.innerHTML = emptyMarkup(); }
    renderTopbar();
  }

  function emptyMarkup() {
    var b = function (a, icon, label, amber) { return '<button type="button" class="btn-ghost py-1.5 text-xs" data-at="' + a + '">' + GDC.icon(icon, { size: 13, className: amber ? 'text-amber-400' : '' }) + label + '</button>'; };
    if (mode === 'hex') return '<div class="lp-empty-card"><p class="font-semibold text-primary text-sm">Nenhum tileset hexagonal ainda</p>' +
      '<p class="text-xs text-secondary mt-1">Uma malha de hexágonos que você pinta peça a peça (texturas, cores ou imagens suas), com nota por hexágono — hexcrawl, mapa de campanha, tabuleiro estratégico.</p>' +
      '<div class="flex flex-wrap justify-center gap-2 mt-3">' + b('new-hex', 'hexagon', 'Novo tileset hexagonal') + b('example-hex', 'sparkles', 'Exemplo: hexcrawl', true) + '</div></div>';
    return '<div class="lp-empty-card"><p class="font-semibold text-primary text-sm">Nenhum mapa de mundo ainda</p>' +
      '<p class="text-xs text-secondary mt-1">Crie um mapa livre (terreno, carimbos, rosa dos ventos e quadrantes) ou uma planta radial (anéis, setores e ramais — cidade circular, base, estação).</p>' +
      '<div class="flex flex-wrap justify-center gap-2 mt-3">' + b('new-world', 'map', 'Mapa de mundo') + b('new-radial', 'circle-dot', 'Planta radial') + b('example-radial', 'sparkles', 'Exemplo: planta radial', true) + b('example-world', 'sparkles', 'Exemplo: mapa de mundo', true) + '</div></div>';
  }

  // ---------- Mapas novos / exemplos ----------
  var DEFAULT_TILES = ['sand', 'rock', 'scorched', 'grass', 'water', 'ruins'];
  function newHex(name) {
    var ts = TERRAINS.filter(function (t) { return DEFAULT_TILES.indexOf(t.id) !== -1; });
    if (ts.length < 3) ts = TERRAINS.slice(0, 6);
    return GDC.normalizeAtlasMap({ id: mid('atlas'), kind: 'hex', name: name || 'Tileset hexagonal', style: 'parchment',
      hex: { cols: 20, rows: 14, size: 120 }, compass: { on: false },
      tileset: ts.map(function (t) { return { id: mid('tile'), name: t.label, terrain: t.id }; }) });
  }
  /** Hexcrawl genérico: terreno por ruído simples + algumas notas. */
  function buildHexExample() {
    var m = newHex('Hexcrawl (exemplo)'), hx = m.hex, r = rng(7), ids = {};
    m.tileset.forEach(function (t) { ids[t.terrain] = t.id; });
    var pick = function (a) { for (var i = 0; i < a.length; i++) if (ids[a[i]]) return ids[a[i]]; return m.tileset[0].id; };
    var seeds = []; for (var i = 0; i < 9; i++) seeds.push([r() * hx.cols, r() * hx.rows, ['rock', 'grass', 'water', 'ruins', 'sand', 'grass', 'rock', 'scorched', 'water'][i]]);
    for (var y = 0; y < hx.rows; y++) for (var x = 0; x < hx.cols; x++) {
      var best = null, bd = 1e9;
      seeds.forEach(function (s) { var d = Math.hypot(s[0] - x, (s[1] - y) * 1.15) + r() * 1.6; if (d < bd) { bd = d; best = s; } });
      m.hex.tiles[x + ',' + y] = pick([best[2], 'sand']);
    }
    m.hex.notes['3,4'] = 'Vilarejo inicial — mercador, rumores sobre as ruínas.';
    m.hex.notes['12,7'] = 'Ruína guardada. Encontro: 3 sentinelas. Recompensa: mapa do subsolo.';
    m.hex.notes['16,2'] = 'Passagem na montanha, só abre depois da quest "A chave".';
    m.compass = { on: true, x: hBounds(hx).w - 160, y: 160, size: 120 };
    m.labels = [{ id: mid('lb'), text: 'Vale Esquecido', x: Math.round(hBounds(hx).w / 2), y: 120, style: 'region', size: 1.2, curve: 0.15, r: 0, c: null }];
    return GDC.normalizeAtlasMap(m);
  }
  function newWorld(name) {
    return GDC.normalizeAtlasMap({ id: mid('atlas'), kind: 'world', name: name || 'Mapa de mundo', width: 3000, height: 2000, style: 'chart' });
  }
  function newRadial(name) {
    return GDC.normalizeAtlasMap({ id: mid('atlas'), kind: 'radial', name: name || 'Planta radial', style: 'parchment',
      radial: { R: 1000, rings: [{ name: 'Centro', r0: 0, r1: 0.25, sectors: 1, cells: [{ name: 'Centro' }] }, { name: 'Anel', r0: 0.25, r1: 1, sectors: 6 }], spokes: { count: 0 }, dome: true } });
  }
  /** Exemplo genérico (cidade/base circular) — nada específico de um projeto. */
  function buildRadialExample() {
    return GDC.normalizeAtlasMap({
      id: mid('atlas'), kind: 'radial', name: 'Planta radial (exemplo)', style: 'parchment',
      compass: { on: true, x: 1000, y: -1000, size: 130 }, grid: { on: false },
      radial: {
        R: 1000, dome: true,
        rings: [
          { name: 'Núcleo', r0: 0, r1: 0.2, sectors: 1, cells: [{ name: 'Centro de comando' }], c: '#f59e0b' },
          { name: 'Anel interno', r0: 0.2, r1: 0.62, sectors: 6, offset: 0, cells: [
            { name: 'Laboratório' }, { name: 'Oficina' }, { name: 'Armazém' },
            { name: 'Mercado' }, { name: 'Residencial' }, { name: 'Enfermaria' }] },
          { name: 'Anel externo', r0: 0.62, r1: 1, sectors: 6, offset: 0, cells: [
            { name: 'Plantações', c: '#16a34a' }, { name: 'Criação de animais', c: '#84cc16' }, { name: 'Hangar', c: '#3b82f6' },
            { name: 'Energia', c: '#f43f5e' }, { name: 'Reciclagem', c: '#a8a29e' }, { name: 'Portões e defesa', c: '#14b8a6' }] },
        ],
        spokes: { count: 6, offset: 0, r0: 0.2, r1: 1, width: 28, name: '' },
      },
      labels: [{ text: 'Portão Sul', x: 0, y: 1080, style: 'small', size: 1.4 }, { text: 'Cidadela', x: 0, y: -1180, style: 'region', size: 1.1, curve: 0.25 }],
    });
  }
  /** Exemplo de mapa de mundo no estilo Carta: continente (Terra) com costa, lago, baía e ilhas (Mar),
   *  biomas em aquarela, rio/estrada/rota/fronteira, carimbos e rótulos. Nada específico de projeto. */
  function buildWorldExample() {
    var strokes = [];
    var st = function (t, s, pts, extra) { var o = { id: mid('st'), t: t, s: s, p: pts }; if (isTint(t)) o.f = 0.55; Object.keys(extra || {}).forEach(function (k) { o[k] = extra[k]; }); strokes.push(o); };
    // continente: contorno irregular (soma de ondulações) preenchido por anéis de Terra; cabos e ilhas
    var shore = function (k, n) {
      var pts = [];
      for (var i = 0; i <= n; i++) {
        var a = i / n * Math.PI * 2, f = 1 + 0.13 * Math.sin(3 * a + 1) + 0.09 * Math.sin(5 * a + 2.2) + 0.06 * Math.sin(8 * a + 0.4) + 0.035 * Math.sin(13 * a + 1.7) + 0.03 * Math.sin(21 * a + 0.9) + 0.02 * Math.sin(34 * a + 2.3);
        pts.push(Math.round(1480 + Math.cos(a) * 1080 * f * k), Math.round(1040 + Math.sin(a) * 520 * f * k));
      }
      return pts;
    };
    st('land', 230, shore(0.95, 90)); st('land', 330, shore(0.76, 72)); st('land', 380, shore(0.54, 56)); st('land', 380, shore(0.3, 40));
    st('land', 420, [900, 1040, 1500, 1040, 2100, 1040]);
    st('land', 230, [760, 1350, 640, 1560, 520, 1690]);
    st('land', 200, [2350, 640, 2520, 520, 2640, 440]);
    st('land', 200, [2690, 1500, 2770, 1580]);
    st('land', 150, [300, 520, 350, 560]);
    st('land', 110, [2860, 1760, 2870, 1770]);
    st('land', 90, [2470, 1700, 2475, 1705]);
    // lago, baía e enseada
    st('sea', 170, [1440, 1000, 1540, 1030]);
    st('sea', 230, [1260, 1680, 1290, 1470]);
    st('sea', 150, [1000, 430, 1020, 580]);
    // biomas (aquarela)
    st('meadow', 260, [1900, 900, 2150, 860, 2450, 950]);
    st('meadow', 240, [620, 1260, 900, 1450, 1100, 1500]);
    st('grass', 280, [650, 900, 900, 1050, 1150, 950, 1000, 1200, 750, 1150, 650, 1000]);
    st('meadow', 220, [780, 760, 1100, 720, 1300, 800]);
    st('sand', 250, [1700, 1250, 2000, 1300, 2220, 1200]);
    st('sand', 190, [1500, 1300, 1650, 1430]);
    st('grass', 220, [2460, 1000, 2620, 1150, 2520, 1300]);
    st('rock', 150, [2380, 610, 2560, 500]);
    st('rock', 210, [1440, 720, 1750, 680, 2050, 650, 2260, 730]);
    st('scorched', 180, [2290, 860, 2390, 800]);
    st('mutant', 210, [2230, 1040, 2400, 1110, 2300, 1210]);
    st('acid', 160, [880, 1340, 1060, 1400]);
    st('ruins', 140, [1640, 1050, 1740, 1110]);
    var sp = function (k, x, y, s2, r) { return { id: mid('sp'), k: k, x: x, y: y, s: s2, r: r || 0 }; };
    var stamps = [
      sp('mountain', 1500, 700, 2.2), sp('mountain', 1640, 650, 2.6), sp('mountain', 1790, 700, 2.2), sp('mountain', 1930, 640, 2.8),
      sp('mountain', 2080, 690, 2.2), sp('mountain', 2200, 650, 2), sp('cave', 1860, 770, 1),
      sp('crater', 2340, 830, 3), sp('danger', 2340, 830, 0.9),
      sp('pine', 720, 980, 1.1), sp('pine', 810, 1040, 1.2), sp('pine', 890, 960, 1), sp('tree', 1090, 1010, 1.1),
      sp('pine', 980, 1110, 1.1), sp('tree', 760, 1120, 1), sp('tree', 1170, 900, 1),
      sp('pine', 2480, 1040, 1), sp('pine', 2570, 1120, 1.1), sp('pine', 2520, 1230, 1), sp('mountain', 2470, 560, 1.6),
      sp('fungus', 2300, 1100, 1.4), sp('deadtree', 2390, 1150, 1.2), sp('deadtree', 2240, 1180, 1),
      sp('city', 1180, 1330, 1.8), sp('city', 2050, 1000, 2), sp('camp', 1960, 1290, 1.2),
      sp('ruin', 1680, 1070, 1.4), sp('ruin', 1740, 1110, 1), sp('tower', 640, 1510, 1.3), sp('poi', 2730, 1530, 1),
    ];
    return GDC.normalizeAtlasMap({
      id: mid('atlas'), kind: 'world', name: 'Mapa de mundo (exemplo)', width: 3000, height: 2000, style: 'chart',
      grid: { on: true, cell: 200, labels: true }, compass: { on: true, x: 2760, y: 260, size: 140 },
      strokes: strokes, stamps: stamps,
      regions: [{ id: mid('rg'), name: 'Zona proibida', pts: [2220, 740, 2470, 720, 2500, 930, 2260, 960], c: '#b91c1c', dash: true }],
      paths: [
        { id: mid('pa'), name: 'Rio Claro', kind: 'river', pts: [1900, 730, 1780, 840, 1620, 950, 1500, 1010, 1400, 1120, 1330, 1250, 1280, 1420] },
        { id: mid('pa'), name: 'Estrada do Rei', kind: 'road', pts: [1180, 1330, 1450, 1180, 1750, 1170, 2050, 1000] },
        { id: mid('pa'), name: 'Rota do Farol', kind: 'trail', pts: [1270, 1600, 1700, 1780, 2300, 1720, 2680, 1550] },
        { id: mid('pa'), name: 'Fronteira', kind: 'border', pts: [1680, 520, 1640, 780, 1700, 990, 1620, 1200, 1680, 1480] },
      ],
      labels: [
        { text: 'Reino de Valdor', x: 950, y: 830, style: 'region', size: 0.75, curve: 0.12 },
        { text: 'Ermos de Kar', x: 2060, y: 1430, style: 'region', size: 0.65, curve: -0.1 },
        { text: 'Mar das Brumas', x: 1700, y: 1880, style: 'region', size: 0.9, curve: 0.08 },
        { text: 'Montes Cinzentos', x: 1840, y: 560, style: 'place', size: 0.9 },
        { text: 'Porto Alto', x: 1100, y: 1420, style: 'place', size: 0.9 },
        { text: 'Cidadela', x: 2050, y: 1090, style: 'place', size: 0.9 },
        { text: 'Lago Espelho', x: 1490, y: 1090, style: 'small', size: 1 },
        { text: 'Pântano Verde', x: 970, y: 1470, style: 'small', size: 1.1 },
        { text: 'Ruínas de Odar', x: 1700, y: 1190, style: 'small', size: 1 },
        { text: 'Ilha do Farol', x: 2730, y: 1640, style: 'small', size: 1 },
      ].map(function (l) { l.id = mid('lb'); return l; }),
    });
  }
  function addMap(m) { atlas.maps.push(m); atlas.activeId = m.id; selected = null; draft = null; terrainKey = ''; if (onChange) onChange(); renderRail(); refreshPanel(); renderOptbar(); fitView(); }

  // ---------- Export ----------
  function exportPng() {
    var map = activeMap(); if (!map) return;
    var b = mapBounds(map), margin = map.kind === 'hex' && map.grid.labels ? Math.max(60, map.hex.size * 0.6) : map.kind === 'world' && map.grid.on && map.grid.labels ? Math.max(40, map.grid.cell * 0.5) : 40;
    var bw = b.w + margin * 2, bh = b.h + margin * 2;
    var W = ui.exportW, scale = W / bw, H = Math.round(bh * scale);
    if (W * H > 120e6) { W = Math.floor(Math.sqrt(120e6 * bw / bh)); scale = W / bw; H = Math.round(bh * scale); }
    var cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    var c = cv.getContext('2d');
    var v = { x: b.x - margin, y: b.y - margin, z: scale };
    var S = STYLES[map.style] || STYLES.wasteland;
    c.fillStyle = S.paper2; c.fillRect(0, 0, W, H);
    // A exportação monta as camadas da Carta no tamanho do PNG: guarda as da tela e devolve depois (antes
    // elas eram trocadas pelas do PNG e a pincelada seguinte refazia tudo), e solta os buffers grandes.
    var keep = { mid: chartMid, spare: midSpare, job: midJob };
    chartMid = null; midSpare = null; midJob = null;
    try { drawScene(c, map, v, W, H, {}); }
    finally {
      if (chartMid && chartMid !== keep.mid) { chartMid.tint.width = chartMid.tint.height = 0; chartMid.other.width = chartMid.other.height = 0; }
      [tintTmp, tintScr, opTmp, fillTmp].forEach(function (cv) { if (cv) { cv.width = 0; cv.height = 0; } });
      chartMid = keep.mid; midSpare = keep.spare; midJob = keep.job; tintTmp = null; tintScr = null; opTmp = null; fillTmp = null;
    }
    cv.toBlob(function (blob) {
      if (!blob) return;
      var a = document.createElement('a'); a.href = URL.createObjectURL(blob);
      a.download = (map.name || 'mapa').replace(/[\\/:*?"<>|]+/g, '-') + '.png';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000);
    }, 'image/png');
  }

  // ---------- Eventos de UI ----------
  function bind() {
    canvas.addEventListener('pointerdown', onPointerDown);
    canvas.addEventListener('pointermove', onPointerMove);
    canvas.addEventListener('pointerup', onPointerUp);
    canvas.addEventListener('pointercancel', onPointerUp);
    // iPad: Pencil pinta, dedos navegam (um arrasta, dois dão zoom), palma ignorada (js/stylus.js)
    if (GDC.stylus) GDC.stylus.attachCanvas(canvas, {
      panBy: function (dx, dy) { view.x -= dx / view.z; view.y -= dy / view.z; requestDraw(); },
      zoomBy: function (mx, my, f) { zoomAt(mx, my, view.z * f); },
      fingerTool: function () { return ui.tool === 'select' || ui.tool === 'marquee'; }, // com a seta ou a seleção em área, o dedo seleciona/move
      tool: function () { return ui.tool; }, setTool: function (t) { setTool(t); }, // dedo → seta; Pencil → ferramenta anterior
      undo: function () { if (!draft) undo(); }, redo: function () { if (!draft) redo(); }, // 2 dedos / 3 dedos
    });
    canvas.addEventListener('pointerleave', function () { if (draft && draft.type === 'cursor') { draft = null; requestDraw(); } });
    canvas.addEventListener('dblclick', function (e) {
      if (draft && (draft.type === 'region' || draft.type === 'path')) { e.preventDefault(); finishDraft(); return; }
      if (ui.tool === 'select') {
        var map = activeMap(); var p = worldOf(e);
        var ph = map && pathHandleAt(map, p);
        if (ph && !ph.mid) {
          var pid = selected.id;
          mutate(function (m) { var pa = findItem(m, { type: 'path', id: pid }); if (pa && pa.pts.length > 4) pa.pts.splice(ph.idx * 2, 2); });
          return;
        }
        var h = map && hitTest(map, p.x, p.y); if (h && h.type === 'label') startText(findItem(map, h).x, findItem(map, h).y, findItem(map, h));
      }
    });
    canvas.addEventListener('wheel', function (e) { e.preventDefault(); var p = worldOf(e); zoomAt(p.mx, p.my, view.z * (e.deltaY < 0 ? 1.15 : 1 / 1.15)); }, { passive: false });
    textInput.addEventListener('blur', function () { if (textEdit) commitText(); });
    global.addEventListener('keydown', onKeyDown);
    global.addEventListener('keyup', onKeyUp);
    if (typeof ResizeObserver !== 'undefined') new ResizeObserver(resizeCanvas).observe(wrapEl);
    stageEl.addEventListener('wpfullscreenchange', function () { renderTopbar(); setTimeout(resizeCanvas, 0); });

    root.addEventListener('click', function (e) {
      var t = e.target.closest('[data-at-pathkind], [data-at-rangekind], [data-at-setkind], [data-at], [data-at-tool], [data-at-terrain], [data-at-decal], [data-at-stamp], [data-at-open], [data-at-dup], [data-at-del], [data-at-layer-vis], [data-at-layer-lock], [data-at-tile], [data-at-tile-del]');
      if (!t || !root.contains(t)) return;
      var map = activeMap();
      if (t.hasAttribute('data-at-tool')) { setTool(t.getAttribute('data-at-tool')); return; }
      if (t.hasAttribute('data-at-terrain')) { ui.terrain = t.getAttribute('data-at-terrain'); preloadPack(ui.terrain); preloadTerrain(ui.terrain); renderOptbar(); return; }
      if (t.hasAttribute('data-at-pathkind')) { ui.pathKind = t.getAttribute('data-at-pathkind'); renderOptbar(); return; }
      if (t.hasAttribute('data-at-rangekind')) { ui.rangeKind = t.getAttribute('data-at-rangekind'); renderOptbar(); return; }
      if (t.hasAttribute('data-at-setkind') && selected && selected.type === 'path') { var sk = t.getAttribute('data-at-setkind'), spid = selected.id; mutate(function (m) { var pa = findItem(m, { type: 'path', id: spid }); if (pa) pa.kind = sk; }); refreshPanel(); return; }
      if (t.hasAttribute('data-at-decal')) { ui.decal = t.getAttribute('data-at-decal'); preloadPack(ui.decal); renderOptbar(); return; }
      if (t.hasAttribute('data-at-stamp')) { ui.stamp = t.getAttribute('data-at-stamp'); renderOptbar(); return; }
      if (t.hasAttribute('data-at-open')) { atlas.activeId = t.getAttribute('data-at-open'); selected = null; draft = null; terrainKey = ''; if (onChange) onChange(); renderRail(); renderOptbar(); refreshPanel(); fitView(); return; }
      if (t.hasAttribute('data-at-dup')) {
        var src = atlas.maps.filter(function (m) { return m.id === t.getAttribute('data-at-dup'); })[0]; if (!src) return;
        var copy = GDC.normalizeAtlasMap(Object.assign(JSON.parse(JSON.stringify(src)), { id: mid('atlas'), name: src.name + ' (cópia)' }));
        addMap(copy); return;
      }
      if (t.hasAttribute('data-at-del')) {
        var did = t.getAttribute('data-at-del'), dm = atlas.maps.filter(function (m) { return m.id === did; })[0];
        if (!dm || !global.confirm('Excluir o mapa "' + dm.name + '"? Não dá pra desfazer.')) return;
        atlas.maps = atlas.maps.filter(function (m) { return m.id !== did; });
        if (atlas.activeId === did) atlas.activeId = atlas.maps[0] ? atlas.maps[0].id : null;
        delete history[did]; selected = null; terrainKey = ''; if (onChange) onChange(); renderAll(); fitView(); return;
      }
      if (t.hasAttribute('data-at-layer-vis') && map) { var lv = t.getAttribute('data-at-layer-vis'); mutate(function (m) { m.layers[lv].visible = !m.layers[lv].visible; }); return; }
      if (t.hasAttribute('data-at-layer-lock') && map) { var ll = t.getAttribute('data-at-layer-lock'); mutate(function (m) { m.layers[ll].locked = !m.layers[ll].locked; }); return; }
      var a = t.getAttribute('data-at');
      if (a === 'pick-tex' || a === 'pick-decal' || a === 'pick-stamp') { openPackPicker(t, a); return; }
      if (a === 'pick-lib') { openLibPicker(t); return; }
      if (/^order-(front|up|down|back)$/.test(a) && map) { orderStamps(a.slice(6)); return; }
      if ((a === 'multi-scale-up' || a === 'multi-scale-dn') && map && multi.length) {
        var f = a === 'multi-scale-up' ? 1.1 : 1 / 1.1, ids = {}; multi.forEach(function (m) { if (m.type === 'stamp') ids[m.id] = 1; });
        mutate(function (m) { m.stamps.forEach(function (st) { if (ids[st.id]) st.s = Math.max(0.1, Math.min(50, Math.round(st.s * f * 100) / 100)); }); }); return;
      }
      if (a === 'stamp-fx' || a === 'stamp-fy') { if (a === 'stamp-fx') ui.stampFx = !ui.stampFx; else ui.stampFy = !ui.stampFy; renderOptbar(); return; }
      if ((a === 'flip-x' || a === 'flip-y') && map) { flipSelection(a === 'flip-x' ? 'fx' : 'fy'); return; }
      if (a === 'new-hex') { addMap(newHex()); setTool('tile'); return; }
      if (a === 'example-hex') { addMap(buildHexExample()); setTool('select'); return; }
      if (t.hasAttribute('data-at-tile') && map && map.kind === 'hex') { ui.tileId = t.getAttribute('data-at-tile'); if (ui.tool !== 'tile' && ui.tool !== 'fill') setTool('tile'); else renderOptbar(); refreshPanel(); return; }
      if (t.hasAttribute('data-at-tile-del') && map) {
        var tdel = t.getAttribute('data-at-tile-del'), used = Object.keys(map.hex.tiles).filter(function (k) { return map.hex.tiles[k] === tdel; }).length;
        if (used && !window.confirm('Excluir esta peça? ' + used + ' hexágono(s) ficam vazios.')) return;
        mutate(function (m) { m.tileset = m.tileset.filter(function (x) { return x.id !== tdel; }); Object.keys(m.hex.tiles).forEach(function (k) { if (m.hex.tiles[k] === tdel) delete m.hex.tiles[k]; }); });
        terrainKey = ''; renderOptbar(); return;
      }
      if (a === 'tile-add' && map && map.kind === 'hex') {
        var used2 = {}; map.tileset.forEach(function (x) { if (x.terrain) used2[x.terrain] = true; });
        var tr = TERRAINS.filter(function (x) { return !used2[x.id]; })[0];
        var nt = tr ? { id: mid('tile'), name: tr.label, terrain: tr.id, color: null, imageId: null } : { id: mid('tile'), name: 'Peça', terrain: null, color: '#9ca3af', imageId: null };
        mutate(function (m) { m.tileset.push(nt); }); ui.tileId = nt.id; renderOptbar(); return;
      }
      if (a === 'new-world') { addMap(newWorld()); setTool('brush'); return; }
      if (a === 'new-radial') { addMap(newRadial()); setTool('select'); return; }
      if (a === 'example-radial') { addMap(buildRadialExample()); setTool('select'); return; }
      if (a === 'example-world') { addMap(buildWorldExample()); setTool('brush'); return; }
      if (a === 'undo') { undo(); return; }
      if (a === 'redo') { redo(); return; }
      if (a === 'zoom-in') { zoomAt(canvas.width / dpr / 2, canvas.height / dpr / 2, view.z * 1.25); return; }
      if (a === 'zoom-out') { zoomAt(canvas.width / dpr / 2, canvas.height / dpr / 2, view.z / 1.25); return; }
      if (a === 'fit') { fitView(); return; }
      if (a === 'export') { exportPng(); return; }
      if (a === 'fullscreen') { GDC.fullscreen.toggle(stageEl); return; }
      if (a === 'panel') { ui.panelOpen = !ui.panelOpen; refreshPanel(); setTimeout(resizeCanvas, 0); return; }
      if (a === 'finish') { finishDraft(); renderOptbar(); return; }
      if (a === 'toggle-more') { ui.moreOpts = !ui.moreOpts; try { localStorage.setItem('gdc:atlasMoreOpts', ui.moreOpts ? '1' : '0'); } catch (err) { /* ignore */ } renderOptbar(); return; }
      if (!map) return;
      if (a === 'delete-sel') { deleteSelected(); return; }
      if (a === 'dup-sel' && selected && selected.type === 'stamp') {
        var it = findItem(map, selected); if (!it) return;
        var cp = Object.assign({}, it, { id: mid('sp'), x: it.x + STAMP_UNIT * it.s * 1.5 });
        mutate(function (m) { m.stamps.push(cp); }); selected = { type: 'stamp', id: cp.id }; refreshPanel(); return;
      }
      if (a === 'color-reset' && selected) { var sid = selected.id, st = selected.type; mutate(function (m) { var x = findItem(m, { type: st, id: sid }); if (x) x.c = null; }); return; }
      if (a === 'sector-color-reset' && selected && selected.type === 'sector') { var s1 = selected; mutate(function (m) { m.radial.rings[s1.ring].cells[s1.sector].c = null; }); return; }
      if (a === 'ring-add' && map.kind === 'radial') {
        mutate(function (m) {
          var last = m.radial.rings[m.radial.rings.length - 1];
          var r0 = last ? Math.min(0.95, last.r1) : 0, r1 = Math.min(1.2, r0 + 0.2);
          m.radial.rings.push({ id: mid('ring'), name: 'Anel ' + (m.radial.rings.length + 1), r0: r0, r1: r1, sectors: 4, offset: 0, c: null, cells: [{ name: '', c: null }, { name: '', c: null }, { name: '', c: null }, { name: '', c: null }] });
        });
        return;
      }
      if (a === 'ring-remove' && map.kind === 'radial') {
        var ri = Number(t.closest('[data-ring]').getAttribute('data-ring'));
        mutate(function (m) { m.radial.rings.splice(ri, 1); }); selected = null; refreshPanel(); return;
      }
    });

    root.addEventListener('input', function (e) {
      var t = e.target, map = activeMap();
      if (t.hasAttribute('data-at-opt')) {
        var o = t.getAttribute('data-at-opt');
        if (o === 'brush') ui.brush = Number(t.value);
        else if (o === 'tileRadius') ui.tileRadius = Number(t.value);
        else if (o === 'opacity') ui.opacity = Number(t.value);
        else if (o === 'flow') ui.flow = Number(t.value);
        else if (o === 'texScale') ui.texScale = Number(t.value);
        else if (o === 'stampOpacity') ui.stampOpacity = Number(t.value);
        else if (o === 'stampRot') ui.stampRot = Number(t.value);
        else if (o === 'stampScale') ui.stampScale = Number(t.value);
        else if (o === 'regionColor') ui.regionColor = t.value;
        else if (o === 'rangeDensity') ui.rangeDensity = Number(t.value);
        var lab = root.querySelector('[data-at-optval="' + o + '"]'); if (lab) lab.textContent = o === 'stampScale' ? Number(t.value).toFixed(1) + '×' : o === 'texScale' ? Number(t.value).toFixed(2) + '×' : (o === 'opacity' || o === 'stampOpacity' || o === 'flow' || o === 'rangeDensity') ? Math.round(Number(t.value) * 100) + '%' : o === 'stampRot' ? t.value + '°' : t.value;
        return;
      }
      if (!map) return;
      // Propriedades: aplicadas ao vivo; o desfazer junta a sequência num passo só (snapshot no 1º evento).
      var live = function (fn) {
        if (!t._atBefore) t._atBefore = JSON.stringify(map);
        fn(map); map._sv = (map._sv || 0) + 1; if (onChange) onChange(); requestDraw();
      };
      if (t.hasAttribute('data-asel') && selected && t.type !== 'checkbox' && t.tagName !== 'SELECT') {
        var f = t.getAttribute('data-asel'), sid = selected.id, sty = selected.type;
        live(function (m) { var it = findItem(m, { type: sty, id: sid }); if (!it) return; it[f] = (t.type === 'range') ? Number(t.value) : t.value; });
        return;
      }
      if (t.getAttribute('data-ahex') === 'note' && selected && selected.type === 'hex') { var nk = selected.key; live(function (m) { if (t.value.trim()) m.hex.notes[nk] = t.value; else delete m.hex.notes[nk]; }); terrainKey = ''; return; }
      if (t.getAttribute('data-atile') === 'name') { var tn = t.getAttribute('data-tile-id'); live(function (m) { var x = tileById(m, tn); if (x) x.name = t.value; }); return; }
      if (t.hasAttribute('data-acomp')) { live(function (m) { m.compass.size = Number(t.value); }); return; }
      if (t.hasAttribute('data-asec') && selected && selected.type === 'sector' && t.type === 'text') {
        var s2 = selected; live(function (m) { m.radial.rings[s2.ring].cells[s2.sector].name = t.value; }); return;
      }
      if (t.hasAttribute('data-aring') && t.type === 'text') { var ri = Number(t.closest('[data-ring]').getAttribute('data-ring')); live(function (m) { m.radial.rings[ri].name = t.value; }); return; }
      if (t.hasAttribute('data-aspoke') && t.type === 'text') { live(function (m) { m.radial.spokes.name = t.value; }); return; }
      if (t.getAttribute('data-amap') === 'name') { live(function (m) { m.name = t.value; }); var tt = root.querySelector('.at-title'); if (tt) tt.lastChild.textContent = t.value; return; }
    });

    root.addEventListener('change', function (e) {
      var t = e.target, map = activeMap();
      if (t.hasAttribute('data-at-exportw')) { ui.exportW = Number(t.value); return; }
      if (t.hasAttribute('data-at-opt')) {
        var o = t.getAttribute('data-at-opt');
        if (o === 'scatter') ui.scatter = t.checked; else if (o === 'stampRandRot') ui.stampRandRot = t.checked; else if (o === 'stampRandFlip') ui.stampRandFlip = t.checked; else if (o === 'labelStyle') ui.labelStyle = t.value; else if (o === 'pathKind') ui.pathKind = t.value;
        return;
      }
      if (t.hasAttribute('data-at-stamp-upload')) {
        var file = t.files && t.files[0]; t.value = '';
        if (!file || !GDC.imageStore) return;
        GDC.imageStore.put(file).then(function (meta) { ui.stamp = 'image'; ui.stampImage = meta.id; renderOptbar(); flash('Imagem pronta — clique no mapa pra carimbar.'); });
        return;
      }
      if (t.hasAttribute('data-at-tile-upload')) {
        var tf = t.files && t.files[0]; t.value = '';
        if (!tf || !GDC.imageStore || !map || map.kind !== 'hex') return;
        GDC.imageStore.put(tf).then(function (meta) {
          var it = { id: mid('tile'), name: (tf.name || 'Imagem').replace(/\.[a-z0-9]+$/i, '').slice(0, 60) || 'Imagem', terrain: null, color: null, imageId: meta.id };
          mutate(function (m) { m.tileset.push(it); }); ui.tileId = it.id; renderOptbar();
        });
        return;
      }
      if (!map) return;
      if (t.getAttribute('data-ahex') === 'tile' && selected && selected.type === 'hex') { var tk = selected.key; mutate(function (m) { if (t.value) m.hex.tiles[tk] = t.value; else delete m.hex.tiles[tk]; }); terrainKey = ''; return; }
      if (t.getAttribute('data-atile') === 'terrain' || t.getAttribute('data-atile') === 'color') {
        var tid2 = t.getAttribute('data-tile-id'), fld = t.getAttribute('data-atile');
        mutate(function (m) {
          var x = tileById(m, tid2); if (!x) return;
          if (fld === 'terrain') {
            // nome ainda era o da textura anterior? acompanha a nova (nome personalizado fica)
            var oldLabel = x.terrain ? terrainInfo(x.terrain).label : 'Peça';
            x.terrain = t.value || null; if (!x.terrain && !x.color) x.color = '#9ca3af';
            if (!x.name || x.name === oldLabel) x.name = x.terrain ? terrainInfo(x.terrain).label : 'Peça';
          } else x.color = t.value;
        });
        terrainKey = ''; renderOptbar(); return;
      }
      if (t.hasAttribute('data-ahexmap')) {
        var hf = t.getAttribute('data-ahexmap');
        mutate(function (m) {
          var hx = m.hex;
          if (hf === 'cols' || hf === 'rows') {
            hx[hf] = clamp(Math.round(Number(t.value)) || 1, 1, 200);
            [hx.tiles, hx.notes].forEach(function (o) { Object.keys(o).forEach(function (k) { var q = k.split(','); if (Number(q[0]) >= hx.cols || Number(q[1]) >= hx.rows) delete o[k]; }); });
          } else if (hf === 'size') hx.size = clamp(Number(t.value) || 120, 10, 2000);
          else if (hf === 'orient') hx.orient = t.value === 'flat' ? 'flat' : 'pointy';
          else hx[hf] = t.checked;
        });
        if (selected && selected.type === 'hex') { var sq = selected.key.split(','); if (Number(sq[0]) >= map.hex.cols || Number(sq[1]) >= map.hex.rows) { selected = null; refreshPanel(); } }
        terrainKey = ''; if (hf !== 'lines' && hf !== 'coordsIn') fitView(); return;
      }
      if (t.hasAttribute('data-at-style')) { mutate(function (m) { m.style = t.value; }); terrainKey = ''; return; }
      // Fecha o passo de desfazer de uma sequência de "input" ao vivo.
      if (t._atBefore) { var h = hist(map); h.u.push(t._atBefore); if (h.u.length > 60) h.u.shift(); h.r = []; t._atBefore = null; refreshPanelSoon(); return; }
      if (t.hasAttribute('data-asel') && selected) {
        var f = t.getAttribute('data-asel'), sid = selected.id, sty = selected.type;
        mutate(function (m) { var it = findItem(m, { type: sty, id: sid }); if (!it) return; it[f] = t.type === 'checkbox' ? t.checked : t.value; });
        return;
      }
      if (t.hasAttribute('data-asec') && selected && selected.type === 'sector') { var s3 = selected; mutate(function (m) { m.radial.rings[s3.ring].cells[s3.sector].c = t.value; }); return; }
      if (t.hasAttribute('data-aring')) {
        var ri = Number(t.closest('[data-ring]').getAttribute('data-ring')), f2 = t.getAttribute('data-aring');
        mutate(function (m) {
          var ring = m.radial.rings[ri]; if (!ring) return;
          if (f2 === 'c') ring.c = t.value;
          else if (f2 === 'r0' || f2 === 'r1') { ring[f2] = clamp(Number(t.value) / 100, 0, 1.2); if (ring.r1 < ring.r0) { var x = ring.r0; ring.r0 = ring.r1; ring.r1 = x; } }
          else if (f2 === 'sectors') { ring.sectors = clamp(Math.round(Number(t.value)) || 1, 1, 48); while (ring.cells.length < ring.sectors) ring.cells.push({ name: '', c: null }); ring.cells = ring.cells.slice(0, ring.sectors); }
          else if (f2 === 'offset') ring.offset = clamp(Number(t.value) || 0, -360, 360);
        });
        selected = selected && selected.type === 'sector' && (!map.radial.rings[selected.ring] || selected.sector >= map.radial.rings[selected.ring].sectors) ? null : selected;
        return;
      }
      if (t.hasAttribute('data-aspoke')) {
        var f3 = t.getAttribute('data-aspoke');
        mutate(function (m) { var sp = m.radial.spokes; var n = Number(t.value); if (f3 === 'r0' || f3 === 'r1') sp[f3] = clamp(n / 100, 0, 1.2); else if (f3 === 'count') sp.count = clamp(Math.round(n) || 0, 0, 48); else if (f3 === 'offset') sp.offset = clamp(n || 0, -360, 360); else if (f3 === 'width') sp.width = clamp(n || 1, 1, 2000); });
        return;
      }
      if (t.hasAttribute('data-amap')) {
        var f4 = t.getAttribute('data-amap');
        mutate(function (m) {
          if (f4 === 'width' || f4 === 'height') m[f4] = clamp(Number(t.value) || 200, 200, 40000);
          else if (f4 === 'cell') m.grid.cell = clamp(Number(t.value) || 10, 10, 5000);
          else if (f4 === 'gridShape') m.grid.shape = t.value === 'hex' ? 'hex' : 'square';
          else if (f4 === 'gridOn') m.grid.on = t.checked; else if (f4 === 'gridLabels') m.grid.labels = t.checked; else if (f4 === 'compassOn') m.compass.on = t.checked;
          else if (f4 === 'dome') m.radial.dome = t.checked; else if (f4 === 'R') m.radial.R = clamp(Number(t.value) || 1000, 50, 20000);
        });
        if (f4 === 'width' || f4 === 'height' || f4 === 'R') fitView();
      }
    });
  }
  var panelSoon = null;
  function refreshPanelSoon() { clearTimeout(panelSoon); panelSoon = setTimeout(refreshPanel, 0); }

  function renderAll() { renderTopbar(); renderRail(); renderOptbar(); refreshPanel(); setCursor(); }

  function mount(container, opts) {
    root = container;
    atlas = opts.atlas;
    onChange = opts.onChange;
    projectType = opts.projectType;
    root.innerHTML = shellMarkup();
    stageEl = root.querySelector('#at-stage');
    canvas = root.querySelector('#at-canvas');
    ctx = canvas.getContext('2d');
    wrapEl = root.querySelector('#at-canvas-wrap');
    textInput = root.querySelector('#at-text-input');
    statusEl = root.querySelector('#at-status');
    optbarEl = root.querySelector('#at-optbar');
    bind();
    renderAll();
    needsFit = true;
    resizeCanvas();
  }
  function reset(newAtlas) {
    atlas = newAtlas; history = {}; selected = null; draft = null; drag = null; terrainKey = '';
    renderAll(); needsFit = true; resizeCanvas(); fitView();
  }
  /** Chamado quando a sub-visão fica visível (o canvas tinha tamanho zero enquanto oculto). */
  function shown() { needsFit = needsFit || !terrainKey; resizeCanvas(); }

  /** Troca a visão ('free' = mundo e radial, 'hex' = tilesets hexagonais); lembra o último mapa de cada uma. */
  var lastByMode = {};
  function setMode(m) {
    m = m === 'hex' ? 'hex' : 'free';
    if (m === mode) return;
    var cur = activeMap(); if (cur) lastByMode[mode] = cur.id;
    mode = m;
    if (atlas) { var back = atlas.maps.filter(function (x) { return x.id === lastByMode[m] && inMode(x); })[0] || modeMaps()[0]; if (back) atlas.activeId = back.id; }
    selected = null; draft = null; drag = null; terrainKey = ''; needsFit = true;
    if (root) { renderAll(); requestDraw(); }
  }

  // Aba em segundo plano: o Chrome comprime (hiberna) os canvas de abas ocultas e descomprime todos ao
  // voltar — com centenas de MB de cache isso travava a volta pra aba. Ao ocultar, solta o que é barato
  // refazer (camadas de tela da decoração/carimbos/ao vivo, blocos da decoração, máscaras de apagar,
  // rótulos prontos, miniaturas reduzidas, rascunhos); ao voltar, redesenha aos poucos.
  function releaseCaches() {
    var zap = function (cv) { if (cv && cv.width) { cv.width = 0; cv.height = 0; } };
    zap(decoLayer); decoLayerKey = ''; decoHas = false; zap(stampLayer); stampLayerKey = ''; stampView = null;
    if (!draft) releaseLiveBufs();
    decoCells.forEach(function (e) { zap(e.cv); }); decoCells.clear(); decoBytes = 0; decoLast = {};
    eraseMasks.forEach(function (e) { zap(e.cv); }); eraseMasks.clear(); eraseBytes = 0;
    labelBmp.forEach(function (e) { zap(e.cv); }); labelBmp.clear();
    Object.keys(libImgs).forEach(function (k) { (libImgs[k].mips || []).forEach(zap); libImgs[k].mips = []; });
    Object.keys(imgCache).forEach(function (k) { var e = imgCache[k]; if (e && e.mips) { e.mips.forEach(zap); e.mips = []; } });
    if (tintScr) { zap(tintScr); tintScr = null; }
  }
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'hidden') releaseCaches(); else if (root) requestDraw();
  });

  GDC.ui.atlas = { mount: mount, reset: reset, shown: shown, setMode: setMode, mode: function () { return mode; } };
  GDC.atlas = { sectorAt: sectorAt, cellName: cellName, hexAt: hexAt, hexCenter: hexCenter, colName: colName, buildRadialExample: buildRadialExample, buildWorldExample: buildWorldExample, TERRAINS: TERRAINS, STAMPS: STAMP_ORDER, buildHexExample: buildHexExample, hexGrid: { center: hc, at: hAt, bounds: hBounds, dist: hDist, area: hArea, flood: hFlood } };
}(window));
