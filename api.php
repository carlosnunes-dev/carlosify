<?php
// Carlosify — contas de utilizador e dados guardados no servidor.
// Todos os pedidos são POST com um corpo JSON (Content-Type text/plain, para não haver pedidos CORS prévios):
//   {"acao":"ping"}                                   -> {"ok":true,"api":1}
//   {"acao":"registar","utilizador":"..","senha":".."} -> {"token":"..","utilizador":".."}
//   {"acao":"entrar",  "utilizador":"..","senha":".."} -> {"token":"..","utilizador":".."}
//   {"acao":"sair",    "token":".."}                    -> {"ok":true}
//   {"acao":"ler",     "token":".."}                    -> {"rev":N,"dados":{...}|null}
//   {"acao":"guardar", "token":"..","rev":N,"dados":{...},"permitirVazio":false}
//        -> {"rev":N+1}  |  409 {"conflito":true,"rev":M,"dados":{...}}  (o cliente junta e tenta de novo)
// Os dados ficam em ./dados/contas/<hash>/ ; ./dados/.htaccess impede o acesso direto.
// Cada gravação guarda também uma cópia em historico/ (uma por hora, as últimas 400), para recuperar enganos.

header('Cache-Control: no-store');
header('Content-Type: application/json; charset=utf-8');
header('X-Content-Type-Options: nosniff');

$ORIGENS = ['https://carlosnunes-dev.github.io', 'https://apensarem.net', 'https://www.apensarem.net',
            'http://127.0.0.1:8765', 'http://localhost:8080', 'http://127.0.0.1:8080'];
$origem = $_SERVER['HTTP_ORIGIN'] ?? '';
if (in_array($origem, $ORIGENS, true)) {
    header('Access-Control-Allow-Origin: ' . $origem);
    header('Vary: Origin');
    header('Access-Control-Allow-Methods: POST, OPTIONS');
    header('Access-Control-Allow-Headers: Content-Type');
    header('Access-Control-Max-Age: 86400');
}
if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') { http_response_code(204); exit; }

function responder($dados, $status = 200) { http_response_code($status); echo json_encode($dados, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES); exit; }
function falhar($status, $msg) { responder(['erro' => $msg], $status); }

if ($_SERVER['REQUEST_METHOD'] !== 'POST') falhar(405, 'Método não permitido');

$MAX = 15 * 1024 * 1024;
$corpo = file_get_contents('php://input', false, null, 0, $MAX + 1);
if ($corpo === false || strlen($corpo) > $MAX) falhar(413, 'Pedido demasiado grande');
$pedido = json_decode($corpo, true);
if (!is_array($pedido)) falhar(400, 'Pedido inválido');
$pedidoObj = json_decode($corpo); // mantém {} como objeto ao voltar a gravar
$acao = (string)($pedido['acao'] ?? '');

$BASE = getenv('CARLOSIFY_DADOS') ?: (__DIR__ . '/dados');
if (!is_dir($BASE) && !@mkdir($BASE, 0750, true)) falhar(500, 'Sem pasta de dados');
if (!file_exists($BASE . '/.htaccess')) @file_put_contents($BASE . '/.htaccess', "Require all denied\nDeny from all\n");
foreach (['contas', 'limites'] as $d) if (!is_dir("$BASE/$d")) @mkdir("$BASE/$d", 0750, true);

function escrever($ficheiro, $conteudo) {
    $tmp = $ficheiro . '.' . bin2hex(random_bytes(4)) . '.tmp';
    if (@file_put_contents($tmp, $conteudo, LOCK_EX) === false || !@rename($tmp, $ficheiro)) { @unlink($tmp); falhar(500, 'Não foi possível guardar'); }
}
function lerJson($ficheiro) { $t = @file_get_contents($ficheiro); return $t === false ? null : json_decode($t, true); }
function normalizarNome($u) { return mb_strtolower(trim((string)$u), 'UTF-8'); }
function pastaConta($nome) { global $BASE; return "$BASE/contas/" . hash('sha256', 'carlosify|' . $nome); }

/* Limite de tentativas falhadas por IP (contra adivinhar senhas) */
function ficheiroLimite() { global $BASE; return "$BASE/limites/" . hash('sha256', $_SERVER['REMOTE_ADDR'] ?? '') . '.json'; }
function verificarLimite() {
    $l = lerJson(ficheiroLimite());
    if ($l && ($l['n'] ?? 0) >= 10 && time() - ($l['desde'] ?? 0) < 900) falhar(429, 'Demasiadas tentativas. Espera 15 minutos.');
}
function registarFalha() {
    $f = ficheiroLimite(); $l = lerJson($f);
    if (!$l || time() - ($l['desde'] ?? 0) >= 900) $l = ['n' => 0, 'desde' => time()];
    $l['n']++;
    @file_put_contents($f, json_encode($l), LOCK_EX);
    usleep(400000);
}

function novoToken($pasta, &$conta) {
    $token = bin2hex(random_bytes(32));
    $conta['tokens'] = array_slice(array_values(array_filter($conta['tokens'] ?? [], fn($t) => time() - ($t['usado'] ?? 0) < 400 * 86400)), -19);
    $conta['tokens'][] = ['h' => hash('sha256', $token), 'criado' => time(), 'usado' => time()];
    escrever("$pasta/conta.json", json_encode($conta, JSON_UNESCAPED_UNICODE));
    return $token;
}

