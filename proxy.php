<?php
// Carlosify — proxy para alojamentos com PHP (lê o Apple Podcasts e feeds RSS sem bloqueios de CORS).
//   proxy.php?ping=1                  -> {"carlosify":true}
//   proxy.php?url=https://...         -> conteúdo do endereço (até 20 MB)
//   proxy.php?url=https://...&audio=1 -> ficheiro de áudio, enviado à medida que chega (para descarregar episódios)
// Só aceita pedidos feitos pela própria app (mesmo site ou um dos endereços abaixo), para não servir de
// proxy aberto a outros sites. Cada endereço (incluindo os redirecionamentos) é verificado: só endereços
// públicos, e o pedido vai para o IP verificado (evita trocas de DNS a meio).

$ORIGENS = ['https://carlosnunes-dev.github.io', 'https://apensarem.net', 'https://www.apensarem.net',
            'http://127.0.0.1:8765', 'http://localhost:8080', 'http://127.0.0.1:8080'];
$PORTAS = [80, 443, 8000, 8080, 8443];

header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');

function falhar($status, $msg) {
    http_response_code($status);
    header('Content-Type: text/plain; charset=utf-8');
    echo $msg;
    exit;
}

/* Quem pede: o navegador indica a origem (pedidos de outro site) ou Sec-Fetch-Site (pedidos do mesmo site) */
$origem = $_SERVER['HTTP_ORIGIN'] ?? '';
$site = $_SERVER['HTTP_SEC_FETCH_SITE'] ?? '';
$referer = $_SERVER['HTTP_REFERER'] ?? '';
$permitido = false;
if ($origem !== '') {
    $permitido = in_array($origem, $ORIGENS, true);
    if ($permitido) { header('Access-Control-Allow-Origin: ' . $origem); header('Vary: Origin'); }
} elseif ($site === 'same-origin') {
    $permitido = true;
} else {
    foreach ($ORIGENS as $o) if (strpos($referer, $o . '/') === 0) $permitido = true;
}

if (isset($_GET['ping'])) {
    header('Content-Type: application/json');
    echo '{"carlosify":true}';
    exit;
}
if (!$permitido) falhar(403, 'Este proxy só serve a app Carlosify.');

/* Endereço público? Devolve o IP a usar, ou falha. */
function ipPublico($ip) {
    return filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE) !== false
        && !preg_match('/^(100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|0\.|::ffff:)/i', $ip); // CGNAT e IPv4 dentro de IPv6
}
function verificar($url) {
    global $PORTAS;
    $p = parse_url($url);
    if (!$p || !in_array(strtolower($p['scheme'] ?? ''), ['http', 'https'], true) || empty($p['host']) || isset($p['user'])) falhar(400, 'Endereço inválido');
    $scheme = strtolower($p['scheme']);
    $porta = (int)($p['port'] ?? ($scheme === 'https' ? 443 : 80));
    if (!in_array($porta, $PORTAS, true)) falhar(400, 'Porta não permitida');
    $host = strtolower(trim($p['host'], '[]'));
    if (filter_var($host, FILTER_VALIDATE_IP)) {
        $ips = [$host];
    } else {
        $ips = gethostbynamel($host) ?: [];
        foreach (@dns_get_record($host, DNS_AAAA) ?: [] as $r) if (!empty($r['ipv6'])) $ips[] = $r['ipv6'];
    }
    if (!$ips) falhar(502, 'Não foi possível encontrar ' . $host);
    foreach ($ips as $ip) if (!ipPublico($ip)) falhar(400, 'Endereço não permitido');
    $ip = $ips[0];
    return [$host, $porta, strpos($ip, ':') !== false ? '[' . $ip . ']' : $ip];
}

function urlAbsoluto($base, $rel) {
    if (preg_match('#^https?://#i', $rel)) return $rel;
    $b = parse_url($base);
    $raiz = $b['scheme'] . '://' . $b['host'] . (isset($b['port']) ? ':' . $b['port'] : '');
    if (strpos($rel, '//') === 0) return $b['scheme'] . ':' . $rel;
    if (strpos($rel, '/') === 0) return $raiz . $rel;
    return $raiz . preg_replace('#/[^/]*$#', '/', $b['path'] ?? '/') . $rel;
}

