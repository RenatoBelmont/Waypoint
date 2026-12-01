/* global GDC */
(function (global) {
  'use strict';

  var GDC = global.GDC = global.GDC || {};
  GDC.ui = GDC.ui || {};

  var root, gridEl, onSelect, activeTemplate, projectType;

  function escapeHtml(str) {
    return String(str).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function cardMarkup(t) {
    var isActive = activeTemplate === t.name;
    return (
      '<button type="button" class="template-card' + (isActive ? ' template-card-active' : '') + '" data-template="' + escapeHtml(t.name) + '">' +
      '  <span class="template-cat"><span class="cat-swatch" style="background-color:' + t.color + '"></span>' + escapeHtml(t.category) + '</span>' +
      '  <h3 class="template-name">' + escapeHtml(t.name) + '</h3>' +
      (isActive ? '  <span class="template-active"><span class="status-dot"></span>Em uso</span>' : '') +
      '</button>'
    );
  }

  function renderGrid() {
    gridEl.innerHTML = GDC.templatesFor(projectType).map(cardMarkup).join('');
    gridEl.querySelectorAll('[data-template]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var name = btn.getAttribute('data-template');
        var template = GDC.templatesFor(projectType).filter(function (t) { return t.name === name; })[0];
        if (template && onSelect) onSelect(template);
      });
    });
  }

  function mount(container, opts) {
    root = container;
    onSelect = opts.onSelect;
    projectType = opts.projectType;
    activeTemplate = opts.activeTemplate || null;

    root.innerHTML =
      '<section id="templates" class="templates-embedded">' +
      '  <div class="mb-4">' +
      '    <h2 class="font-display text-lg font-bold text-primary">Escolha um ponto de partida</h2>' +
      '    <p class="mt-1 text-sm text-secondary">Selecione um modelo para começar. O GDC será preenchido e você pode adaptar depois.</p>' +
      '  </div>' +
      '  <div class="template-grid" id="gdc-template-grid"></div>' +
      '</section>';

    gridEl = root.querySelector('#gdc-template-grid');
    renderGrid();
  }

  function setActive(name) {
    activeTemplate = name;
    renderGrid();
  }

  GDC.ui.templates = { mount: mount, setActive: setActive };
}(window));
