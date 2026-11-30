import { prepareMigration, d1Batches, type Source } from './logic';
import { readPostgres, readJson, readBundle, writeBundle, uploadBackups, required, type Flags } from './io';
export async function main(root: string, flags: Flags) {
    if (flags['check-artifacts'] === true) {
        await readBundle(required(flags, 'bundle'));
        return;
    }
    if (flags['upload-r2'] === true) {
        const dir = required(flags, 'bundle');
        await uploadBackups(root, dir, await readBundle(dir), flags);
        return;
    }
    const source = flags['read-postgres'] === true ? await readPostgres(flags) : await readJson<Source>(required(flags, 'input'));
    const bundle = prepareMigration(source, { production: flags.production === true });
    await writeBundle(required(flags, 'out'), bundle, d1Batches(bundle.d1, bundle.sequences));
}
