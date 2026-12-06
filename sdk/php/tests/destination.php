<?php
declare(strict_types=1);
require __DIR__ . '/../src/Client.php';
putenv('BABLEFY_DEPLOYMENT_MODE=self-hosted');
putenv('BABLEFY_URL');
try {
    new \Bablefy\Client(apiKey: 'lk_test');
    fwrite(STDERR, "Expected explicit destination error\n");
    exit(1);
} catch (InvalidArgumentException $e) {
    if (!str_contains($e->getMessage(), 'explicit destination')) { throw $e; }
    echo "Destination guard passed\n";
}
putenv('BABLEFY_DEPLOYMENT_MODE');
try {
    new \Bablefy\Client(apiKey: 'lk_test');
    fwrite(STDERR, "Expected explicit hosted profile error\n");
    exit(1);
} catch (InvalidArgumentException $e) {
    if (!str_contains($e->getMessage(), 'explicit destination')) { throw $e; }
}
putenv('BABLEFY_DEPLOYMENT_MODE=hosted');
new \Bablefy\Client(apiKey: 'lk_test');
echo "Hosted selection passed\n";
foreach (['http://remote.example', 'https://user:secret@example.com'] as $url) {
    try { new \Bablefy\Client(apiKey: 'lk_test', baseUrl: $url); fwrite(STDERR, "Expected unsafe URL rejection\n"); exit(1); }
    catch (InvalidArgumentException $e) { if (str_contains($e->getMessage(), 'secret')) { throw $e; } }
}
echo "Unsafe destination rejection passed\n";
