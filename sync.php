<?php
// Carlosify — cópia de segurança dos dados no servidor, protegida por um código pessoal.
//   sync.php?ping=1            -> {"sync":true}
//   GET  sync.php?code=XXXX    -> cópia guardada (404 se não existir)
//   POST sync.php?code=XXXX    -> guarda a cópia (corpo JSON)
// Os dados ficam em ./dados/<hash do código>.json; ./dados/.htaccess impede o acesso direto.
header('Cache-Control: no-store');
header('Content-Type: application/json; charset=utf-8');
$origem = $_SERVER['HTTP_ORIGIN'] ?? '';
if (in_array($origem, ['https://carlosnunes-dev.github.io', 'https://apensarem.net', 'https://www.apensarem.net'], true)) {
    header('Access-Control-Allow-Origin: ' . $origem);
    header('Vary: Origin');
}

function fail($status, $msg) { http_response_code($status); echo json_encode(['erro' => $msg]); exit; }

if (isset($_GET['ping'])) { echo '{"sync":true}'; exit; }

$code = isset($_GET['code']) ? trim($_GET['code']) : '';
if (mb_strlen($code) < 6 || mb_strlen($code) > 64) fail(400, 'Código inválido');

$dir = __DIR__ . '/dados';
if (!is_dir($dir)) {
    if (!@mkdir($dir, 0750, true)) fail(500, 'Sem pasta de dados');
}
if (!file_exists($dir . '/.htaccess')) {
    @file_put_contents($dir . '/.htaccess', "Require all denied\nDeny from all\n");
}
$file = $dir . '/' . hash('sha256', 'carlosify|' . $code) . '.json';

if ($_SERVER['REQUEST_METHOD'] === 'GET') {
    if (!is_file($file)) fail(404, 'Sem cópia');
    readfile($file);
    exit;
}

if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    $max = 10 * 1024 * 1024;
    $body = file_get_contents('php://input', false, null, 0, $max + 1);
    if ($body === false || strlen($body) === 0) fail(400, 'Corpo vazio');
    if (strlen($body) > $max) fail(413, 'Cópia demasiado grande');
    $data = json_decode($body, true);
    if (!is_array($data) || !isset($data['subs']) || !is_array($data['subs'])) fail(400, 'Dados inválidos');
    // Guarda também a cópia anterior, para recuperar um engano
    if (is_file($file)) @copy($file, $file . '.anterior');
    $tmp = $file . '.tmp';
    if (@file_put_contents($tmp, $body, LOCK_EX) === false || !@rename($tmp, $file)) fail(500, 'Não foi possível guardar');
    echo json_encode(['ok' => true, 'savedAt' => $data['savedAt'] ?? null]);
    exit;
}

fail(405, 'Método não permitido');
