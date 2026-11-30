import { rollbackChanges, postgresRollbackSql, timestamp, fail } from './logic';
import { readBundle, readD1, downloadBackups, readJson, privateFile, applyPostgres, required, type Flags, type D1Snapshot } from './io';
export async function main(root: string, flags: Flags) {
    const bundle = await readBundle(required(flags, 'bundle'));
    if (timestamp(required(flags, 'since')) !== bundle.cutoverAt) {
        fail('Use the exact cut-over baseline timestamp.');
    }
    let current: D1Snapshot;
    if (flags['read-d1'] === true) {
        current = await readD1(flags);
        if (flags['download-r2'] === true) {
            await downloadBackups(root, current, flags);
        }
    }
    else {
        current = await readJson<D1Snapshot>(required(flags, 'd1'));
    }
    const delta = await rollbackChanges(bundle, current.tables, { ...bundle.objects, ...current.objects }, required(flags, 'since')), sql = postgresRollbackSql(bundle, delta), out = required(flags, 'out');
    await privateFile(out, sql);
    if (flags['apply-postgres'] === true) {
        await applyPostgres(out, flags);
    }
}
