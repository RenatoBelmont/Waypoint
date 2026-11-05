/* global GDC, google */
(function (global) {
  'use strict';

  var GDC = global.GDC = global.GDC || {};

  // ---------------------------------------------------------------------------------------------
  // Armazenamento em nuvem no Google Drive (GDC.cloud). O localStorage/IndexedDB continuam sendo a
  // fonte de verdade do app aberto; o Drive é uma cópia sincronizada, pra trocar de computador sem
  // carregar o "Backup completo" na mão.
  //
  // - Login: Google Identity Services (token de acesso de 1 h, sem servidor e sem refresh token). O
  //   token fica no sessionStorage pra sobreviver ao reload que a troca de projeto faz; vencido, o app
  //   continua salvando local e o selo pede "reconectar" (um clique — o popup exige gesto do usuário).
  // - Permissão drive.file: o app só enxerga o que ele mesmo criou. Tudo fica numa pasta "Waypoint"
  //   visível em Meu Drive: um "<nome>.waypoint.json" por projeto (o doc, igual ao export JSON) e a
  //   subpasta "midia" com um JSON por imagem/fonte ({ data, type, family }, o mesmo formato do backup
  //   completo). Mídia nunca muda depois de criada (id novo a cada upload), então sobe uma vez só.
  // - Conflito: Drive guarda `version` (sobe a cada gravação). Cada projeto lembra a versão do último
  //   sync e se tem alteração local ainda não enviada (`dirty`). Versão remota diferente + nada local
  //   pendente = Drive mais novo (baixa); + algo local pendente = conflito (o usuário escolhe).
  // ---------------------------------------------------------------------------------------------

  var SCOPE = 'https://www.googleapis.com/auth/drive.file';
  var API = 'https://www.googleapis.com/drive/v3';
  var UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3';
  var GIS_SRC = 'https://accounts.google.com/gsi/client';
  var SETTINGS_KEY = 'gdc:cloud';
  var TOKEN_KEY = 'gdc:cloud:token';
  var AUTO_SYNC_DELAY = 4000;

  function projStateKey(id) { return 'gdc:cloud:p:' + id; }

  // ---------- Configuração / disponibilidade ----------

  /** 'unconfigured' (sem Client ID) | 'file' (aberto via file://, o Google não aceita) | 'ok' */
  function availability() {
    if (!GDC.GOOGLE_CLIENT_ID) return 'unconfigured';
    if (!/^https?:$/.test(global.location.protocol)) return 'file';
    return 'ok';
  }

  function readJson(storage, key, fallback) {
    try { var raw = storage.getItem(key); return raw ? JSON.parse(raw) : fallback; } catch (e) { return fallback; }
  }
  function writeJson(storage, key, value) {
    try { storage.setItem(key, JSON.stringify(value)); } catch (e) { /* storage cheio/indisponível */ }
  }

  /** { connected, email, name, auto, folderId, mediaFolderId } */
  function settings() {
    var s = readJson(localStorage, SETTINGS_KEY, {});
    return {
      connected: !!s.connected, email: s.email || '', name: s.name || '', auto: s.auto !== false,
      folderId: s.folderId || '', mediaFolderId: s.mediaFolderId || '',
    };
  }
  function saveSettings(patch) { writeJson(localStorage, SETTINGS_KEY, Object.assign(settings(), patch)); }

  /** { fileId, version, dirty, syncedAt } — por projeto, neste navegador. */
  function projState(id) {
    var s = readJson(localStorage, projStateKey(id), {});
    return { fileId: s.fileId || '', version: s.version || '', dirty: !!s.dirty, syncedAt: s.syncedAt || 0 };
  }
  function saveProjState(id, patch) { writeJson(localStorage, projStateKey(id), Object.assign(projState(id), patch)); }

  // ---------- Token (Google Identity Services) ----------

  var tokenClient = null;
  var pendingAuth = null; // { resolve, reject } do requestAccessToken em andamento

  function getToken() {
    var t = readJson(sessionStorage, TOKEN_KEY, null);
    if (!t || !t.access_token || Date.now() > t.expiresAt - 60000) return null;
    return t.access_token;
  }
  function clearToken() { try { sessionStorage.removeItem(TOKEN_KEY); } catch (e) { /* ignore */ } }

  /** Carrega o script do Google em segundo plano. Precisa estar pronto ANTES do clique em "Conectar":
   *  o popup de login só abre se requestAccessToken for chamado direto no gesto do usuário. */
  function preload() {
    if (availability() !== 'ok' || document.querySelector('script[data-gis]')) return;
    var s = document.createElement('script');
    s.src = GIS_SRC; s.async = true; s.defer = true; s.setAttribute('data-gis', '1');
    document.head.appendChild(s);
  }

  function ensureTokenClient() {
    if (tokenClient) return tokenClient;
    if (!global.google || !google.accounts || !google.accounts.oauth2) return null;
    tokenClient = google.accounts.oauth2.initTokenClient({
      client_id: GDC.GOOGLE_CLIENT_ID,
      scope: SCOPE,
      callback: function (resp) {
        var p = pendingAuth; pendingAuth = null;
        if (!p) return;
        if (resp.error) { p.reject(new Error('O Google recusou o login (' + resp.error + ').')); return; }
        if (!google.accounts.oauth2.hasGrantedAllScopes(resp, SCOPE)) {
          p.reject(new Error('Sem permissão para o Drive: marque a caixa de acesso ao Google Drive na tela do Google.'));
          return;
        }
        writeJson(sessionStorage, TOKEN_KEY, { access_token: resp.access_token, expiresAt: Date.now() + (Number(resp.expires_in) || 3600) * 1000 });
        p.resolve(resp.access_token);
      },
      error_callback: function (err) {
        var p = pendingAuth; pendingAuth = null;
        if (!p) return;
        var msg = err && err.type === 'popup_closed' ? 'A janela do Google foi fechada antes de terminar.'
          : err && err.type === 'popup_failed_to_open' ? 'O navegador bloqueou a janela do Google — libere pop-ups para este site.'
          : 'Não foi possível entrar com o Google.';
        p.reject(new Error(msg));
      },
    });
    return tokenClient;
  }

  /** Abre o login do Google. Chamar SÓ dentro de um clique (o popup é bloqueado fora de gesto). */
  function connect() {
    if (availability() !== 'ok') return Promise.reject(new Error('Google Drive indisponível nesta cópia do app.'));
    var client = ensureTokenClient();
    if (!client) { preload(); return Promise.reject(new Error('O login do Google ainda está carregando — tente de novo em alguns segundos.')); }
    if (pendingAuth) pendingAuth.reject(new Error('Login substituído por outro.'));
    var st = settings();
    var promise = new Promise(function (resolve, reject) { pendingAuth = { resolve: resolve, reject: reject }; });
    client.requestAccessToken({ prompt: st.connected ? '' : 'consent', hint: st.email || undefined });
    return promise.then(function () {
      return api('GET', API + '/about?fields=user(displayName,emailAddress)').then(function (about) {
        var u = (about && about.user) || {};
        saveSettings({ connected: true, email: u.emailAddress || '', name: u.displayName || '' });
      });
    }).then(function () { emit(); });
  }

  function disconnect() {
    var token = getToken();
    if (token && global.google && google.accounts && google.accounts.oauth2) {
      try { google.accounts.oauth2.revoke(token, function () {}); } catch (e) { /* ignore */ }
    }
    clearToken();
    saveSettings({ connected: false, folderId: '', mediaFolderId: '' });
    remoteMedia = null;
    folderChecked = false;
    setStatus('off');
  }

  // ---------- REST ----------

  function authError() {
    var e = new Error('A sessão do Google expirou — reconecte ao Drive.');
    e.code = 'auth';
    return e;
  }

  /** fetch autenticado. body: objeto (vira JSON) ou string já montada (com headers próprios). */
  function api(method, url, body, headers, raw) {
    var token = getToken();
    if (!token) return Promise.reject(authError());
    var h = Object.assign({ Authorization: 'Bearer ' + token }, headers || {});
    var init = { method: method, headers: h };
    if (body != null) {
      if (typeof body === 'string') init.body = body;
      else { init.body = JSON.stringify(body); h['Content-Type'] = 'application/json; charset=UTF-8'; }
    }
    return fetch(url, init).then(function (res) {
      if (res.status === 401) { clearToken(); throw authError(); }
      if (!res.ok) {
        return res.text().then(function (t) {
          var e = new Error('Erro do Google Drive (' + res.status + ').');
          e.status = res.status; e.detail = t;
          throw e;
        });
      }
      if (raw) return res.text();
      return res.status === 204 ? null : res.json();
    });
  }

  function q(str) { return "'" + String(str).replace(/\\/g, '\\\\').replace(/'/g, "\\'") + "'"; }

  function listFiles(query, fields) {
    var all = [];
    var page = function (token) {
      var url = API + '/files?pageSize=1000&spaces=drive&q=' + encodeURIComponent(query) +
        '&fields=' + encodeURIComponent('nextPageToken,files(' + fields + ')') + (token ? '&pageToken=' + encodeURIComponent(token) : '');
      return api('GET', url).then(function (r) {
        all = all.concat(r.files || []);
        return r.nextPageToken ? page(r.nextPageToken) : all;
      });
    };
    return page(null);
  }

  function multipart(method, url, metadata, content) {
    var boundary = 'wp' + Math.random().toString(36).slice(2);
    var body =
      '--' + boundary + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' + JSON.stringify(metadata) + '\r\n' +
      '--' + boundary + '\r\nContent-Type: application/json\r\n\r\n' + content + '\r\n' +
      '--' + boundary + '--';
    return api(method, url, body, { 'Content-Type': 'multipart/related; boundary=' + boundary });
  }

  var FILE_FIELDS = 'id,name,version,modifiedTime,trashed,appProperties';

  // ---------- Pastas ----------

  var folderChecked = false; // pastas do cache já conferidas nesta página

  function findOrCreateFolder(name, kind, parentId) {
    var query = "mimeType='application/vnd.google-apps.folder' and trashed=false and appProperties has { key='wpKind' and value=" + q(kind) + ' }' +
      (parentId ? ' and ' + q(parentId) + ' in parents' : '');
    return listFiles(query, 'id').then(function (files) {
      if (files.length) return files[0].id;
      return api('POST', API + '/files?fields=id', {
        name: name, mimeType: 'application/vnd.google-apps.folder',
        parents: parentId ? [parentId] : undefined, appProperties: { wpKind: kind },
      }).then(function (f) { return f.id; });
    });
  }

  function ensureFolders() {
    var st = settings();
    var check = (st.folderId && st.mediaFolderId && !folderChecked)
      ? api('GET', API + '/files/' + st.folderId + '?fields=id,trashed').then(function (f) { return !f.trashed; }, function (e) {
          if (e.code === 'auth') throw e;
          return false;
        })
      : Promise.resolve(!!(st.folderId && st.mediaFolderId));
    return check.then(function (ok) {
      if (ok) { folderChecked = true; return settings(); }
      return findOrCreateFolder('Waypoint', 'root', null).then(function (folderId) {
        return findOrCreateFolder('midia', 'media-root', folderId).then(function (mediaFolderId) {
          saveSettings({ folderId: folderId, mediaFolderId: mediaFolderId });
          folderChecked = true;
          remoteMedia = null;
          return settings();
        });
      });
    });
  }

  function folderUrl() {
    var id = settings().folderId;
    return id ? 'https://drive.google.com/drive/folders/' + id : '';
  }

  // ---------- Mídia (imagens e fontes) ----------

  var remoteMedia = null; // id da mídia -> fileId no Drive (lido uma vez por página)

  function loadRemoteMedia(mediaFolderId) {
    if (remoteMedia) return Promise.resolve(remoteMedia);
    return listFiles(q(mediaFolderId) + " in parents and trashed=false and appProperties has { key='wpKind' and value='media' }", 'id,appProperties')
      .then(function (files) {
        remoteMedia = {};
        files.forEach(function (f) { var mid = f.appProperties && f.appProperties.wpMediaId; if (mid) remoteMedia[mid] = f.id; });
        return remoteMedia;
      });
  }

  function usedMedia(doc) {
    return {
      images: GDC.collectUsedImageIds ? Object.keys(GDC.collectUsedImageIds(doc)) : [],
      fonts: GDC.collectUsedFontIds ? Object.keys(GDC.collectUsedFontIds(doc)) : [],
    };
  }

  /** Sobe as imagens/fontes usadas pelo doc que ainda não estão no Drive. Uma por vez: são poucas por
   *  sync (só as novas) e assim um projeto com centenas de imagens não abre centenas de conexões. */
  function pushMedia(doc, mediaFolderId) {
    var used = usedMedia(doc);
    return loadRemoteMedia(mediaFolderId).then(function (remote) {
      var jobs = [];
      used.images.forEach(function (id) { if (!remote[id]) jobs.push({ id: id, kind: 'image' }); });
      used.fonts.forEach(function (id) { if (!remote[id]) jobs.push({ id: id, kind: 'font' }); });
      return jobs.reduce(function (chain, job) {
        return chain.then(function () {
          var store = job.kind === 'font' ? GDC.fontStore : GDC.imageStore;
          if (!store || !store.getBase64) return null;
          return store.getBase64(job.id).then(function (payload) {
            if (!payload) return null; // referência a mídia que não existe neste navegador
            return multipart('POST', UPLOAD_API + '/files?uploadType=multipart&fields=id', {
              name: job.id + '.json', mimeType: 'application/json', parents: [mediaFolderId],
              appProperties: { wpKind: 'media', wpMediaId: job.id, wpMediaKind: job.kind },
            }, JSON.stringify(payload)).then(function (f) { remote[job.id] = f.id; });
          });
        });
      }, Promise.resolve());
    });
  }

  /** Baixa do Drive as imagens/fontes que o doc usa e faltam neste navegador. */
  function pullMedia(doc, mediaFolderId) {
    var used = usedMedia(doc);
    var localImages = GDC.imageStore ? GDC.imageStore.listIds().catch(function () { return []; }) : Promise.resolve([]);
    var localFonts = (GDC.fontStore && GDC.fontStore.listAll) ? GDC.fontStore.listAll().then(function (r) { return r.map(function (f) { return f.id; }); }) : Promise.resolve([]);
    return Promise.all([loadRemoteMedia(mediaFolderId), localImages, localFonts]).then(function (r) {
      var remote = r[0], haveImg = {}, haveFont = {};
      r[1].forEach(function (id) { haveImg[id] = 1; });
      r[2].forEach(function (id) { haveFont[id] = 1; });
      var jobs = [];
      used.images.forEach(function (id) { if (!haveImg[id] && remote[id]) jobs.push({ id: id, kind: 'image' }); });
      used.fonts.forEach(function (id) { if (!haveFont[id] && remote[id]) jobs.push({ id: id, kind: 'font' }); });
      return jobs.reduce(function (chain, job) {
        return chain.then(function () {
          return api('GET', API + '/files/' + remote[job.id] + '?alt=media', null, null, true).then(function (text) {
            var m = JSON.parse(text);
            if (!m || typeof m.data !== 'string') return null;
            return job.kind === 'font'
              ? GDC.fontStore.putFromBase64(job.id, m.data, m.type, m.family)
              : GDC.imageStore.putFromBase64(job.id, m.data, m.type);
          }).catch(function (e) { if (e.code === 'auth') throw e; /* mídia corrompida: segue sem ela */ });
        });
      }, Promise.resolve());
    });
  }

  // ---------- Projetos ----------

  function projectFileName(name) { return (String(name || '').trim() || 'Projeto').replace(/[\\/:*?"<>|]+/g, '-') + '.waypoint.json'; }

  function findRemoteProject(projectId, folderId) {
    var st = projState(projectId);
    var byId = st.fileId
      ? api('GET', API + '/files/' + st.fileId + '?fields=' + FILE_FIELDS).then(function (f) { return f.trashed ? null : f; }, function (e) {
          if (e.code === 'auth') throw e;
          if (e.status === 404) return null;
          throw e;
        })
      : Promise.resolve(null);
    return byId.then(function (f) {
      if (f) return f;
      return listFiles(q(folderId) + " in parents and trashed=false and appProperties has { key='wpProjectId' and value=" + q(projectId) + ' }', FILE_FIELDS)
        .then(function (files) { return files[0] || null; });
    });
  }

  /** Projetos que estão na pasta do Drive: [{ fileId, projectId, name, type, modifiedTime, version }] */
  function listRemoteProjects() {
    return ensureFolders().then(function (st) {
      return listFiles(q(st.folderId) + " in parents and trashed=false and appProperties has { key='wpKind' and value='project' }", FILE_FIELDS);
    }).then(function (files) {
      return files.map(function (f) {
        var p = f.appProperties || {};
        return { fileId: f.id, projectId: p.wpProjectId || '', name: p.wpName || f.name.replace(/\.waypoint\.json$/, ''), type: p.wpType || '', modifiedTime: f.modifiedTime, version: f.version };
      }).filter(function (p) { return p.projectId; });
    });
  }

  function uploadProject(projectId, docText, meta, existingFileId) {
    return ensureFolders().then(function (st) {
      return pushMedia(JSON.parse(docText), st.mediaFolderId).then(function () {
        var metadata = {
          name: projectFileName(meta.name), mimeType: 'application/json',
          appProperties: { wpKind: 'project', wpProjectId: projectId, wpType: meta.type || '', wpName: String(meta.name || '').slice(0, 100) },
        };
        var fields = '&fields=' + encodeURIComponent(FILE_FIELDS);
        if (existingFileId) return multipart('PATCH', UPLOAD_API + '/files/' + existingFileId + '?uploadType=multipart' + fields, metadata, docText);
        metadata.parents = [st.folderId];
        return multipart('POST', UPLOAD_API + '/files?uploadType=multipart' + fields, metadata, docText);
      });
    });
  }

  /** Baixa um projeto do Drive e grava neste navegador (substitui o local, se existir). */
  function downloadProject(fileId) {
    return ensureFolders().then(function (st) {
      return Promise.all([
        api('GET', API + '/files/' + fileId + '?fields=' + FILE_FIELDS),
        api('GET', API + '/files/' + fileId + '?alt=media', null, null, true),
      ]).then(function (r) {
        var file = r[0], text = r[1];
        var check = GDC.parseImportedJson(text);
        if (!check.ok) throw new Error(check.error || 'O arquivo do Drive não é um projeto válido.');
        var props = file.appProperties || {};
        var projectId = props.wpProjectId;
        if (!projectId) throw new Error('O arquivo do Drive não tem a identificação do projeto.');
        return pullMedia(check.document, st.mediaFolderId).then(function () {
          GDC.adoptProject({ id: projectId, name: props.wpName || check.document.title, type: check.document.projectType }, check.document);
          saveProjState(projectId, { fileId: file.id, version: file.version, dirty: false, syncedAt: Date.now() });
          return projectId;
        });
      });
    });
  }

  // ---------- Projeto aberto: estado e sincronização ----------

  var listeners = [];
  var current = { status: 'off', message: '', remote: null };
  var active = null; // { projectId, getDoc, getMeta, isReadOnly, onRemoteNewer, onConflict }
  var localSeq = 0;
  var syncing = null; // Promise do sync em andamento
  var autoTimer = null;

  /** fn(snapshot) agora e a cada mudança; devolve a função que cancela a assinatura. */
  function subscribe(fn) {
    listeners.push(fn);
    fn(snapshot());
    return function () { listeners = listeners.filter(function (l) { return l !== fn; }); };
  }
  function snapshot() {
    var st = active ? projState(active.projectId) : null;
    return { status: current.status, message: current.message, remote: current.remote, availability: availability(),
      settings: settings(), hasToken: !!getToken(), project: st };
  }
  function emit() { var s = snapshot(); listeners.forEach(function (fn) { try { fn(s); } catch (e) { /* ignore */ } }); }

  /** off | needs-auth | pending | syncing | synced | remote-newer | conflict | error */
  function setStatus(status, message, remote) {
    current = { status: status, message: message || '', remote: remote || null };
    emit();
  }

  function baseStatus() {
    if (!active || active.isReadOnly() || availability() !== 'ok' || !settings().connected) return 'off';
    if (!getToken()) return 'needs-auth';
    return projState(active.projectId).dirty ? 'pending' : 'synced';
  }

  function handleError(e) {
    if (e && e.code === 'auth') setStatus('needs-auth', e.message);
    else setStatus('error', (e && e.message) || 'Falha ao sincronizar com o Drive.');
  }

  /** Liga o projeto aberto à nuvem e faz a checagem inicial (Drive mais novo? alteração pendente?). */
  function attach(opts) {
    active = opts;
    setStatus(baseStatus());
    return check();
  }

  /** Compara com o Drive e age: envia o que está pendente, avisa de versão nova ou de conflito. */
  function check() {
    if (!active || active.isReadOnly() || baseStatus() === 'off' || baseStatus() === 'needs-auth') return Promise.resolve();
    var projectId = active.projectId;
    return ensureFolders().then(function (st) { return findRemoteProject(projectId, st.folderId); }).then(function (remote) {
      var ps = projState(projectId);
      if (!remote) return settings().auto ? push() : setStatus(baseStatus());
      if (remote.version === ps.version && remote.id === ps.fileId) {
        if (ps.dirty && settings().auto) return push();
        return setStatus(baseStatus());
      }
      // Remoto mudou desde o último sync deste navegador (ou nunca sincronizou com este arquivo).
      if (!ps.dirty && ps.fileId === remote.id) {
        setStatus('remote-newer', '', remote);
        if (settings().auto && active.onRemoteNewer) active.onRemoteNewer(remote);
        return;
      }
      setStatus('conflict', '', remote);
      if (active.onConflict) active.onConflict(remote);
    }).catch(handleError);
  }

  /** Chamado a cada gravação local do projeto aberto. */
  function noteLocalSave() {
    if (!active || active.isReadOnly()) return;
    localSeq++;
    saveProjState(active.projectId, { dirty: true });
    if (current.status === 'conflict' || current.status === 'remote-newer') { emit(); return; }
    var base = baseStatus();
    if (base === 'off' || base === 'needs-auth') { setStatus(base); return; }
    setStatus('pending');
    if (!settings().auto) return;
    if (autoTimer) clearTimeout(autoTimer);
    autoTimer = setTimeout(function () { autoTimer = null; push(); }, AUTO_SYNC_DELAY);
  }

  /** Envia o projeto aberto ao Drive. force = sobrescrever mesmo que o Drive tenha mudado. */
  function push(force) {
    if (!active || active.isReadOnly()) return Promise.resolve();
    if (syncing) return syncing.then(function () { return projState(active.projectId).dirty ? push(force) : null; });
    if (autoTimer) { clearTimeout(autoTimer); autoTimer = null; }
    var projectId = active.projectId;
    var seqAtStart = localSeq;
    var docText = JSON.stringify(Object.assign({}, active.getDoc(), { appRevision: GDC.DATA_REVISION || 0, exportedAt: Date.now() }));
    var meta = active.getMeta();
    setStatus('syncing');
    syncing = ensureFolders().then(function (st) { return findRemoteProject(projectId, st.folderId); }).then(function (remote) {
      var ps = projState(projectId);
      if (remote && !force && (remote.id !== ps.fileId || remote.version !== ps.version)) {
        setStatus('conflict', '', remote);
        if (active.onConflict) active.onConflict(remote);
        return;
      }
      return uploadProject(projectId, docText, meta, remote && remote.id).then(function (f) {
        saveProjState(projectId, { fileId: f.id, version: f.version, dirty: localSeq !== seqAtStart, syncedAt: Date.now() });
        setStatus(localSeq !== seqAtStart ? 'pending' : 'synced');
        if (localSeq !== seqAtStart && settings().auto) autoTimer = setTimeout(function () { autoTimer = null; push(); }, AUTO_SYNC_DELAY);
      });
    }).catch(handleError).then(function () { syncing = null; });
    return syncing;
  }

  /** Substitui o projeto aberto pela versão do Drive (o app recarrega a página depois). */
  function pull() {
    if (!active) return Promise.reject(new Error('Nenhum projeto aberto.'));
    var projectId = active.projectId;
    if (autoTimer) { clearTimeout(autoTimer); autoTimer = null; }
    setStatus('syncing');
    return ensureFolders().then(function (st) { return findRemoteProject(projectId, st.folderId); }).then(function (remote) {
      if (!remote) throw new Error('Este projeto ainda não está no Drive.');
      return downloadProject(remote.id);
    }).catch(function (e) { handleError(e); throw e; });
  }

  function setAuto(on) {
    saveSettings({ auto: !!on });
    if (on) check(); else emit();
  }

  /** Depois de (re)conectar com um projeto aberto: refaz a checagem. */
  function afterConnect() {
    remoteMedia = null;
    folderChecked = false;
    setStatus(baseStatus());
    return check();
  }

  /** Projeto fechado alterado (ex.: renomeado na lista): envia na próxima vez que for aberto. */
  function markDirty(projectId) { saveProjState(projectId, { dirty: true }); }
  /** Projeto excluído deste navegador: esquece o vínculo (a cópia do Drive continua lá). */
  function forget(projectId) { try { localStorage.removeItem(projStateKey(projectId)); } catch (e) { /* ignore */ } }

  GDC.cloud = {
    availability: availability,
    snapshot: snapshot,
    activeProjectId: function () { return active ? active.projectId : null; },
    markDirty: markDirty,
    forget: forget,
    settings: settings,
    projState: projState,
    preload: preload,
    connect: connect,
    disconnect: disconnect,
    hasToken: function () { return !!getToken(); },
    subscribe: subscribe,
    attach: attach,
    check: check,
    afterConnect: afterConnect,
    noteLocalSave: noteLocalSave,
    push: push,
    pull: pull,
    setAuto: setAuto,
    listRemoteProjects: listRemoteProjects,
    downloadProject: downloadProject,
    folderUrl: folderUrl,
  };
}(window));
