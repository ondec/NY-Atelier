import { verifyTables, sampleOrders, compareOrders, fail } from './logic';
import { readBundle, readD1, readJson, privateFile, compareApis, required, type Flags, type D1Snapshot } from './io';
export async function main(_root: string, flags: Flags) {
    if (flags.offline === true && flags['compare-apis'] === true) {
        fail('Choose either offline checks or the API gate.');
    }
    if (flags.offline !== true && flags['compare-apis'] !== true) {
        fail('Choose --offline checks or explicit --compare-apis.');
    }
    const bundle = await readBundle(required(flags, 'bundle')), current = flags['read-d1'] === true ? await readD1(flags) : await readJson<D1Snapshot>(required(flags, 'd1'));
    if (flags.capture) {
        await privateFile(required(flags, 'capture'), JSON.stringify(current));
    }
    const tables = verifyTables(bundle.d1, current.tables);
    let apis;
    if (tables.ok && flags['compare-apis'] === true) {
        apis = await compareApis(sampleOrders(bundle.d1.orders, flags.samples === undefined ? 20 : Number(flags.samples)), flags, compareOrders);
    }
    const report = { mode: flags.offline === true ? 'offline (not a cut-over gate)' : 'database + both APIs', tables, apis };
    if (flags.report) {
        await privateFile(required(flags, 'report'), JSON.stringify(report, null, 2) + '\n');
    }
    if (!tables.ok || apis?.ok === false) {
        fail('Migration verification mismatch. Stop; do not cut over.');
    }
    if (flags['compare-apis'] === true && !apis?.sampled) {
        fail('No orders were available for the API verification gate.');
    }
}
