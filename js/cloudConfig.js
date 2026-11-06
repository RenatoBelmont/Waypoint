/* global GDC */
(function (global) {
  'use strict';

  var GDC = global.GDC = global.GDC || {};

  // ID do cliente OAuth do Google (tipo "Aplicativo da Web"), criado no Google Cloud Console — passo a
  // passo em docs/google-drive.md. Não é segredo: ele só funciona nas origens autorizadas lá (o site
  // do Vercel e, se quiser testar, http://localhost). Vazio = o Drive fica desativado no app.
  GDC.GOOGLE_CLIENT_ID = '837328374866-dhc76ii0d81m7inj21472lf09ugho6lg.apps.googleusercontent.com';
}(window));