$url = isset($_GET['url']) ? trim($_GET['url']) : '';
$audio = isset($_GET['audio']);
$max = 20 * 1024 * 1024;
if ($audio) @set_time_limit(0);

for ($salto = 0; $salto <= 5; $salto++) {
    [$host, $porta, $ip] = verificar($url);
    $estado = 0; $tipo = ''; $tamanho = ''; $destino = ''; $corpo = ''; $enviado = false; $grande = false;
    $ch = curl_init($url);
    curl_setopt_array($ch, [
        CURLOPT_FOLLOWLOCATION => false,           // os redirecionamentos são verificados um a um
        CURLOPT_RESOLVE => ["$host:$porta:$ip"],   // usa o IP verificado
        CURLOPT_PROTOCOLS => CURLPROTO_HTTP | CURLPROTO_HTTPS,
        CURLOPT_CONNECTTIMEOUT => 10,
        CURLOPT_TIMEOUT => $audio ? 0 : 25,
        CURLOPT_LOW_SPEED_LIMIT => 1, CURLOPT_LOW_SPEED_TIME => 30,
        CURLOPT_ENCODING => $audio ? null : '',
        CURLOPT_USERAGENT => 'Carlosify/1.0 (podcast app)',
        CURLOPT_HTTPHEADER => ['Accept: ' . ($audio ? 'audio/*, */*' : 'application/rss+xml, application/xml, text/xml, application/json, */*')],
        CURLOPT_HEADERFUNCTION => function ($ch, $linha) use (&$estado, &$tipo, &$tamanho, &$destino) {
            if (preg_match('#^HTTP/\S+\s+(\d+)#', $linha, $m)) { $estado = (int)$m[1]; $tipo = $tamanho = $destino = ''; }
            elseif (stripos($linha, 'content-type:') === 0) $tipo = trim(substr($linha, 13));
            elseif (stripos($linha, 'content-length:') === 0) $tamanho = trim(substr($linha, 15));
            elseif (stripos($linha, 'location:') === 0) $destino = trim(substr($linha, 9));
            return strlen($linha);
        },
        CURLOPT_WRITEFUNCTION => function ($ch, $bloco) use (&$estado, &$tipo, &$tamanho, &$corpo, &$enviado, &$grande, $audio, $max) {
            if ($estado >= 300 && $estado < 400) return strlen($bloco); // corpo de um redirecionamento: ignora
            if (!$audio) {
                $corpo .= $bloco;
                if (strlen($corpo) > $max) { $grande = true; return 0; }
                return strlen($bloco);
            }
            if (!$enviado) {
                // só áudio/vídeo (ou binário genérico): não serve páginas de outros sites
                if ($estado !== 200 && $estado !== 206) { $grande = 'estado'; return 0; }
                if (!preg_match('#^(audio|video)/|^application/(octet-stream|ogg|mp4)|^binary/#i', $tipo)) { $grande = 'tipo'; return 0; }
                http_response_code($estado ?: 200);
                header('Content-Type: ' . ($tipo ?: 'application/octet-stream'));
                if ($tamanho !== '' && ctype_digit($tamanho)) header('Content-Length: ' . $tamanho);
                while (ob_get_level()) ob_end_flush();
                $enviado = true;
            }
            echo $bloco; flush();
            return strlen($bloco);
        },
    ]);
    $ok = curl_exec($ch);
    curl_close($ch);

    if ($estado >= 300 && $estado < 400 && $destino !== '') {
        $url = urlAbsoluto($url, $destino);
        continue;
    }
    if ($enviado) exit;
    if ($grande === 'tipo') falhar(415, 'O endereço não é um ficheiro de áudio');
    if ($grande === 'estado') falhar(502, 'O servidor do podcast respondeu com o erro ' . $estado);
    if ($grande) falhar(413, 'Resposta demasiado grande');
    if ($ok === false) falhar(502, 'Não foi possível contactar ' . $host);
    http_response_code($estado ?: 200);
    header('Content-Type: ' . ($tipo ?: 'application/octet-stream'));
    echo $corpo;
    exit;
}
falhar(508, 'Demasiados redirecionamentos');
