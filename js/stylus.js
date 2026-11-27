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
   * adapter: { panBy(dx, dy) — deslocamento em px de tela; zoomBy(mx, my, fator) — mx/my relativos ao canvas }
   */
  function attachCanvas(canvas, adapter) {
    var host = canvas.parentElement || canvas;
    var fingers = {};        // pointerId -> { x, y } dos dedos em navegação
    var toolFinger = null;   // dedo que foi entregue à ferramenta (ainda sem Pencil vista)
    var penDown = null;      // pointerId da Pencil enquanto encosta na tela
    var last = null;         // { cx, cy, dist } do quadro anterior do gesto

    function ids() { return Object.keys(fingers); }
    function snapshot() {
      var k = ids();
      if (!k.length) return null;
      var a = fingers[k[0]], b = fingers[k[1]] || a;
      return { cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2, dist: Math.hypot(a.x - b.x, a.y - b.y), n: k.length };
    }
    function swallow(e) { e.stopPropagation(); if (e.cancelable) e.preventDefault(); }

    host.addEventListener('pointerdown', function (e) {
      if (e.target !== canvas) return;
      if (e.pointerType === 'pen') { markSeen(); penDown = e.pointerId; fingers = {}; last = null; return; }
      if (e.pointerType !== 'touch') return;
      if (penDown !== null) { swallow(e); return; } // palma encostando enquanto a Pencil desenha
      var navigate = seen() || toolFinger !== null || ids().length > 0;
      if (!navigate) { toolFinger = e.pointerId; return; } // sem Pencil: um dedo usa a ferramenta
      if (toolFinger !== null) {
        // segundo dedo chegou: encerra o que o primeiro fazia na ferramenta e passa os dois a navegar
        var first = toolFinger; toolFinger = null;
        canvas.dispatchEvent(new PointerEvent('pointercancel', { pointerId: first, pointerType: 'touch', bubbles: true }));
      }
      swallow(e);
      fingers[e.pointerId] = { x: e.clientX, y: e.clientY };
      try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      last = snapshot();
    }, true);

    host.addEventListener('pointermove', function (e) {
      if (e.pointerType === 'touch' && penDown !== null) { swallow(e); return; }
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
      if (e.pointerId === toolFinger) { toolFinger = null; return; }
      if (fingers[e.pointerId]) { swallow(e); delete fingers[e.pointerId]; last = snapshot(); return; }
      if (penDown !== null) swallow(e);
    }
    host.addEventListener('pointerup', end, true);
    host.addEventListener('pointercancel', end, true);
  }

  GDC.stylus = { seen: seen, markSeen: markSeen, pressureOf: pressureOf, attachCanvas: attachCanvas };
}(window));
