import { InjectionToken } from '@angular/core';

const LONGEST_SIDE_PX = 1600;
const QUALITY = 0.85;

export interface ShrunkPhoto {
  jpeg: Blob;
  // The same bytes as a `data:` address, because the policy of the site allows no `blob:` in a picture.
  src: string;
}

// Makes a photo anew as a JPEG with nothing of its metadata. Fails for a file that is no picture for
// this browser. Behind a token, because jsdom has no canvas.
export const SHRINK_PHOTO = new InjectionToken<(file: Blob) => Promise<ShrunkPhoto>>(
  'SHRINK_PHOTO',
  { providedIn: 'root', factory: () => shrinkPhoto },
);

async function shrinkPhoto(file: Blob): Promise<ShrunkPhoto> {
  // An `img` and not `createImageBitmap`, which not every browser turns upright as the metadata says.
  const picture = new Image();
  picture.src = await dataAddressOf(file);
  await picture.decode();
  const jpeg = await jpegOf(drawn(picture));
  return { jpeg, src: await dataAddressOf(jpeg) };
}

function drawn(picture: HTMLImageElement): HTMLCanvasElement {
  const { naturalWidth: width, naturalHeight: height } = picture;
  const scale = Math.min(1, LONGEST_SIDE_PX / Math.max(width, height));
  const canvas = document.createElement('canvas');
  // A very long and thin picture still has a width.
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext('2d');
  if (context === null) {
    throw new Error('The browser gives no canvas.');
  }
  // A JPEG has no transparency, which would come out black.
  context.fillStyle = 'white';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.imageSmoothingQuality = 'high';
  context.drawImage(picture, 0, 0, canvas.width, canvas.height);
  return canvas;
}

const jpegOf = (canvas: HTMLCanvasElement): Promise<Blob> =>
  new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob === null ? reject(new Error('The browser makes no JPEG.')) : resolve(blob)),
      'image/jpeg',
      QUALITY,
    );
  });

const dataAddressOf = (blob: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error ?? new Error('The photo cannot be read.'));
    reader.readAsDataURL(blob);
  });
