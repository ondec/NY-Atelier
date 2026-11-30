#!/usr/bin/env node
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { parseArgs } from 'node:util';
const root = fileURLToPath(new URL('../../', import.meta.url));
async function run() {
    const [command, ...args] = process.argv.slice(2);
    if (!['export', 'verify', 'export-back'].includes(command)) {
        throw Error();
    }
    const { values, positionals } = parseArgs({ args, options: Object.fromEntries(['help', 'check-artifacts', 'production', 'read-postgres', 'source-frozen', 'allow-remote', 'upload-r2', 'read-d1', 'target-frozen', 'download-r2', 'compare-apis', 'offline', 'apply-postgres', 'allow-local-http'].map(k => [k, { type: 'boolean' }]).concat(['input', 'out', 'bundle', 'environment', 'bucket', 'database', 'd1', 'capture', 'report', 'samples', 'laravel-url', 'worker-url', 'since'].map(k => [k, { type: 'string' }]))) });
    if (positionals.length) {
        throw Error();
    }
    if (values.help) {
        process.stdout.write(`Offline M13 ${command}: node scripts/migrate-to-d1/run.mjs ${command} [flags]\nexport --input <private source.json> --out <new directory> [--production]\nverify --bundle <directory> --d1 <private snapshot.json> --offline [--report <new private file>]\nexport-back --bundle <directory> --d1 <private snapshot.json> --since <manifest cutoverAt> --out <new SQL file>\nExplicit remote IO only: --allow-remote --environment staging|production, plus --read-postgres --source-frozen; or --read-d1 --target-frozen --database <id>; or --upload-r2 --bundle <directory> --bucket <name>.\nAPI gate: --compare-apis --laravel-url <origin> --worker-url <origin> [--samples 20].\nRollback remote R2 reads: --download-r2 --bucket <name>. PostgreSQL application: --apply-postgres --target-frozen.\nCredentials come only from the environment/private PG settings. No default connection. See README.md before a rehearsal.\n`);
        return;
    }
    if (['read-postgres', 'read-d1', 'upload-r2', 'download-r2', 'compare-apis', 'apply-postgres'].some(k => values[k]) && (!values['allow-remote'] || !['staging', 'production'].includes(values.environment))) {
        throw Error();
    }
    const require = createRequire(join(root, 'apps/edge-api/package.json')), { build } = require('esbuild'), base = join(root, 'apps/edge-api/.wrangler');
    await mkdir(base, { recursive: true });
    const temp = await mkdtemp(join(base, 'm13-run-'));
    try {
        const output = join(temp, 'entry.mjs');
        await build({ entryPoints: [join(root, 'scripts/migrate-to-d1', command + '.ts')], outfile: output, bundle: true, platform: 'node', format: 'esm', target: 'node22', logLevel: 'silent' });
        await (await import(pathToFileURL(output).href)).main(root, values);
        process.stdout.write(command === 'verify' && values.offline ? 'Offline database checks passed. The API cut-over gate was not run.\n' : 'M13 operation completed. Private artifacts were not printed.\n');
    }
    finally {
        await rm(temp, { recursive: true, force: true });
    }
}
run().catch(() => {
    process.stderr.write('M13 operation failed. Check flags, private inputs and the rehearsal README. Remote IO needs explicit flags. No private values were logged.\n');
    process.exitCode = 1;
});
