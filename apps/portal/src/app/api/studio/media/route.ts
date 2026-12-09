import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { canManageCatalogue, studioSameOrigin } from '@/lib/studio-access';
import { onCloudflare } from '@/lib/api-fetch';
import { DAMAGED_IMAGE, HERO_TYPES, HeroMediaError, heroMime, imageStructureOk, mediaFolder } from '../../../../../../../packages/shared/hero-media';
export const runtime = 'nodejs';
const headers = { 'Cache-Control': 'no-store', 'Vary': 'Cookie' };
export async function POST(request: Request) {
    if (!await canManageCatalogue(request) || !studioSameOrigin(request)) {
        return Response.json({ message: 'Manage the catalogue in NY Office.' }, { status: 403, headers });
    }
    try {
        // On Cloudflare worker.ts answers this before Next (src/lib/hero-upload.ts); there is no disk here.
        if (onCloudflare()) {
            throw new HeroMediaError(503, 'Media storage is unavailable. Try again.');
        }
        // Ordinary local Next.js development keeps the existing public/uploads/<folder> disk path.
        const target = mediaFolder(new URL(request.url).searchParams.get('folder'));
        if (!target) {
            throw new HeroMediaError(422, 'Choose where the upload belongs.');
        }
        let file: File;
        if (request.headers.get('content-type')?.startsWith('multipart/form-data')) {
            const value = (await request.formData().catch(() => null))?.get('file');
            if (!(value instanceof File)) {
                throw new HeroMediaError(422, 'Choose a file to upload.');
            }
            file = value;
        }
        else {
            const mime = (request.headers.get('content-type') ?? '').split(';')[0], kind = HERO_TYPES[mime], length = Number(request.headers.get('content-length'));
            if (!kind || !Number.isSafeInteger(length) || length < 1 || length > kind.limit) {
                throw new HeroMediaError(422, 'Choose a supported photo or video within the upload limit.');
            }
            const bytes = await request.arrayBuffer();
            if (bytes.byteLength !== length) {
                throw new HeroMediaError(422, 'The uploaded file size changed.');
            }
            file = new File([bytes], 'upload', { type: mime });
        }
        const mime = heroMime(new Uint8Array(await file.slice(0, 64).arrayBuffer())), kind = mime ? HERO_TYPES[mime] : undefined;
        if (!kind || mime !== file.type || target === 'catalogue' && mime.startsWith('video/')) {
            throw new HeroMediaError(422, target === 'catalogue' ? 'Choose a JPG, PNG or WebP photo.' : 'Choose a JPG, PNG or WebP photo, or an MP4 or WebM video.');
        }
        if (file.size > kind.limit) {
            throw new HeroMediaError(422, file.type.startsWith('video/') ? 'Videos can be up to 100 MB.' : 'Photos can be up to 15 MB.');
        }
        const bytes = new Uint8Array(await file.arrayBuffer());
        if (mime.startsWith('image/') && !imageStructureOk(bytes, mime)) {
            throw new HeroMediaError(422, DAMAGED_IMAGE);
        }
        const folder = path.join(process.cwd(), 'public', 'uploads', target), name = randomUUID() + '.' + kind.extension;
        await mkdir(folder, { recursive: true });
        await writeFile(path.join(folder, name), Buffer.from(bytes), { flag: 'wx' });
        return Response.json({ path: '/uploads/' + target + '/' + name }, { headers });
    }
    catch (error) {
        return Response.json({ message: error instanceof HeroMediaError ? error.message : 'Media storage is unavailable. Try again.' }, { status: error instanceof HeroMediaError ? error.status : 503, headers });
    }
}
