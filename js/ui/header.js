/* global GDC */
(function (global) {
  'use strict';

  var GDC = global.GDC = global.GDC || {};
  GDC.ui = GDC.ui || {};

  var statusEl, themeBtn, titleEl, railEl, moreBtn, sheetEl, currentTheme;
  var onToggleTheme, onGotoProjects, onOpenCloud;
  var lastSavedAt = 0, lastSyncedAt = 0;

  function escapeHtml(str) {
    return String(str).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function hhmm(ts) {
    var d = new Date(ts), p = function (n) { return (n < 10 ? '0' : '') + n; };
    return p(d.getHours()) + ':' + p(d.getMinutes());
  }

  // Status de salvamento do Bancada: pílula com ponto + texto curto, sempre visível. Também é o botão
  // que abre o painel do Google Drive (js/ui/cloudPanel.js).
  function localText(status) {
    if (status === 'saving') return { key: 'saving', text: 'Salvando…' };
    if (status === 'error') return { key: 'error', text: 'Não salvou neste navegador' };
    if (status === 'saved' && lastSavedAt) return { key: 'saved', text: 'Salvo às ' + hhmm(lastSavedAt) };
    return { key: 'saved', text: 'Salvo neste navegador' };
  }
  // Com o Google Drive conectado (js/cloudDrive.js), o mesmo selo conta também a situação da nuvem.
  // 'warn' e 'error' pedem uma ação: o Drive parou de receber as alterações.
  function cloudText(status) {
    switch (status) {
      case 'pending': case 'syncing': return { key: 'saving', text: 'Enviando ao Drive…' };
      case 'synced': return { key: 'saved', text: lastSyncedAt ? 'No Drive às ' + hhmm(lastSyncedAt) : 'Salvo no Drive' };
      case 'needs-auth': return { key: 'warn', text: 'Reconecte o Drive' };
      case 'remote-newer': return { key: 'warn', text: 'Versão nova no Drive' };
      case 'conflict': return { key: 'error', text: 'Conflito com o Drive' };
      case 'error': return { key: 'warn', text: 'Drive não recebeu' };
      default: return null;
    }
  }
  var localStatus = 'idle', cloudStatus = 'off';

  function statusMarkup() {
    var st = localText(localStatus);
    // Falha local e "salvando" têm prioridade; com o local em dia, quem fala é o Drive.
    if (localStatus !== 'error' && localStatus !== 'saving') st = cloudText(cloudStatus) || st;
    var title = st.text + (onOpenCloud ? ' — abrir o painel do Google Drive' : '');
    return '<button type="button" class="status-badge ' + st.key + '" role="status" title="' + title + '" aria-label="' + title + '">' +
      '<span class="status-dot" aria-hidden="true"></span><span class="status-badge-text">' + st.text + '</span></button>';
  }

  // Marca do Waypoint no espaço de 44px do Bancada: o 2×2 do logo.
  // Contornos nas cores do logo original (âmbar, esmeralda, rosa, azul) sobre o quadrado grafite.
  var MARK_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="8" height="8" rx="2" stroke="#fbbf24"/><rect x="13" y="3" width="8" height="8" rx="2" stroke="#34d399"/>' +
    '<rect x="3" y="13" width="8" height="8" rx="2" stroke="#f472b6"/><rect x="13" y="13" width="8" height="8" rx="2" stroke="#60a5fa"/></svg>';

  /** Rótulo das abas vira <span> (some no trilho só de ícones) e ganha title/aria-label. */
  function decorateTabs(nav) {
    nav.querySelectorAll('.main-tab-btn').forEach(function (btn) {
      var label = '';
      Array.prototype.slice.call(btn.childNodes).forEach(function (n) {
        if (n.nodeType === 3 && n.textContent.trim()) {
          label = n.textContent.trim();
          var span = document.createElement('span');
          span.className = 'nav-label';
          span.textContent = label;
          btn.replaceChild(span, n);
        }
      });
      btn.classList.add('nav-item');
      if (label) { btn.title = label; btn.setAttribute('data-label', label); }
    });
  }

  function mount(container, opts) {
    currentTheme = opts.theme;
    onToggleTheme = opts.onToggleTheme;
    onGotoProjects = opts.onGotoProjects;
    onOpenCloud = opts.onOpenCloud;
    var projectName = opts.projectName ? escapeHtml(opts.projectName) : 'Projeto sem título';

    // Layout do Bancada: trilho lateral (marca + abas + Projetos/tema no rodapé) e cabeçalho fixo com a
    // trilha "Projetos / nome", o título da aba aberta e o status de salvamento à direita.
    container.innerHTML =
      '<aside class="rail" aria-label="Navegação do projeto">' +
      '  <div class="brand"><span class="mark">' + MARK_SVG + '</span>' +
      '    <span class="brand-text"><b>Waypoint</b><small title="' + projectName + '">' + projectName + '</small></span></div>' +
      '  <div class="rail-group"><p class="nav-h">Projeto</p>' + (opts.tabsHtml || '') + '</div>' +
      '  <div class="rail-foot">' +
      (onGotoProjects ? '    <button type="button" id="gdc-goto-projects" class="nav-item" title="Todos os projetos deste navegador">' + GDC.icon('box', { size: 18 }) + '<span class="nav-label">Projetos</span></button>' : '') +
      '    <button type="button" id="gdc-theme-toggle" class="nav-item"></button>' +
      '  </div>' +
      '  <button type="button" class="nav-item rail-more" aria-expanded="false" title="Mais abas">' + GDC.icon('ellipsis', { size: 18 }) + '<span class="nav-label">Mais</span></button>' +
      '  <div class="rail-sheet" hidden></div>' +
      '</aside>' +
      '<header class="topbar">' +
      '  <div class="topbar-title min-w-0">' +
      '    <p class="crumbs">' + (onGotoProjects ? '<button type="button" data-crumb-projects>Projetos</button>' : 'Projetos') + '<span aria-hidden="true">/</span><span class="truncate">' + projectName + '</span></p>' +
      '    <h1 class="page-title" id="gdc-page-title"></h1>' +
      '  </div>' +
      '  <div class="topbar-actions"><span id="gdc-save-status">' + statusMarkup() + '</span></div>' +
      '</header>';

    railEl = container.querySelector('.rail');
    decorateTabs(railEl);
    statusEl = container.querySelector('#gdc-save-status');
    themeBtn = container.querySelector('#gdc-theme-toggle');
    titleEl = container.querySelector('#gdc-page-title');
    moreBtn = container.querySelector('.rail-more');
    sheetEl = container.querySelector('.rail-sheet');
    renderThemeButton();

    themeBtn.addEventListener('click', function () { if (onToggleTheme) onToggleTheme(); });
    statusEl.addEventListener('click', function (e) {
      if (onOpenCloud && e.target.closest('.status-badge')) onOpenCloud();
    });
    container.querySelectorAll('#gdc-goto-projects, [data-crumb-projects]').forEach(function (b) {
      b.addEventListener('click', function () { if (onGotoProjects) onGotoProjects(); });
    });

    // Celular: barra inferior com 4 abas + "Mais" (folha com as demais, Projetos e tema).
    moreBtn.addEventListener('click', function () { toggleSheet(sheetEl.hidden); });
    sheetEl.addEventListener('click', function (e) {
      var b = e.target.closest('[data-proxy]'); if (!b) return;
      var target = railEl.querySelector(b.getAttribute('data-proxy'));
      toggleSheet(false);
      if (target) target.click();
    });
    document.addEventListener('click', function (e) {
      if (!sheetEl.hidden && !e.target.closest('.rail-sheet, .rail-more')) toggleSheet(false);
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && !sheetEl.hidden) { toggleSheet(false); moreBtn.focus(); }
    });
  }

  function toggleSheet(open) {
    if (open) {
      var items = Array.prototype.slice.call(railEl.querySelectorAll('.rail-group .main-tab-btn')).slice(4);
      var sheetItem = function (b, proxy, sub) {
        return '<button type="button" class="nav-item' + (sub ? ' nav-sub' : '') + '" data-proxy=\'' + proxy + '\'' +
          (b.getAttribute('aria-current') ? ' aria-current="page"' : '') + '>' +
          b.querySelector('svg').outerHTML + '<span class="nav-label">' + escapeHtml(b.getAttribute('data-label') || '') + '</span></button>';
      };
      sheetEl.innerHTML = items.map(function (b) {
        var tab = b.getAttribute('data-tab');
        var html = sheetItem(b, '[data-tab="' + tab + '"]');
        // As ferramentas aparecem recuadas logo abaixo de "Ferramentas", como no trilho.
        if (tab === 'ferramentas') {
          railEl.querySelectorAll('.rail-group [data-tool-open]').forEach(function (s) {
            html += sheetItem(s, '[data-tool-open="' + s.getAttribute('data-tool-open') + '"]', true);
          });
        }
        return html;
      }).join('') +
        '<div class="rail-sheet-sep"></div>' +
        (onGotoProjects ? '<button type="button" class="nav-item" data-proxy="#gdc-goto-projects">' + GDC.icon('box', { size: 18 }) + '<span class="nav-label">Projetos</span></button>' : '') +
        '<button type="button" class="nav-item" data-proxy="#gdc-theme-toggle">' + themeBtn.innerHTML + '</button>';
    }
    sheetEl.hidden = !open;
    moreBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
  }

  function renderThemeButton() {
    var dark = currentTheme === 'dark';
    themeBtn.title = dark ? 'Mudar para tema claro' : 'Mudar para tema escuro';
    themeBtn.innerHTML = GDC.icon(dark ? 'sun' : 'moon', { size: 18 }) + '<span class="nav-label">' + (dark ? 'Tema claro' : 'Tema escuro') + '</span>';
  }

  function setTheme(theme) {
    currentTheme = theme;
    if (themeBtn) renderThemeButton();
  }

  /** Aba aberta: título do cabeçalho e item ativo do trilho (o "Mais" fica ativo pelas abas da folha). */
  function setPage(tab, title) {
    if (titleEl) titleEl.textContent = title || '';
    if (!railEl) return;
    var tabs = Array.prototype.slice.call(railEl.querySelectorAll('.rail-group .main-tab-btn'));
    tabs.forEach(function (b) {
      if (b.getAttribute('data-tab') === tab) b.setAttribute('aria-current', 'page');
      else b.removeAttribute('aria-current');
    });
    var idx = tabs.map(function (b) { return b.getAttribute('data-tab'); }).indexOf(tab);
    moreBtn.classList.toggle('rail-more-current', idx >= 4);
  }

  /** Complemento do título (ex.: "Ferramentas — Designer de Cartas"); vazio remove. */
  function setSubtitle(text) {
    if (!titleEl) return;
    var old = titleEl.querySelector('.page-title-sub');
    if (old) old.remove();
    if (!text) return;
    var span = document.createElement('span');
    span.className = 'page-title-sub';
    span.textContent = ' — ' + text;
    titleEl.appendChild(span);
  }

  function setStatus(status) {
    localStatus = status;
    if (status === 'saved') lastSavedAt = Date.now();
    if (statusEl) statusEl.innerHTML = statusMarkup();
  }

  /** syncedAt: hora do último envio deste projeto ao Drive (GDC.cloud.projState). */
  function setCloudStatus(status, syncedAt) {
    cloudStatus = status;
    lastSyncedAt = syncedAt || lastSyncedAt;
    if (statusEl) statusEl.innerHTML = statusMarkup();
  }

  GDC.ui.header = { MARK_SVG: MARK_SVG, mount: mount, setStatus: setStatus, setCloudStatus: setCloudStatus, setTheme: setTheme, setPage: setPage, setSubtitle: setSubtitle };
}(window));
