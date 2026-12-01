<?php
// Carlosify — proxy para alojamentos com PHP (lê o Apple Podcasts e feeds RSS sem bloqueios de CORS).
//   proxy.php?ping=1          -> {"carlosify":true}
//   proxy.php?url=https://... -> conteúdo do endereço
header('Access-Control-Allow-Origin: *');
header('Cache-Control: no-store');

if (isset($_GET['ping'])) {
    header('Content-Type: application/json');
    echo '{"carlosify":true}';
    exit;
}

$url = isset($_GET['url']) ? trim($_GET['url']) : '';
$parts = parse_url($url);
if (!$parts || !in_array(strtolower($parts['scheme'] ?? ''), ['http', 'https'], true) || empty($parts['host'])) {
    http_response_code(400); header('Content-Type: text/plain; charset=utf-8'); echo 'Endereço inválido'; exit;
}
$host = strtolower($parts['host']);
$ips = gethostbynamel($host) ?: [];
foreach ($ips as $ip) {
    if (!filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE)) {
        http_response_code(400); header('Content-Type: text/plain; charset=utf-8'); echo 'Endereço não permitido'; exit;
    }
}

$max = 20 * 1024 * 1024;
$ch = curl_init($url);
$body = '';
curl_setopt_array($ch, [
    CURLOPT_FOLLOWLOCATION => true,
    CURLOPT_MAXREDIRS => 5,
    CURLOPT_PROTOCOLS => CURLPROTO_HTTP | CURLPROTO_HTTPS,
    CURLOPT_REDIR_PROTOCOLS => CURLPROTO_HTTP | CURLPROTO_HTTPS,
    CURLOPT_CONNECTTIMEOUT => 10,
    CURLOPT_TIMEOUT => 25,
    CURLOPT_ENCODING => '',
    CURLOPT_USERAGENT => 'Carlosify/1.0 (podcast app)',
    CURLOPT_HTTPHEADER => ['Accept: application/rss+xml, application/xml, text/xml, application/json, */*'],
    CURLOPT_WRITEFUNCTION => function ($ch, $chunk) use (&$body, $max) {
        $body .= $chunk;
        return strlen($body) > $max ? 0 : strlen($chunk);
    },
]);
$ok = curl_exec($ch);
$status = curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
$type = curl_getinfo($ch, CURLINFO_CONTENT_TYPE);
curl_close($ch);

if ($ok === false && strlen($body) <= $max) {
    http_response_code(502); header('Content-Type: text/plain; charset=utf-8'); echo 'Não foi possível contactar ' . $host; exit;
}
if (strlen($body) > $max) {
    http_response_code(413); header('Content-Type: text/plain; charset=utf-8'); echo 'Resposta demasiado grande'; exit;
}
http_response_code($status ?: 200);
header('Content-Type: ' . ($type ?: 'application/octet-stream'));
echo $body;
