// The portal Worker: hero uploads stream to R2 here, everything else is the OpenNext build of the Next.js app.
// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-ignore -- written by `npm run cf:build`; absent until then.
import openNext from './.open-next/worker.js';
import { heroUpload, isHeroUpload, type HeroUploadEnv } from './src/lib/hero-upload';

const worker = {
  async fetch(request: Request, env: HeroUploadEnv, ctx: unknown): Promise<Response> {
    if (isHeroUpload(request)) return heroUpload(request, env);
    return openNext.fetch(request, env, ctx);
  },
};

export default worker;
