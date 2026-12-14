# Carlosify

Web app de podcasts pensada para smartphone, em português de Portugal. Sem contas: tudo fica guardado no navegador (localStorage).

## Executar localmente

Precisas do [Node.js](https://nodejs.org) 18 ou mais recente. Não há dependências para instalar.

```bash
cd carlosify
node server.js
```

Abre **http://localhost:8080** no navegador.

- Outra porta: `PORT=3000 node server.js` (no Windows PowerShell: `$env:PORT=3000; node server.js`).
- Para abrir no telemóvel na mesma rede Wi‑Fi: `HOST=0.0.0.0 node server.js` e abre `http://<IP-do-computador>:8080` no telemóvel.

O servidor serve a aplicação e um proxy (`/api/proxy`) que lê o Apple Podcasts e qualquer feed RSS sem bloqueios de CORS. É a via mais fiável.

### Num servidor web com PHP (ex.: VPS com Apache/Nginx)

Copia `index.html`, `styles.css`, `core.js`, `app.js`, `proxy.php`, `manifest.webmanifest` e a pasta `icons/` para a pasta pública (por exemplo `/carlosify/`). O `proxy.php` (precisa da extensão cURL) faz o mesmo que o proxy do `server.js`, e a app deteta-o sozinha.

### Sem servidor

Também funciona em qualquer alojamento estático (GitHub Pages, Netlify, Cloudflare Pages) ou abrindo o `index.html` diretamente. Nesse caso a app tenta, por esta ordem:

1. proxy próprio (`api/proxy` do `server.js` ou `proxy.php`), se existir;
2. pedido direto (funciona com o Apple Podcasts e com a maioria dos feeds portugueses: Omny/Renascença/Expresso/Observador, RTP, Simplecast…);
3. JSONP (só para a pesquisa no Apple Podcasts);
4. proxies públicos (allorigins, codetabs), como último recurso.

Alguns feeds (por exemplo FeedBurner e feeds.tsf.pt) não permitem pedidos diretos do navegador; sem o servidor local dependem dos proxies públicos, que nem sempre estão disponíveis.

## O que faz

- **Descobrir**: pesquisa por nome do podcast ou autor no catálogo português do Apple Podcasts; subscrição por link RSS (aceita também links `podcasts.apple.com`).
- **Regra dos 14 dias**: ao subscrever, os episódios publicados mais de 14 dias antes ficam como ouvidos; os restantes entram em «Por ouvir». O limite fica guardado na série, e as atualizações seguintes usam essa data.
- **Por ouvir**: vistas «Por data» e «Por série», ordem invertível (guardada), botão ✓ por episódio, botão «Atualizar». Na vista por série: cancelar subscrição (com confirmação), marcar todos como ouvidos e reprodução automática por série.
- **Já ouvidos**: episódios terminados, marcados ou classificados pela regra dos 14 dias, com «Voltar à fila».
- **Subscrições**: capa, nome, número por ouvir e cancelar. Ao tocar numa série abre a lista de todos os episódios (50 de cada vez, «Carregar mais»), com pesquisa por texto e «Não ouvido» para devolver um episódio à fila.
- **Leitor**: reproduzir/pausa, barra de progresso, −15 s / +30 s, posição guardada, controlos no ecrã bloqueado (Media Session). No fim de um episódio marca-o como ouvido e começa o seguinte (igual nas duas vistas):
  - o episódio da mesma série lançado a seguir ao que terminou;
  - se não houver, o episódio por ouvir mais antigo de todas as séries;
  - se a reprodução falhar, tenta de novo até 4 vezes (2, 5, 10 e 20 s), a partir da posição onde estava;
  - séries com a reprodução automática desligada nunca começam sozinhas.
- **Capas**: do episódio (iTunes, RSS `<image>`, Media RSS `media:thumbnail`/`media:content`), senão da série, senão um ícone.

## Conta e dados no servidor

- Em «Subscrições», **Entrar ou criar conta** (utilizador e senha). As subscrições, os episódios ouvidos e a posição de cada episódio ficam guardados no servidor (`api.php`), por utilizador. Entrar noutro dispositivo, ou depois de o navegador apagar os dados, traz tudo de volta.
- Funciona também a partir do GitHub Pages: a app fala com `https://apensarem.net/carlosify/api.php` (CORS só para os endereços da app).
- Vários dispositivos: os dados juntam-se sem perder nada (subscrições, ouvidos e remoções com data). O servidor recusa trocar uma lista com subscrições por uma vazia, e guarda uma cópia por hora em `dados/contas/<conta>/historico/` (últimas 400).
- Senhas guardadas com `password_hash`; 10 tentativas falhadas por IP bloqueiam 15 minutos.

## Cópia de segurança (antiga)

- Antes das contas, havia um **código pessoal** (`sync.php`). Ainda é possível recuperar uma cópia antiga em «Subscrições › Recuperar uma cópia antiga»; ao entrar na conta, uma cópia antiga ligada a este dispositivo é juntada automaticamente. Funcionamento antigo: em «Subscrições» escolhia-se um código pessoal: a app guarda uma cópia no servidor (`sync.php`, só no VPS) depois de cada alteração. Noutro dispositivo, ou depois de perder os dados, escreve o mesmo código para recuperar tudo. Ao abrir, a app usa a cópia mais recente.
- As cópias ficam em `carlosify/dados/` no servidor (acesso direto bloqueado por `.htaccess`), com a cópia anterior em `.anterior`.
- **Exportar/Importar** guarda ou lê os dados num ficheiro `.json` (funciona em qualquer alojamento).

## No carro

- Os botões do carro e dos auscultadores (Bluetooth, CarPlay, Android Auto) controlam a app através do sistema: reproduzir/pausa, e **recuar/avançar 15 s**. Os botões «faixa anterior/seguinte» também recuam/avançam 15 s, porque muitos carros só enviam esses.
- **Começar a tocar ao abrir** (em «Subscrições»): retoma o último episódio, ou o primeiro da fila, quando a app abre.
- Link para automações: `…/carlosify/#tocar` abre a app e começa a tocar.
- Uma página web não consegue saber que o telemóvel ligou ao carro. Para arrancar sozinho, cria uma automação no telemóvel que abra o link `#tocar` ao ligar ao Bluetooth do carro (Android: Rotinas/Modos, Tasker ou MacroDroid; iPhone: Atalhos > Automação > CarPlay ou Bluetooth). No Android, a app instalada no ecrã principal pelo Chrome pode começar a tocar sozinha; no iPhone, o Safari exige normalmente um toque em ▶.

- **Bluetooth**: quando a reprodução é pausada pelo sistema (ex.: o Bluetooth do carro desliga, uma chamada), a app recua 30 s. Com «Retomar ao ligar ao carro» ligado e a app aberta, tenta retomar quando um dispositivo de áudio volta a ligar; o navegador pode exigir um toque.

## Testes

```bash
node --test tests/core.test.js     # lógica: 14 dias, marcação, reposição, próximo episódio
npm i -D playwright && npx playwright install chromium
node tests/e2e.js                  # ponta a ponta no Chromium, com a rede simulada
```

## Ficheiros

| Ficheiro | Função |
|---|---|
| `index.html` | estrutura da página |
| `styles.css` | aspeto (ecrã pequeno primeiro, tema claro e escuro) |
| `core.js` | lógica sem interface: estado, regra dos 14 dias, filas, leitura de RSS/Atom |
| `app.js` | interface, rede com alternativas e leitor |
| `server.js` | servidor local com proxy, sem dependências |
| `proxy.php` | proxy para alojamentos com PHP |
| `api.php` | contas de utilizador e dados de cada um no servidor (PHP) |
| `sync.php` | cópia de segurança antiga por código pessoal (só leitura de cópias antigas) |
| `manifest.webmanifest`, `icons/` | ícone e dados para adicionar ao ecrã principal |
| `tests/` | testes |
