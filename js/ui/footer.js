/* global GDC */
(function (global) {
  'use strict';

  var GDC = global.GDC = global.GDC || {};
  GDC.ui = GDC.ui || {};

  function mount(container) {
    // Rodapé discreto do Bancada: sem logo (a marca já está no trilho), só a identificação do app.
    container.innerHTML =
      '<footer class="app-footer">' +
      '  <div class="row">' +
      '    <span><strong class="text-secondary">Waypoint</strong> — ferramentas de game design, organização e produção para desenvolvedores indie. Seus projetos ficam salvos localmente no navegador.</span>' +
      '    <span class="app-footer-end">' +
      '      <span class="app-version font-mono" title="Versão do app">v' + (GDC.APP_VERSION || '') + '</span></span>' +
      '  </div>' +
      '</footer>';
  }

  GDC.ui.footer = { mount: mount };
}(window));
