<?php
// Dependency-free tests: php tests/run.php
declare(strict_types=1);

require __DIR__ . '/../src/Client.php';

use Bablefy\BablefyException;
use Bablefy\Client;

$dir = sys_get_temp_dir() . '/bablefy-php-' . bin2hex(random_bytes(4));
mkdir($dir);
// A throwaway API (PHP's built-in server): it logs requests and replays the queued responses in queue.json.
file_put_contents("$dir/router.php", <<<'PHP'
<?php
$dir = __DIR__;
$log = json_decode(@file_get_contents("$dir/log.json") ?: '[]', true);
$log[] = ['method' => $_SERVER['REQUEST_METHOD'], 'uri' => $_SERVER['REQUEST_URI'], 'auth' => $_SERVER['HTTP_AUTHORIZATION'] ?? '', 'agent' => $_SERVER['HTTP_USER_AGENT'] ?? '', 'type' => $_SERVER['CONTENT_TYPE'] ?? '', 'body' => file_get_contents('php://input')];
file_put_contents("$dir/log.json", json_encode($log));
$queue = json_decode(@file_get_contents("$dir/queue.json") ?: '[]', true);
$r = array_shift($queue) ?? ['status' => 200, 'body' => new stdClass(), 'headers' => []];
file_put_contents("$dir/queue.json", json_encode($queue));
http_response_code($r['status']);
header('Content-Type: application/json');
foreach ($r['headers'] ?? [] as $k => $v) header("$k: $v");
echo json_encode($r['body']);
PHP);
$port = random_int(20000, 40000);
$proc = proc_open([PHP_BINARY, '-S', "127.0.0.1:$port", "$dir/router.php"], [1 => ['file', '/dev/null', 'w'], 2 => ['file', '/dev/null', 'w']], $pipes);
register_shutdown_function(static function () use ($proc, $dir) { proc_terminate($proc); array_map('unlink', glob("$dir/*")); rmdir($dir); });
for ($i = 0; $i < 50 && !@fsockopen('127.0.0.1', $port); $i++) usleep(100000);

$failures = 0;
function queue(string $dir, array $responses): void { file_put_contents("$dir/queue.json", json_encode($responses)); file_put_contents("$dir/log.json", '[]'); }
function requests(string $dir): array { return json_decode(file_get_contents("$dir/log.json"), true); }
function check(string $name, bool $ok): void { global $failures; echo ($ok ? 'ok   ' : 'FAIL ') . $name . "\n"; if (!$ok) $failures++; }
$client = new Client(apiKey: 'lk_test', baseUrl: "http://127.0.0.1:$port", maxRetries: 2);

putenv('BABLEFY_API_KEY');
try { new Client(); check('requires a key', false); } catch (InvalidArgumentException) { check('requires a key', true); }

queue($dir, [['status' => 200, 'body' => ['keys' => []]]]);
$client->listKeys('a/b c', ['environment' => 'staging', 'limit' => 5, 'skip' => null]);
$r = requests($dir)[0];
check('encodes path and query', $r['method'] === 'GET' && $r['uri'] === '/api/public/v1/projects/a%2Fb%20c/keys?environment=staging&limit=5');
check('sends the key', $r['auth'] === 'Bearer lk_test' && str_starts_with($r['agent'], 'bablefy-php/'));

queue($dir, []);
$client->exportFile('p1', ['locale' => 'es', 'all' => true]);
check('lowercases booleans', requests($dir)[0]['uri'] === '/api/public/v1/projects/p1/export?locale=es&all=true');

queue($dir, [['status' => 201, 'body' => ['id' => 'k1']]]);
$out = $client->importFile('p1', ['locale' => 'es', 'format' => 'json', 'filename' => 'es.json', 'text' => '{}', 'strategy' => null]);
$r = requests($dir)[0];
check('sends a JSON body without nulls', $out === ['id' => 'k1'] && $r['method'] === 'POST' && $r['type'] === 'application/json' && json_decode($r['body'], true) === ['locale' => 'es', 'format' => 'json', 'filename' => 'es.json', 'text' => '{}']);

queue($dir, [['status' => 400, 'body' => ['error' => 'Invalid request', 'details' => ['locale: required']]]]);
try { $client->preTranslate('p1'); check('raises on errors', false); } catch (BablefyException $e) {
    check('raises with status and details', $e->status === 400 && $e->details === ['locale: required'] && count(requests($dir)) === 1);
}

queue($dir, [['status' => 429, 'body' => ['error' => 'slow'], 'headers' => ['Retry-After' => '0']], ['status' => 503, 'body' => ['error' => 'x']], ['status' => 200, 'body' => ['projects' => []]]]);
check('retries rate limits and server errors on safe calls', $client->listProjects() === ['projects' => []] && count(requests($dir)) === 3);

queue($dir, [['status' => 500, 'body' => ['error' => 'boom']], ['status' => 200, 'body' => ['id' => 'x']]]);
try { $client->createKey('p1', ['name' => 'a']); check('does not retry a failed POST', false); } catch (BablefyException) {
    check('does not retry a failed POST', count(requests($dir)) === 1);
}

queue($dir, [['status' => 200, 'body' => ['keys' => [['name' => 'a'], ['name' => 'b']], 'next_cursor' => 'c1']], ['status' => 200, 'body' => ['keys' => [['name' => 'c']], 'next_cursor' => null]]]);
$names = array_map(static fn ($k) => $k['name'], iterator_to_array($client->iterKeys('p1', ['limit' => 2]), false));
check('iterKeys follows the cursor', $names === ['a', 'b', 'c'] && str_contains(requests($dir)[1]['uri'], 'cursor=c1'));

try { (new Client('k', 'http://127.0.0.1:1', 1.0, 0))->listProjects(); check('unreachable server', false); } catch (BablefyException $e) {
    check('unreachable server is an error with status 0', $e->status === 0);
}

exit($failures === 0 ? 0 : 1);
