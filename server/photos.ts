import { createHash, randomUUID } from 'node:crypto';
import { access, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { photoName } from '../shared/garden.ts';

export const MAX_PHOTO_BYTES = 5 * 1024 * 1024;

const JPEG_START = Buffer.from([0xff, 0xd8, 0xff]);

export function isJpeg(bytes: Buffer): boolean {
  return bytes.subarray(0, JPEG_START.length).equals(JPEG_START);
}

// Gives the name of the photo, which is the same for the same bytes.
export async function keepPhoto(folder: string, bytes: Buffer): Promise<string> {
  const name = `${createHash('sha256').update(bytes).digest('hex')}.jpg`;
  const file = join(folder, name);
  await mkdir(folder, { recursive: true, mode: 0o700 });
  if (await isThere(file)) {
    return name;
  }
  // A name of its own for each try, because the same photo may be on its way twice.
  const unfinished = `${file}.unfinished-${randomUUID()}`;
  try {
    // Flushed, because after a power cut the name could stand for nothing, and nobody would write the
    // photo again.
    await writeFile(unfinished, bytes, { flag: 'wx', mode: 0o600, flush: true });
    await rename(unfinished, file);
  } catch (error) {
    await rm(unfinished, { force: true });
    throw error;
  }
  return name;
}

// Null for a name that no photo can have, which never reaches the disk, and for one that is not there.
export async function readPhoto(folder: string, name: string): Promise<Buffer | null> {
  if (!photoName.safeParse(name).success) {
    return null;
  }
  try {
    return await readFile(join(folder, name));
  } catch (error) {
    if (isMissing(error)) {
      return null;
    }
    throw error;
  }
}

async function isThere(file: string): Promise<boolean> {
  try {
    await access(file);
    return true;
  } catch (error) {
    if (isMissing(error)) {
      return false;
    }
    throw error;
  }
}

const isMissing = (error: unknown): boolean => (error as NodeJS.ErrnoException).code === 'ENOENT';
