/* global GDC */
(function (global) {
  'use strict';

  var GDC = global.GDC = global.GDC || {};

  // ---------------------------------------------------------------------------------------------
  // Apple Pencil / toque (GDC.stylus). O Renato desenha no iPad 9 com a Pencil, então as ferramentas de
  // desenho seguem a convenção dos apps de arte do iPad:
  // - Pencil desenha (com pressão onde a ferramenta usa: traço da caneta do Mural);
  // - dedos navegam: um dedo arrasta o quadro, dois dedos dão zoom (pinça) e arrastam;
  // - rejeição de palma: depois que o app vê a Pencil uma vez (lembrado no localStorage), dedo/palma
  //   não desenha mais, e qualquer toque que chegue enquanto a Pencil está na tela é ignorado.
  // Antes de ver uma Pencil (iPad sem caneta, tela touch de notebook), um dedo continua desenhando.
  // ---------------------------------------------------------------------------------------------

  var SEEN_KEY = 'gdc:stylusSeen';
  var seenCache = null;

  function seen() {
    if (seenCache === null) { try { seenCache = localStorage.getItem(SEEN_KEY) === '1'; } catch (e) { seenCache = false; } }
    return seenCache;
  }
  function markSeen() {
    if (seen()) return;
    seenCache = true;
    try { localStorage.setItem(SEEN_KEY, '1'); } catch (e) { /* ignore */ }
  }

  /** Pressão normalizada 0–1 (Touch.force da Pencil, PointerEvent.pressure). */
  function pressureOf(v) {
    var n = Number(v);
    if (!isFinite(n) || n <= 0) return 0;
    return n > 1 ? 1 : n;
  }

  /**
   * Gestos de toque num canvas que já trata pointer events para as ferramentas (Mapas: plantas e atlas).
   * Escuta na fase de captura do PAI do canvas, então decide antes dos handlers da ferramenta e
   * interrompe o evento quando o toque é de navegação.
   * adapter: {
   *   panBy(dx, dy) — deslocamento em px de tela; zoomBy(mx, my, fator) — mx/my relativos ao canvas;
   *   fingerTool() — opcional: true quando a ferramenta atual aceita o dedo como clique (seleção);
   *   undo(), redo() — opcional: toque rápido com 2 dedos desfaz, com 3 refaz (como nos apps de arte);
   *   tool(), setTool(nome) — opcional: com Pencil em uso, o dedo troca sozinho para a seta e a Pencil
   *     volta para a ferramenta anterior.
   * }
   */
  function attachCanvas(canvas, adapter) {
    var host = canvas.parentElement || canvas;
    var fingers = {};        // pointerId -> { x, y } dos dedos em navegação
    var toolFinger = null;   // dedo que foi entregue à ferramenta
    var penDown = null;      // pointerId da Pencil enquanto encosta na tela
    var last = null;         // { cx, cy, dist } do quadro anterior do gesto
    var tap = null;          // toque com vários dedos em andamento: { t0, max, moved, start: {id: {x, y}}, live }
    var TAP_MS = 350, TAP_MOVE = 14;
    var autoPrev = null;     // ferramenta que estava ativa antes do dedo trocar para a seta
    var autoFinger = null;   // dedo que fez essa troca (se virar gesto de 2+ dedos, a troca é desfeita)
    var canSwap = !!(adapter.tool && adapter.setTool);

    function ids() { return Object.keys(fingers); }
    function snapshot() {
      var k = ids();
      if (!k.length) return null;
      var a = fingers[k[0]], b = fingers[k[1]] || a;
      return { cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2, dist: Math.hypot(a.x - b.x, a.y - b.y), n: k.length };
    }
    function swallow(e) { e.stopPropagation(); if (e.cancelable) e.preventDefault(); }
    function tapDown(e) {
      if (!tap) tap = { t0: e.timeStamp || Date.now(), max: 0, moved: false, start: {}, live: 0 };
      tap.start[e.pointerId] = { x: e.clientX, y: e.clientY }; tap.live++;
      if (tap.live > tap.max) tap.max = tap.live;
    }
    function tapMove(e) {
      var s0 = tap && tap.start[e.pointerId];
      if (s0 && Math.hypot(e.clientX - s0.x, e.clientY - s0.y) > TAP_MOVE) tap.moved = true;
    }
    function tapUp(e) {
      if (!tap || !tap.start[e.pointerId]) return;
      tap.live--;
      if (tap.live > 0) return;
      var t = tap; tap = null;
      if (t.moved || (e.timeStamp || Date.now()) - t.t0 > TAP_MS) return;
      if (t.max === 2 && adapter.undo) adapter.undo();
      else if (t.max === 3 && adapter.redo) adapter.redo();
    }

    host.addEventListener('pointerdown', function (e) {
      if (e.target !== canvas) return;
      if (e.pointerType === 'pen') {
        markSeen(); penDown = e.pointerId; fingers = {}; last = null; tap = null;
        // Pencil de volta: retoma a ferramenta de antes do dedo (se ninguém trocou de ferramenta no meio)
        if (autoPrev !== null && canSwap && adapter.tool() === 'select') adapter.setTool(autoPrev);
        autoPrev = null; autoFinger = null;
        return;
      }
      if (e.pointerType !== 'touch') return;
      if (penDown !== null) { swallow(e); return; } // palma encostando enquanto a Pencil desenha
      tapDown(e);
      if (canSwap && seen() && toolFinger === null && !ids().length && !(adapter.fingerTool && adapter.fingerTool())) {
        // dedo sozinho com a Pencil em uso: vira seta (seleciona/move) até a Pencil voltar
        autoPrev = adapter.tool(); autoFinger = e.pointerId; adapter.setTool('select');
      }
      var fingerTool = !!(adapter.fingerTool && adapter.fingerTool());
      var navigate = (seen() && !fingerTool) || toolFinger !== null || ids().length > 0;
      if (!navigate) { toolFinger = e.pointerId; return; } // sem Pencil, ou ferramenta de seleção: o dedo usa a ferramenta
      if (toolFinger !== null) {
        // segundo dedo chegou: encerra o que o primeiro fazia na ferramenta e passa os dois a navegar
        var first = toolFinger; toolFinger = null;
        canvas.dispatchEvent(new PointerEvent('pointercancel', { pointerId: first, pointerType: 'touch', bubbles: true }));
        var fs = tap && tap.start[first];
        if (fs) fingers[first] = { x: fs.x, y: fs.y };
        // era o começo de um gesto (pinça, desfazer…), não um toque de seleção: volta a ferramenta
        if (first === autoFinger && autoPrev !== null) { adapter.setTool(autoPrev); autoPrev = null; }
        autoFinger = null;
      }
      swallow(e);
      fingers[e.pointerId] = { x: e.clientX, y: e.clientY };
      try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      last = snapshot();
    }, true);

    host.addEventListener('pointermove', function (e) {
      if (e.pointerType === 'touch' && penDown !== null) { swallow(e); return; }
      if (e.pointerType === 'touch') tapMove(e);
      if (e.pointerType !== 'touch' || !fingers[e.pointerId]) return;
      swallow(e);
      fingers[e.pointerId] = { x: e.clientX, y: e.clientY };
      var now = snapshot();
      if (!now || !last || now.n !== last.n) { last = now; return; }
      adapter.panBy(now.cx - last.cx, now.cy - last.cy);
      if (now.n >= 2 && last.dist > 0 && now.dist > 0) {
        var r = canvas.getBoundingClientRect();
        adapter.zoomBy(now.cx - r.left, now.cy - r.top, now.dist / last.dist);
      }
      last = now;
    }, true);

    function end(e) {
      if (e.pointerType === 'pen' && e.pointerId === penDown) { penDown = null; return; }
      if (e.pointerType !== 'touch') return;
      // (o pointercancel que nós mesmos disparamos pro dedo que passa da ferramenta à navegação não conta)
      if (e.isTrusted) { if (e.type === 'pointerup') tapUp(e); else if (tap && tap.start[e.pointerId]) { tap.moved = true; tapUp(e); } }
      if (e.pointerId === toolFinger) { toolFinger = null; return; }
      if (fingers[e.pointerId]) { swallow(e); delete fingers[e.pointerId]; last = snapshot(); return; }
      if (penDown !== null) swallow(e);
    }
    host.addEventListener('pointerup', end, true);
    host.addEventListener('pointercancel', end, true);
  }

  // Sem zoom da página no iPad: o Safari dispara gesturestart/gesturechange na pinça (mesmo com
  // user-scalable=no); cancelar barra o zoom. Os quadros de desenho continuam com a pinça deles
  // (pointer events). Duplo toque fica barrado pelo touch-action do CSS.
  ['gesturestart', 'gesturechange', 'gestureend'].forEach(function (t) {
    document.addEventListener(t, function (e) { e.preventDefault(); }, { passive: false });
  });

  GDC.stylus = { seen: seen, markSeen: markSeen, pressureOf: pressureOf, attachCanvas: attachCanvas };
}(window));