/* Lê o token: {"token":"<nome>:<segredo>"} */
function autenticar($pedido) {
    $t = (string)($pedido['token'] ?? '');
    $p = strrpos($t, ':');
    if ($p === false) falhar(401, 'Sessão inválida');
    $nome = normalizarNome(substr($t, 0, $p)); $segredo = substr($t, $p + 1);
    $pasta = pastaConta($nome);
    $conta = lerJson("$pasta/conta.json");
    if (!$conta) falhar(401, 'Sessão inválida');
    $h = hash('sha256', $segredo);
    foreach ($conta['tokens'] ?? [] as $i => $tk) {
        if (hash_equals($tk['h'], $h)) {
            if (time() - ($tk['usado'] ?? 0) > 86400) {
                $conta['tokens'][$i]['usado'] = time();
                escrever("$pasta/conta.json", json_encode($conta, JSON_UNESCAPED_UNICODE));
            }
            return [$pasta, $conta, $i];
        }
    }
    falhar(401, 'Sessão inválida');
}

switch ($acao) {
case 'ping':
    responder(['ok' => true, 'api' => 1]);

case 'registar':
case 'entrar':
    verificarLimite();
    $nome = normalizarNome($pedido['utilizador'] ?? '');
    $senha = (string)($pedido['senha'] ?? '');
    if (!preg_match('/^[\p{L}\p{N}._@-]{3,40}$/u', $nome)) falhar(400, 'O nome de utilizador deve ter 3 a 40 letras, números ou . _ @ -');
    $pasta = pastaConta($nome);
    $conta = lerJson("$pasta/conta.json");
    if ($acao === 'registar') {
        if (mb_strlen($senha) < 6) falhar(400, 'A senha precisa de pelo menos 6 caracteres.');
        if ($conta) { registarFalha(); falhar(409, 'Esse nome de utilizador já existe. Escolhe outro ou entra com a tua senha.'); }
        if (!is_dir($pasta) && !@mkdir("$pasta/historico", 0750, true)) falhar(500, 'Não foi possível criar a conta');
        $conta = ['utilizador' => $nome, 'senha' => password_hash($senha, PASSWORD_DEFAULT), 'criada' => time(), 'tokens' => []];
    } else {
        if (!$conta || !password_verify($senha, $conta['senha'])) { registarFalha(); falhar(401, 'Utilizador ou senha errados.'); }
        if (password_needs_rehash($conta['senha'], PASSWORD_DEFAULT)) $conta['senha'] = password_hash($senha, PASSWORD_DEFAULT);
    }
    $token = novoToken($pasta, $conta);
    responder(['token' => $nome . ':' . $token, 'utilizador' => $nome]);

case 'sair':
    [$pasta, $conta, $i] = autenticar($pedido);
    array_splice($conta['tokens'], $i, 1);
    escrever("$pasta/conta.json", json_encode($conta, JSON_UNESCAPED_UNICODE));
    responder(['ok' => true]);

case 'ler':
    [$pasta] = autenticar($pedido);
    $meta = lerJson("$pasta/meta.json") ?: ['rev' => 0];
    $txt = is_file("$pasta/dados.json") ? file_get_contents("$pasta/dados.json") : 'null';
    echo '{"rev":' . (int)$meta['rev'] . ',"dados":' . $txt . '}';
    exit;

case 'guardar':
    [$pasta] = autenticar($pedido);
    $dados = $pedido['dados'] ?? null;
    if (!is_array($dados) || !isset($dados['subs']) || !is_array($dados['subs'])) falhar(400, 'Dados inválidos');
    $lock = fopen("$pasta/.lock", 'c');
    flock($lock, LOCK_EX);
    $meta = lerJson("$pasta/meta.json") ?: ['rev' => 0];
    $rev = (int)$meta['rev'];
    $atualTxt = is_file("$pasta/dados.json") ? file_get_contents("$pasta/dados.json") : 'null';
    $atual = json_decode($atualTxt, true);
    if ((int)($pedido['rev'] ?? -1) !== $rev) {
        http_response_code(409);
        echo '{"conflito":true,"rev":' . $rev . ',"dados":' . $atualTxt . '}';
        exit;
    }
    // Proteção: nunca trocar uma lista com subscrições por uma vazia, a não ser que o utilizador as tenha removido
    if ($atual && count($atual['subs'] ?? []) > 0 && count($dados['subs']) === 0 && empty($pedido['permitirVazio'])) {
        falhar(422, 'Recusado: a gravação apagava todas as subscrições.');
    }
    $json = json_encode($pedidoObj->dados, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    escrever("$pasta/dados.json", $json);
    $rev++;
    escrever("$pasta/meta.json", json_encode(['rev' => $rev, 'em' => time(), 'subs' => count($dados['subs'])]));
    // Histórico: uma cópia por hora, guarda as últimas 400 (cerca de 2 semanas e meia de uso contínuo)
    $hist = "$pasta/historico";
    if (!is_dir($hist)) @mkdir($hist, 0750, true);
    @file_put_contents("$hist/" . gmdate('Y-m-d\TH') . '.json', $json, LOCK_EX);
    $todos = glob("$hist/*.json"); sort($todos);
    foreach (array_slice($todos, 0, max(0, count($todos) - 400)) as $velho) @unlink($velho);
    flock($lock, LOCK_UN);
    responder(['rev' => $rev]);

default:
    falhar(400, 'Ação desconhecida');
}
