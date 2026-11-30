import { expect,it } from 'vitest';
import contracts from '../fixtures/operations-contract-shapes.json';
it('records successful and failed operator command contracts without console output or private argument values',()=>{
 const statuses=new Set(contracts.map(c=>c.command+'|'+c.exitCode));
 for(const command of ['staff:bootstrap-preview','staff:restore-preview-customers','catalogue:import-wordpress','catalogue:export-wordpress-transfer'])for(const code of [0,1])expect(statuses.has(command+'|'+code)).toBe(true);
 const scan=(v:unknown)=>{if(typeof v==='string')expect(v).toBe('<redacted>');else if(v&&typeof v==='object')for(const value of Object.values(v))scan(value);};
 for(const c of contracts){expect(c).not.toHaveProperty('output');expect(c).not.toHaveProperty('stdout');scan(c.arguments);scan(c.options);}
});
