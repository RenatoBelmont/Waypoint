/* global GDC */
(function (global) {
  'use strict';
  var GDC = global.GDC = global.GDC || {};

  // ---------------------------------------------------------------------------------------------
  // Textura de papel do fundo dos mapas (Mundo e radial, tileset hexagonal, Plantas de fase).
  // A imagem guardada é o pergaminho em aquarela escolhido pelo Renato (768×512, emendado pra
  // repetir, média #fde4b0). Cada estilo pinta a VARIAÇÃO da imagem (cada canal menos a média) por
  // cima da própria cor: no estilo de cor igual à média (Pergaminho, Rascunho) sai a imagem exata; nos
  // escuros (Blueprint, Escuro) sai o mesmo padrão de manchas na cor deles.
  // O ladrilho colorido é calculado uma vez por cor e reaproveitado (preencher com padrão comum é
  // barato; uma mistura 'soft-light' a cada quadro pesaria em máquina modesta).
  // ---------------------------------------------------------------------------------------------

  var SRC = 'data:image/webp;base64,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';
  var grain = null, grainData = null, grainMean = [128, 128, 128], waiting = [];
  function loadGrain() {
    if (grain) return;
    grain = new Image();
    grain.onload = function () {
      var c = document.createElement('canvas'); c.width = grain.width; c.height = grain.height;
      var x = c.getContext('2d'); x.drawImage(grain, 0, 0);
      grainData = x.getImageData(0, 0, c.width, c.height);
      var sum = [0, 0, 0], px = grainData.data, n = px.length / 4;
      for (var i = 0; i < px.length; i += 4) { sum[0] += px[i]; sum[1] += px[i + 1]; sum[2] += px[i + 2]; }
      grainMean = [sum[0] / n, sum[1] / n, sum[2] / n];
      var w = waiting; waiting = []; w.forEach(function (fn) { try { fn(); } catch (e) { /* ok */ } });
    };
    grain.src = SRC;
  }
  function hexRgb(hex) { var n = parseInt(String(hex).replace('#', ''), 16) || 0; return [n >> 16 & 255, n >> 8 & 255, n & 255]; }

  var tileCache = {};
  /** Ladrilho (canvas) com o grão aplicado sobre `color`. amount ≈ força do relevo (1 = padrão).
   *  null enquanto a imagem carrega; `onReady` é chamado quando ficar pronta (pra redesenhar). */
  function tile(color, amount, onReady) {
    var key = color + '|' + amount;
    if (tileCache[key]) return tileCache[key];
    if (!grainData) { loadGrain(); if (onReady) waiting.push(onReady); return null; }
    var rgb = hexRgb(color), lum = (0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]) / 255;
    // em papel escuro o mesmo relevo "grita" mais — reduz um pouco (papel claro: k = amount)
    var k = (amount == null ? 1 : amount) * (0.55 + 0.45 * lum) / 0.955;
    var c = document.createElement('canvas'); c.width = grainData.width; c.height = grainData.height;
    var x = c.getContext('2d'), out = x.createImageData(c.width, c.height), s = grainData.data, d = out.data;
    for (var i = 0; i < s.length; i += 4) {
      d[i] = rgb[0] + (s[i] - grainMean[0]) * k;
      d[i + 1] = rgb[1] + (s[i + 1] - grainMean[1]) * k;
      d[i + 2] = rgb[2] + (s[i + 2] - grainMean[2]) * k;
      d[i + 3] = 255;
    }
    x.putImageData(out, 0, 0);
    return (tileCache[key] = c);
  }
  /** Padrão pronto pra `ctx`, com escala `scale` (px de tela por px do ladrilho) e origem (ox, oy) —
   *  quem chama prende o padrão às coordenadas do mapa, pro grão andar junto ao arrastar. */
  function pattern(ctx, color, amount, scale, ox, oy, onReady) {
    var t = tile(color, amount, onReady);
    if (!t) return null;
    var p = ctx.createPattern(t, 'repeat');
    if (p && p.setTransform && typeof DOMMatrix !== 'undefined') p.setTransform(new DOMMatrix([scale, 0, 0, scale, ox || 0, oy || 0]));
    return p;
  }
  loadGrain();

  /**
   * Grade cartesiana sobre a superfície do mapa: linhas finas a cada unidade e fortes a cada 5,
   * presas ao mundo (a origem 0,0 cai num cruzamento forte). Adapta ao zoom: afastando, quando as
   * finas ficariam a menos de 10 px, a unidade passa a 5× (depois 25×...); aproximando, subdivide.
   * Cobre só o retângulo do mapa que está na tela (cresce junto com o mapa).
   * o = { z, ox, oy (px de tela da origem do mundo), x0, y0, x1, y1 (retângulo do mapa em unidades),
   *       W, H (tela), unit, color (cor da linha forte; a fina usa a mesma com menos opacidade),
   *       minUnit (opcional: não subdivide abaixo disso) }
   */
  function drawGrid(c, o) {
    var u = o.unit;
    if (!(u > 0) || !(o.z > 0)) return;
    while (u * o.z < 10) u *= 5;
    while (u * o.z >= 250 && u / 5 >= (o.minUnit || 0)) u /= 5;
    var x0 = Math.max(o.x0, -o.ox / o.z), x1 = Math.min(o.x1, (o.W - o.ox) / o.z);
    var y0 = Math.max(o.y0, -o.oy / o.z), y1 = Math.min(o.y1, (o.H - o.oy) / o.z);
    if (!(x1 > x0 && y1 > y0)) return;
    var sx0 = o.ox + x0 * o.z, sx1 = o.ox + x1 * o.z, sy0 = o.oy + y0 * o.z, sy1 = o.oy + y1 * o.z;
    var minor = new Path2D(), major = new Path2D();
    var i, a = Math.ceil(x0 / u), b = Math.floor(x1 / u);
    for (i = a; i <= b; i++) { var px = Math.round(o.ox + i * u * o.z) + 0.5, px5 = ((i % 5) + 5) % 5 === 0 ? major : minor; px5.moveTo(px, sy0); px5.lineTo(px, sy1); }
    a = Math.ceil(y0 / u); b = Math.floor(y1 / u);
    for (i = a; i <= b; i++) { var py = Math.round(o.oy + i * u * o.z) + 0.5, py5 = ((i % 5) + 5) % 5 === 0 ? major : minor; py5.moveTo(sx0, py); py5.lineTo(sx1, py); }
    c.save();
    c.strokeStyle = o.color; c.lineWidth = 1;
    c.globalAlpha = 0.45; c.stroke(minor);
    c.globalAlpha = 1; c.lineWidth = 1.25; c.stroke(major);
    c.restore();
  }

  GDC.paperTexture = { tile: tile, pattern: pattern, drawGrid: drawGrid };
}(window));
