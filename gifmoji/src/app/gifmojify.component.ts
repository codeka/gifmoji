import { Component, Input, ChangeDetectorRef } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { CommonModule, KeyValue } from '@angular/common';
import { FormsModule } from '@angular/forms';

import { BaseAction } from './actions/base-action';
import { Spinify } from './actions/spinify';
import { Intensify } from './actions/intensify';
import { Borderize } from './actions/borderize';
import { Petify } from './actions/petify';
import { Jamify } from './actions/jamify';
import { OldManYellify } from './actions/old-man-yellify';
import { Lurkify } from './actions/lurkify';
import { Twirlify } from './actions/twirlify';
import { Karatefy } from './actions/karatefy';
import { Meltify } from './actions/meltify';
import { ActionSetting } from './actions/action-setting';
import {
  buildDownloadFilename,
  PreparedImage,
  prepareInputImage,
} from './utils/image-utils';

interface StyleOption {
  id: string;
  label: string;
}

@Component({
  selector: 'app-gifmojify',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink],
  templateUrl: './gifmojify.component.html',
  styleUrls: ['./gifmojify.component.css'],
})
export class GifmojifyComponent {
  @Input() image: File | null = null;

  action: BaseAction | null = null;

  readonly styleOptions: StyleOption[] = [
    { id: 'intensify', label: 'Intensify' },
    { id: 'spinify', label: 'Spinify' },
    { id: 'petify', label: 'Petify' },
    { id: 'jamify', label: 'Jamify' },
    { id: 'borderize', label: 'Borderize' },
    { id: 'meltify', label: 'Meltify' },
    { id: 'lurkify', label: 'Lurkify' },
    { id: 'twirlify', label: 'Twirlify' },
    { id: 'kungfuize', label: 'Kungfuize' },
    { id: 'old-man-yellify', label: 'Old Man Yellify' },
  ];

  styles = this.styleOptions.map((option) => option.id);
  selectedStyle = 'intensify';
  currentStyle = '';
  renderedStyle = '';

  // Cache the object URL so it doesn't change on every CD cycle.
  imageUrl = '';
  gifUrl = '';
  private gifObjectUrl = '';
  private renderSeq = 0;

  isGenerating = false;
  isPreparingImage = false;
  errorMessage = '';
  preparedMeta: PreparedImage | null = null;

  readonly originalOrder = (
    _a: KeyValue<string, ActionSetting>,
    _b: KeyValue<string, ActionSetting>
  ): number => 0;

  constructor(private router: Router, private cdr: ChangeDetectorRef) {
    const navigation = this.router.getCurrentNavigation();
    const state = navigation?.extras.state as
      | { image?: File; preparedMeta?: PreparedImage }
      | undefined;

    if (state?.image) {
      if (state.preparedMeta) {
        this.applyPreparedImage(state.preparedMeta);
      } else {
        void this.loadAndPrepareFile(state.image);
      }
    }
  }

  get downloadFilename(): string {
    return buildDownloadFilename(
      this.image?.name,
      this.renderedStyle || this.currentStyle || this.selectedStyle
    );
  }

  selectStyle(styleId: string) {
    if (this.selectedStyle === styleId && this.gifUrl && !this.isGenerating) {
      return;
    }
    this.selectedStyle = styleId;
    this.refresh();
  }

  onReplaceImage() {
    if (this.isPreparingImage) return;
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.onchange = (event) => {
      const files = (event.target as HTMLInputElement).files;
      if (files && files.length > 0) {
        void this.loadAndPrepareFile(files[0]);
      }
    };
    input.click();
  }

  async loadAndPrepareFile(file: File) {
    this.errorMessage = '';
    if (file.type && !file.type.startsWith('image/')) {
      this.errorMessage = 'Please select an image file (PNG, JPG, WebP, or GIF).';
      return;
    }

    this.isPreparingImage = true;
    try {
      const prepared = await prepareInputImage(file);
      this.applyPreparedImage(prepared);
    } catch (err) {
      this.errorMessage =
        err instanceof Error ? err.message : 'Unable to process the selected image.';
    } finally {
      this.isPreparingImage = false;
      this.cdr.detectChanges();
    }
  }

  private applyPreparedImage(prepared: PreparedImage) {
    if (this.imageUrl) {
      try {
        URL.revokeObjectURL(this.imageUrl);
      } catch {
        // ignore revoke errors
      }
    }
    this.preparedMeta = prepared;
    this.image = prepared.file;
    this.imageUrl = URL.createObjectURL(prepared.file);
    this.refresh();
  }

  refresh() {
    if (!this.imageUrl) return;

    if (this.selectedStyle !== this.currentStyle) {
      this.action = this.createAction(this.selectedStyle);
      this.currentStyle = this.selectedStyle;
    }

    if (!this.action) return;

    const requestId = ++this.renderSeq;
    const styleAtRequest = this.currentStyle;
    this.isGenerating = true;
    this.errorMessage = '';

    this.action
      .execute(this.imageUrl)
      .then((result) => {
        if (requestId !== this.renderSeq) {
          try {
            URL.revokeObjectURL(result.url);
          } catch {
            // ignore revoke errors
          }
          return;
        }
        if (this.gifObjectUrl) {
          URL.revokeObjectURL(this.gifObjectUrl);
        }
        this.gifObjectUrl = result.url;
        this.gifUrl = this.gifObjectUrl;
        this.renderedStyle = styleAtRequest;
      })
      .catch((err) => {
        if (requestId === this.renderSeq) {
          this.errorMessage =
            err instanceof Error ? err.message : 'Failed to generate GIF.';
        }
      })
      .finally(() => {
        if (requestId === this.renderSeq) {
          this.isGenerating = false;
          this.cdr.detectChanges();
        }
      });
  }

  private createAction(style: string): BaseAction | null {
    switch (style) {
      case 'spinify':
        return new Spinify();
      case 'intensify':
        return new Intensify();
      case 'borderize':
        return new Borderize();
      case 'petify':
        return new Petify();
      case 'jamify':
        return new Jamify();
      case 'old-man-yellify':
        return new OldManYellify();
      case 'lurkify':
        return new Lurkify();
      case 'twirlify':
        return new Twirlify();
      case 'kungfuize':
        return new Karatefy();
      case 'meltify':
        return new Meltify();
      default:
        return null;
    }
  }

  ngOnDestroy(): void {
    this.renderSeq++;
    if (this.imageUrl) {
      try {
        URL.revokeObjectURL(this.imageUrl);
      } catch {
        // ignore revoke errors in environments that don't support it
      }
    }
    if (this.gifObjectUrl) {
      try {
        URL.revokeObjectURL(this.gifObjectUrl);
      } catch {
        // ignore revoke errors
      }
    }
  }
}
