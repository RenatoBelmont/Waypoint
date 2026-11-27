# Google Drive — configuração

O Waypoint guarda uma cópia dos projetos numa pasta **Waypoint** do seu Google Drive. Para isso, o
Google exige um **ID de cliente OAuth**, criado uma vez só no Google Cloud Console. É gratuito.

## 1. Criar o projeto e ativar a API

1. Abra https://console.cloud.google.com/ e crie um projeto (ex.: "Waypoint").
2. Em **APIs e serviços → Biblioteca**, procure **Google Drive API** e clique em **Ativar**.

## 2. Tela de consentimento

Em **Google Auth Platform** (ou "Tela de permissão OAuth", conforme a versão do console):

1. **Branding**: nome do app "Waypoint" e o seu e-mail como e-mail de suporte.
2. **Público-alvo**: tipo **Externo**.
3. Enquanto o app estiver em **Teste**, só entram as contas listadas em **Usuários de teste**. Adicione
   a sua e a de quem mais for usar (ex.: o computador do Bruno, se ele entrar com a conta dele).
   O app só pede a permissão `drive.file` (acesso apenas aos arquivos que ele mesmo cria). Essa
   permissão não é sensível, então dá para clicar em **Publicar app** e liberar qualquer conta Google
   sem passar pela verificação do Google.

No primeiro login o Google pode avisar que "o Google não verificou este app". É o seu próprio app:
clique em **Continuar**.

## 3. Criar o ID do cliente

1. Em **Clientes** (ou "Credenciais → Criar credenciais → ID do cliente OAuth"), escolha o tipo
   **Aplicativo da Web**.
2. Em **Origens JavaScript autorizadas**, adicione:
   - `https://waypoint-cosmic-valley.vercel.app` e `https://waypoint-omega-liard.vercel.app` (só a origem, sem barra no final)
   - opcional, para testar localmente: `http://localhost:8000`
3. Não precisa de URI de redirecionamento.
4. Copie o **ID do cliente** (termina em `.apps.googleusercontent.com`).

## 4. Colocar no app

Cole o ID em `js/cloudConfig.js`:

```js
GDC.GOOGLE_CLIENT_ID = '1234567890-abc123.apps.googleusercontent.com';
```

Depois faça o commit e o push. O Vercel publica em menos de 1 minuto. O ID não é segredo: ele só
funciona nas origens autorizadas no passo 3.

## Como funciona no dia a dia

- **Conectar**: clique no selo de salvamento (a nuvem no cabeçalho) e depois em **Conectar Google Drive**.
- **Automático** (padrão): cada alteração vai para o Drive cerca de 4 s depois de salva no
  computador. Ao abrir um projeto, se o Drive tiver uma versão mais nova e aqui não houver nada
  pendente, o app baixa sozinho.
- **Manual**: desligue "Sincronizar automaticamente" no painel e use **Enviar agora** e
  **Baixar do Drive**.
- **Outro computador**: na tela de projetos, a seção **Google Drive** lista os projetos que estão no
  Drive mas ainda não neste navegador, com o botão **Baixar**.
- **Conflito**: se o projeto mudou aqui e no Drive desde o último envio, o app pergunta qual versão
  fica. Enquanto você não decide, nada é sobrescrito.
- **Sessão de 1 hora**: sem servidor, o Google só dá acesso por cerca de 1 hora. Quando vence, o
  selo de salvamento mostra "Reconecte o Drive". O trabalho continua salvo no computador e vai para o
  Drive depois de reconectar.
- **Não funciona via `file://`**: o login do Google exige um site. Use o endereço do Vercel
  (ou `localhost`).

No Drive, cada projeto é um `<nome>.waypoint.json` (o mesmo formato do "Exportar JSON"). Imagens e
fontes ficam na subpasta `midia`, uma vez cada.
