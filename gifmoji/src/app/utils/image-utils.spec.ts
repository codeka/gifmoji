import { buildDownloadFilename, prepareInputImage } from './image-utils';

describe('image-utils', () => {
  describe('buildDownloadFilename', () => {
    it('appends -<style> and extension to the original base filename', () => {
      expect(buildDownloadFilename('cat.png', 'spinify')).toBe('cat-spinify.gif');
      expect(buildDownloadFilename('my.cool.emoji.webp', 'petify')).toBe('my.cool.emoji-petify.gif');
      expect(buildDownloadFilename('avatar', 'intensify')).toBe('avatar-intensify.gif');
      expect(buildDownloadFilename(undefined, 'meltify')).toBe('gifmoji-meltify.gif');
      expect(buildDownloadFilename('cat.jpg', 'background-cleanify', 'png')).toBe(
        'cat-background-cleanify.png'
      );
    });
  });

  describe('prepareInputImage', () => {
    async function createPngFile(width: number, height: number, name: string): Promise<File> {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = '#6366f1';
      ctx.fillRect(0, 0, width, height);

      const blob = await new Promise<Blob>((resolve) =>
        canvas.toBlob((b) => resolve(b!), 'image/png')
      );
      return new File([blob], name, { type: 'image/png' });
    }

    it('keeps images within 1024x1024 unchanged', async () => {
      const file = await createPngFile(256, 128, 'small.png');
      const result = await prepareInputImage(file);

      expect(result.wasResized).toBeFalse();
      expect(result.width).toBe(256);
      expect(result.height).toBe(128);
      expect(result.file).toBe(file);
    });

    it('resizes images larger than 1024x1024 proportionally', async () => {
      const file = await createPngFile(2048, 1024, 'wide.jpg');
      const result = await prepareInputImage(file);

      expect(result.wasResized).toBeTrue();
      expect(result.originalWidth).toBe(2048);
      expect(result.originalHeight).toBe(1024);
      expect(result.width).toBe(1024);
      expect(result.height).toBe(512);
      expect(result.file.name).toBe('wide.jpg');
    });
  });
});
