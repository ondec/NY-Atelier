import type { D1Migration } from '@cloudflare/vitest-pool-workers';
import type { Env as WorkerEnv } from '../src/env';

declare global {
  namespace Cloudflare {
    interface GlobalProps {
      mainModule: typeof import('../src/index');
      durableNamespaces: 'StockLedger';
    }
    interface Env extends WorkerEnv {
      TEST_MIGRATIONS: D1Migration[];
      LARAVEL_CUSTOMER_FIXTURE: {appKey:string;challengeId:string;code:string;linkToken:string;codeHash:string;linkHash:string;password:string;workerHash:string;nativeHash:string;passwordAccepted:boolean;credential:{publicKeyCredentialId:string;[key:string]:unknown};assertion:Record<string,unknown>;challenge:string;ceremonyId:string};
      LARAVEL_SANCTUM_FIXTURE: {
        appointment: { id: string; key: string; token: string };
        bearer: string;
        user: { id: number; staff_role: string; staff_active: boolean };
        token: { id: number; tokenable_type: string; tokenable_id: number; token: string; abilities: string[]; expires_at: string };
      };
    }
  }
}
