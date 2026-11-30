export * from './wordpress';
export * from './staff';
export * from './customers';
export { OperationError } from './common';

import type { Env } from '../../env';
import { loadCatalogue } from '../studio/catalogue';
import { localOnly,OperationError } from './common';
export async function loadLocalCatalogue(env:Env){localOnly(env);const loaded=await loadCatalogue(env);if(!loaded)throw new OperationError('There is no local catalogue to export.');return loaded;}
