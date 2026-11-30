import { Component, HostListener } from '@angular/core';
import { Router } from '@angular/router';
import { prepareInputImage } from './utils/image-utils';

@Component({
  selector: 'app-start',
  templateUrl: './start.component.html',
  styleUrls: ['./start.component.css'],
})
export class StartComponent {
  isDragging = false;
  isProcessing = false;
  errorMessage = '';

  readonly effectHighlights = [
    'Spinify',
    'Intensify',
    'Petify',
    'Jamify',
    'Borderize',
    'Background Cleanify',
    'Meltify',
    'Lurkify',
    'Twirlify',
    'Kungfuize',
    'Old Man Yellify',
  ];

  constructor(private router: Router) {}

  onFileSelect() {
    if (this.isProcessing) return;

    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.onchange = (event) => {
      const files = (event.target as HTMLInputElement).files;
      if (files && files.length > 0) {
        this.handleFileUpload(files[0]);
      }
    };
    input.click();
  }

  onKeyDown(event: KeyboardEvent) {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      this.onFileSelect();
    }
  }

  onDragOver(event: DragEvent) {
    event.preventDefault();
    this.isDragging = true;
  }

  onDragLeave(event: DragEvent) {
    event.preventDefault();
    this.isDragging = false;
  }

  onDrop(event: DragEvent) {
    event.preventDefault();
    this.isDragging = false;
    if (this.isProcessing) return;

    const files = event.dataTransfer?.files;
    if (files && files.length > 0) {
      this.handleFileUpload(files[0]);
    }
  }

  @HostListener('window:paste', ['$event'])
  onPaste(event: ClipboardEvent) {
    if (this.isProcessing) return;

    const imageFile = this.extractClipboardImage(event.clipboardData);
    if (!imageFile) {
      if (event.clipboardData && (event.clipboardData.items.length > 0 || event.clipboardData.files.length > 0)) {
        this.errorMessage = 'Clipboard does not contain an image. Copy an image or screenshot and press Ctrl+V.';
      }
      return;
    }

    event.preventDefault();
    void this.handleFileUpload(imageFile);
  }

  private extractClipboardImage(clipboardData: DataTransfer | null): File | null {
    if (!clipboardData) return null;

    if (clipboardData.items) {
      for (const item of Array.from(clipboardData.items)) {
        if (item.kind === 'file' && item.type.startsWith('image/')) {
          const file = item.getAsFile();
          if (file) {
            if (file.name) return file;
            const ext = item.type.split('/')[1]?.replace('jpeg', 'jpg') || 'png';
            return new File([file], `pasted-image.${ext}`, { type: file.type });
          }
        }
      }
    }

    if (clipboardData.files) {
      for (const file of Array.from(clipboardData.files)) {
        if (file.type.startsWith('image/')) {
          return file;
        }
      }
    }

    return null;
  }

  async trySampleImage() {
    if (this.isProcessing) return;
    this.errorMessage = '';
    this.isProcessing = true;
    try {
      const response = await fetch('pinwheel.png');
      if (!response.ok) {
        throw new Error('Could not load sample image.');
      }
      const blob = await response.blob();
      const file = new File([blob], 'pinwheel.png', { type: blob.type || 'image/png' });
      const prepared = await prepareInputImage(file);
      await this.router.navigate(['/gifmojify'], { state: { image: prepared.file, preparedMeta: prepared } });
    } catch (err) {
      this.errorMessage = err instanceof Error ? err.message : 'Unable to load sample image.';
    } finally {
      this.isProcessing = false;
    }
  }

  private async handleFileUpload(file: File) {
    this.errorMessage = '';
    if (file.type && !file.type.startsWith('image/')) {
      this.errorMessage = 'Please select an image file (PNG, JPG, WebP, or GIF).';
      return;
    }

    this.isProcessing = true;
    try {
      const prepared = await prepareInputImage(file);
      await this.router.navigate(['/gifmojify'], { state: { image: prepared.file, preparedMeta: prepared } });
    } catch (err) {
      this.errorMessage = err instanceof Error ? err.message : 'Unable to process the selected image.';
    } finally {
      this.isProcessing = false;
    }
  }
}
