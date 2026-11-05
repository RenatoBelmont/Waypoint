/* global GDC */
(function (global) {
  'use strict';

  var GDC = global.GDC = global.GDC || {};
  GDC.ui = GDC.ui || {};

  // ---------------------------------------------------------------------------------------------
  // Interface do Google Drive (serviço em js/cloudDrive.js): painel aberto pelo selo de salvamento do
  // cabeçalho, janela de conflito e a seção "No Google Drive" da tela de projetos. Mesmo esqueleto de
  // modal do backupImport.js (.kanban-modal-*, .bi-*).
  // ---------------------------------------------------------------------------------------------

  var overlayEl = null;
  var unsub = null;
  var appHooks = {}; // { onPulled() } — o app recarrega a página depois de baixar do Drive

  function escapeHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; });
  }
  function fmt(ts) {
    if (!ts) return null;
    var d = new Date(ts);
    return d.toLocaleDateString('pt-BR') + ' às ' + d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  }

  function close() {
    if (unsub) { unsub(); unsub = null; }
    if (overlayEl) { overlayEl.remove(); overlayEl = null; }
    document.removeEventListener('keydown', onKey, true);
  }
  function onKey(e) { if (e.key === 'Escape' && overlayEl) { e.preventDefault(); e.stopPropagation(); close(); } }

  function openModal(title, subtitle, bodyHtml, footerHtml, onClick) {
    close();
    overlayEl = document.createElement('div');
    overlayEl.className = 'kanban-modal-overlay';
    overlayEl.innerHTML =
      '<div class="kanban-modal-panel bi-panel card-surface" role="dialog" aria-modal="true" aria-label="' + escapeHtml(title) + '">' +
      '  <div class="kanban-modal-header">' +
      '    <div class="min-w-0"><h3 class="font-display text-base font-bold text-primary">' + escapeHtml(title) + '</h3>' +
      (subtitle ? '<p class="text-xs text-muted">' + subtitle + '</p>' : '') + '</div>' +
      '    <button type="button" class="kanban-icon-btn" data-cl="close" title="Fechar">' + GDC.icon('x', { size: 16 }) + '</button>' +
      '  </div>' +
      '  <div class="kanban-modal-body bi-body" data-cl-body>' + bodyHtml + '</div>' +
      (footerHtml ? '  <div class="kanban-modal-footer">' + footerHtml + '</div>' : '') +
      '</div>';
    document.body.appendChild(overlayEl);
    document.addEventListener('keydown', onKey, true);
    overlayEl.addEventListener('click', function (e) {
      if (e.target === overlayEl) { close(); return; }
      var b = e.target.closest('[data-cl]'); if (!b || b.disabled) return;
      var a = b.getAttribute('data-cl');
      if (a === 'close') { close(); return; }
      onClick(a, b);
    });
    overlayEl.addEventListener('change', function (e) {
      var t = e.target.closest('[data-cl-change]');
      if (t) onClick(t.getAttribute('data-cl-change'), t);
    });
  }

  function row(label, value) { return '<div class="bi-row"><span>' + label + '</span><strong>' + value + '</strong></div>'; }
  function note(level, text) {
    return '<li class="bi-warn bi-warn-' + level + '">' + GDC.icon(level === 'danger' ? 'alert-triangle' : 'info', { size: 14 }) + '<span>' + text + '</span></li>';
  }
  function btn(action, label, icon, cls) {
    return '<button type="button" class="' + (cls || 'btn-ghost') + ' py-2 text-xs" data-cl="' + action + '">' + (icon ? GDC.icon(icon, { size: 13 }) : '') + label + '</button>';
  }

  // Mensagem de erro dentro do painel aberto (sem fechar).
  function showPanelError(message) {
    var body = overlayEl && overlayEl.querySelector('[data-cl-body]');
    if (!body) return;
    var old = body.querySelector('.cl-error'); if (old) old.remove();
    body.insertAdjacentHTML('beforeend', '<ul class="bi-warns cl-error">' + note('danger', escapeHtml(message)) + '</ul>');
  }

  function setBusy(busy) {
    if (!overlayEl) return;
    overlayEl.querySelectorAll('[data-cl]').forEach(function (b) { if (b.getAttribute('data-cl') !== 'close') b.disabled = busy; });
  }

  var STATUS_TEXT = {
    off: 'Desconectado',
    'needs-auth': 'Sessão do Google expirada — reconecte',
    pending: 'Alterações esperando envio',
    syncing: 'Sincronizando...',
    synced: 'Em dia com o Drive',
    'remote-newer': 'Há uma versão mais nova no Drive',
    conflict: 'Conflito: mudou aqui e no Drive',
    error: 'Falha ao sincronizar',
  };

  // ---------- Painel (projeto aberto) ----------

  function setupHelp() {
    return '<ul class="bi-warns">' + note('warn',
      'O Drive ainda não está configurado nesta cópia do app. É preciso criar um ID de cliente OAuth no Google Cloud Console e colar em <code>js/cloudConfig.js</code> — passo a passo em <code>docs/google-drive.md</code>.') + '</ul>';
  }
  function fileHelp() {
    return '<ul class="bi-warns">' + note('warn',
      'O login do Google não funciona com o app aberto direto do arquivo (file://). Abra o Waypoint pelo site (GitHub Pages) para usar o Drive — os projetos daqui podem ir pra lá com o "Backup completo".') + '</ul>';
  }

  function panelBody(s) {
    if (s.availability === 'unconfigured') return setupHelp();
    if (s.availability === 'file') return fileHelp();
    var st = s.settings;
    if (!st.connected) {
      return '<p class="text-sm text-secondary">Guarde os projetos numa pasta <strong>Waypoint</strong> do seu Google Drive e abra em qualquer computador. ' +
        'Com a sincronização automática, cada alteração vai para o Drive alguns segundos depois de salva aqui.</p>' +
        '<ul class="bi-warns">' + note('warn', 'O app só enxerga os arquivos que ele mesmo criar no seu Drive.') + '</ul>';
    }
    var p = s.project;
    var statusTxt = STATUS_TEXT[s.status] || '';
    var html =
      '<div class="bi-cols">' +
      '  <div class="bi-box"><p class="bi-box-title">' + GDC.icon('cloud-check', { size: 13 }) + 'Conta</p>' +
      row('Google', escapeHtml(st.email || st.name || 'conectada')) +
      row('Pasta', st.folderId ? '<a href="' + GDC.cloud.folderUrl() + '" target="_blank" rel="noopener" class="cl-link">Waypoint ' + GDC.icon('link-2', { size: 12 }) + '</a>' : 'Waypoint') + '</div>' +
      (p ? '  <div class="bi-box"><p class="bi-box-title">' + GDC.icon('monitor', { size: 13 }) + 'Este projeto</p>' +
        row('Situação', escapeHtml(statusTxt)) +
        row('Último envio', fmt(p.syncedAt) || 'nunca') + '</div>' : '') +
      '</div>' +
      '<label class="cl-toggle"><input type="checkbox" data-cl-change="auto"' + (st.auto ? ' checked' : '') + ' />' +
      '<span><strong>Sincronizar automaticamente</strong><br><span class="text-xs text-muted">Envia ao Drive depois de cada alteração e, ao abrir o projeto, baixa a versão do Drive se ela for mais nova.</span></span></label>';
    var notes = [];
    if (s.status === 'needs-auth') notes.push(note('warn', 'O acesso do Google dura cerca de 1 hora. Clique em "Reconectar" — o que você fizer enquanto isso continua salvo neste computador e vai para o Drive depois.'));
    if (s.status === 'error' && s.message) notes.push(note('danger', escapeHtml(s.message)));
    if (s.status === 'remote-newer') notes.push(note('warn', 'Alguém (ou outro computador seu) salvou este projeto no Drive depois do último envio daqui. Use "Baixar do Drive" para trazer essa versão.'));
    if (s.status === 'conflict') notes.push(note('danger', 'Este projeto mudou aqui E no Drive desde o último envio. Use "Resolver conflito" para escolher qual versão fica.'));
    if (notes.length) html += '<ul class="bi-warns">' + notes.join('') + '</ul>';
    return html;
  }

  function panelFooter(s) {
    if (s.availability !== 'ok') return btn('close', 'Fechar');
    var st = s.settings;
    if (!st.connected) return btn('close', 'Cancelar') + btn('connect', 'Conectar Google Drive', 'cloud-upload', 'btn-primary');
    if (!s.hasToken) return btn('disconnect', 'Desconectar', 'cloud-off') + btn('connect', 'Reconectar', 'refresh-cw', 'btn-primary');
    if (!s.project) return btn('disconnect', 'Desconectar', 'cloud-off') + btn('close', 'Fechar', null, 'btn-primary');
    return btn('disconnect', 'Desconectar', 'cloud-off') +
      (s.status === 'conflict' ? btn('conflict', 'Resolver conflito', 'alert-triangle', 'btn-ghost bi-danger') : btn('pull', 'Baixar do Drive', 'download')) +
      btn('push', 'Enviar agora', 'upload', 'btn-primary');
  }

  function openPanel() {
    var render = function (s) {
      if (!overlayEl || !overlayEl.querySelector('[data-cl-panel]')) return;
      overlayEl.querySelector('[data-cl-body]').innerHTML = panelBody(s);
      var footer = overlayEl.querySelector('.kanban-modal-footer');
      if (footer) footer.innerHTML = panelFooter(s);
      setBusy(s.status === 'syncing');
    };
    var first = GDC.cloud.snapshot();
    openModal('Google Drive', 'Cópia na nuvem dos seus projetos, pra abrir em qualquer computador.', panelBody(first), panelFooter(first), function (action, el) {
      if (action === 'connect') {
        GDC.cloud.connect().then(function () { return GDC.cloud.afterConnect(); }).catch(function (e) { showPanelError(e.message); });
      } else if (action === 'disconnect') {
        if (!global.confirm('Desconectar do Google Drive? Os arquivos que já estão lá continuam no seu Drive; este navegador só para de sincronizar.')) return;
        GDC.cloud.disconnect();
      } else if (action === 'push') {
        GDC.cloud.push();
      } else if (action === 'pull') {
        if (GDC.cloud.projState(GDC.cloud.activeProjectId()).dirty &&
          !global.confirm('Este computador tem alterações que ainda não foram para o Drive. Baixar a versão do Drive descarta essas alterações. Continuar?')) return;
        doPull();
      } else if (action === 'conflict') {
        openConflict(null);
      } else if (action === 'auto') {
        GDC.cloud.setAuto(el.checked);
      }
    });
    overlayEl.querySelector('.kanban-modal-panel').setAttribute('data-cl-panel', '1');
    unsub = GDC.cloud.subscribe(render);
  }

  function doPull() {
    setBusy(true);
    GDC.cloud.pull().then(function () {
      close();
      if (appHooks.onPulled) appHooks.onPulled();
    }).catch(function (e) { setBusy(false); showPanelError(e.message); });
  }

  // ---------- Conflito ----------

  /** remote: metadados do arquivo do Drive (modifiedTime) — null = só reabre a escolha. */
  function openConflict(remote) {
    var meta = GDC.findProjectMeta(GDC.cloud.activeProjectId());
    var remoteTime = remote && remote.modifiedTime ? Date.parse(remote.modifiedTime) : 0;
    var body =
      '<div class="bi-cols">' +
      '  <div class="bi-box"><p class="bi-box-title">' + GDC.icon('monitor', { size: 13 }) + 'Neste computador</p>' +
      row('Última alteração', fmt(meta && meta.updatedAt) || '—') + '</div>' +
      '  <div class="bi-box"><p class="bi-box-title">' + GDC.icon('cloud-check', { size: 13 }) + 'No Google Drive</p>' +
      row('Última alteração', fmt(remoteTime) || 'mais nova que o último envio daqui') + '</div>' +
      '</div>' +
      '<ul class="bi-warns">' + note('danger', 'O projeto mudou nos dois lugares desde o último envio. A versão que você não escolher é descartada — se não tiver certeza, faça antes um "Backup completo" (barra do GDC) desta versão.') + '</ul>';
    var footer = btn('close', 'Decidir depois') + btn('take-remote', 'Usar a do Drive', 'download') + btn('keep-local', 'Manter a deste computador', 'upload', 'btn-primary');
    openModal('Conflito com o Google Drive', 'Enquanto não decidir, as alterações continuam salvas só neste computador.', body, footer, function (action) {
      if (action === 'keep-local') {
        setBusy(true);
        GDC.cloud.push(true).then(close);
      } else if (action === 'take-remote') {
        doPull();
      }
    });
  }

  // ---------- Tela de projetos ----------

  /** Seção "No Google Drive" da tela de projetos. opts: { onOpen(projectId) } */
  function renderProjectsSection(el, opts) {
    if (!el || GDC.cloud.availability() !== 'ok') { if (el) el.innerHTML = ''; return; }
    var st = GDC.cloud.settings();
    var head = function (inner) {
      return '<div class="card-surface cl-projects"><div class="cl-projects-head"><span class="cl-projects-title">' +
        GDC.icon('cloud-check', { size: 15 }) + 'Google Drive</span>' + inner + '</div><div data-cl-list></div></div>';
    };
    if (!st.connected || !GDC.cloud.hasToken()) {
      el.innerHTML = head('<button type="button" class="btn-ghost py-2 text-xs" data-clp="connect">' +
        GDC.icon(st.connected ? 'refresh-cw' : 'cloud-upload', { size: 13 }) + (st.connected ? 'Reconectar para ver os projetos do Drive' : 'Conectar Google Drive') + '</button>');
    } else {
      el.innerHTML = head('<span class="text-xs text-muted">' + escapeHtml(st.email) + '</span>');
      var list = el.querySelector('[data-cl-list]');
      list.innerHTML = '<p class="text-xs text-muted">Procurando projetos no Drive...</p>';
      GDC.cloud.listRemoteProjects().then(function (remote) {
        var local = {};
        GDC.listProjects().forEach(function (p) { local[p.id] = 1; });
        var missing = remote.filter(function (p) { return !local[p.projectId]; });
        if (!missing.length) {
          list.innerHTML = '<p class="text-xs text-muted">' + (remote.length ? 'Todos os projetos do Drive já estão neste computador.' : 'Nenhum projeto no Drive ainda — abra um projeto daqui e ele é enviado.') + '</p>';
          return;
        }
        list.innerHTML = '<p class="text-xs text-muted">No Drive, mas ainda não neste computador:</p>' + missing.map(function (p) {
          return '<div class="cl-remote-row"><span class="min-w-0 flex-1 truncate text-sm text-primary">' + escapeHtml(p.name) + '</span>' +
            '<span class="text-xs text-muted flex-shrink-0">' + escapeHtml(fmt(Date.parse(p.modifiedTime)) || '') + '</span>' +
            '<button type="button" class="btn-ghost py-1 text-xs" data-clp="download" data-file-id="' + escapeHtml(p.fileId) + '">' + GDC.icon('download', { size: 13 }) + 'Baixar</button></div>';
        }).join('');
      }).catch(function (e) {
        list.innerHTML = '<p class="text-xs cl-error-text">' + escapeHtml(e.message) + '</p>';
      });
    }
    el.onclick = function (e) {
      var b = e.target.closest('[data-clp]'); if (!b || b.disabled) return;
      var a = b.getAttribute('data-clp');
      if (a === 'connect') {
        GDC.cloud.connect().then(function () { renderProjectsSection(el, opts); }).catch(function (err) { global.alert(err.message); });
      } else if (a === 'download') {
        b.disabled = true;
        b.innerHTML = GDC.icon('loader-2', { size: 13 }) + 'Baixando...';
        GDC.cloud.downloadProject(b.getAttribute('data-file-id')).then(function (projectId) {
          if (opts.onOpen) opts.onOpen(projectId);
        }).catch(function (err) { b.disabled = false; b.innerHTML = GDC.icon('download', { size: 13 }) + 'Baixar'; global.alert(err.message); });
      }
    };
  }

  function setHooks(hooks) { appHooks = hooks || {}; }

  GDC.ui.cloudPanel = { openPanel: openPanel, openConflict: openConflict, renderProjectsSection: renderProjectsSection, setHooks: setHooks, close: close };
}(window));
