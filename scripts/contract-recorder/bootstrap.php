<?php

namespace NyAtelier\Contracts {
    if (getenv('APP_ENV') !== 'testing' || getenv('NY_RECORD_CONTRACTS') !== '1' || getenv('DB_CONNECTION') !== 'sqlite' || getenv('DB_DATABASE') !== ':memory:') {
        throw new \RuntimeException('Contract recording requires explicit testing mode and an isolated in-memory database.');
    }
    $api = dirname(__DIR__, 2).'/apps/api';
    putenv('APP_DEBUG=false');
    $_ENV['APP_DEBUG'] = $_SERVER['APP_DEBUG'] = 'false';
    require $api.'/vendor/autoload.php';
    require __DIR__.'/scrub.php';

    // Load the existing base test under a second name, then wrap it without editing apps/api.
    // The original file has no __FILE__/__DIR__ use; fail closed if that ever changes.
    $source = file_get_contents($api.'/tests/TestCase.php');
    if (str_contains($source, '__DIR__') || str_contains($source, '__FILE__')) {
        throw new \RuntimeException('Review the test-base wrapper after the Laravel TestCase change.');
    }
    $temporary = tempnam(sys_get_temp_dir(), 'ny-contract-test-');
    file_put_contents($temporary, str_replace('abstract class TestCase extends', 'abstract class RecorderBaseTestCase extends', $source));
    try {
        require $temporary;
    } finally {
        unlink($temporary);
    }

    final class Recorder
    {
        public function handle($request, \Closure $next)
        {
            return $next($request);
        }

        public function terminate($request, $response): void
        {
            if (! app()->environment('testing') || getenv('NY_RECORD_CONTRACTS') !== '1') {
                return;
            }
            $route = $request->route();
            if (! $route || ! str_starts_with($route->uri(), 'api/')) {
                return;
            }
            $requestBody = json_decode($request->getContent());
            $responseBody = json_decode($response->getContent());
            assertProductionBody($requestBody);
            assertProductionBody($responseBody);
            $pair = [
                'request' => ['method' => $request->method(), 'route' => '/'.$route->uri(), 'parameters' => scrub((object) $route->parameters()), 'query' => scrub((object) $request->query()), 'body' => scrub($requestBody)],
                'response' => ['status' => $response->getStatusCode(), 'body' => scrub($responseBody)],
            ];
            // No raw headers, URLs, binary bodies, uploaded files, cookies or tokens are recorded.
            $json = json_encode($pair, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR)."\n";
            $directory = getenv('NY_CONTRACT_OUTPUT');
            if (! $directory || ! is_dir($directory)) {
                throw new \RuntimeException('Contract output directory is missing.');
            }
            file_put_contents($directory.'/'.hash('sha256', $json).'.json', $json);
        }
    }
}

namespace Tests {
    abstract class TestCase extends RecorderBaseTestCase
    {
        public function createApplication()
        {
            $app = parent::createApplication();
            $app['config']->set('app.debug', false);
            if (! $app->environment('testing') || $app['config']->get('database.default') !== 'sqlite' || $app['config']->get('database.connections.sqlite.database') !== ':memory:') {
                throw new \RuntimeException('Refusing contract recording against a non-test database.');
            }
            $app->make(\Illuminate\Contracts\Http\Kernel::class)->pushMiddleware(\NyAtelier\Contracts\Recorder::class);
            if (getenv('NY_RECORD_COMMANDS') === '1') {
                $app->make(\Illuminate\Contracts\Console\Kernel::class)->rerouteSymfonyCommandEvents();
                $app['events']->listen(\Illuminate\Console\Events\CommandFinished::class, function ($event): void {
                    if (! in_array($event->command, ['staff:bootstrap-preview', 'staff:invite', 'staff:restore-preview-customers', 'customers:generate-test', 'catalogue:import-wordpress', 'catalogue:export-wordpress-transfer'], true)) {
                        return;
                    }
                    // Never inspect/capture console output: staff:invite prints a usable secret.
                    $record = ['kind' => 'command', 'command' => $event->command,
                        'arguments' => \NyAtelier\Contracts\scrub((object) $event->input->getArguments()),
                        'options' => \NyAtelier\Contracts\scrub((object) $event->input->getOptions()),
                        'exitCode' => $event->exitCode];
                    $json = json_encode($record, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR)."\n";
                    file_put_contents(getenv('NY_CONTRACT_OUTPUT').'/'.hash('sha256', $json).'.json', $json);
                });
            }


            return $app;
        }
    }
}
