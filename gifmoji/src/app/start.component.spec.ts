import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { StartComponent } from './start.component';

describe('StartComponent', () => {
  let router: Router;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [StartComponent],
      providers: [provideRouter([])],
    }).compileComponents();
    router = TestBed.inject(Router);
  });

  async function createPngFile(name: string): Promise<File> {
    const canvas = document.createElement('canvas');
    canvas.width = 8;
    canvas.height = 8;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#ff0000';
    ctx.fillRect(0, 0, 8, 8);
    const blob = await new Promise<Blob>((resolve) =>
      canvas.toBlob((b) => resolve(b!), 'image/png')
    );
    return new File([blob], name, { type: 'image/png' });
  }

  it('handles Ctrl+V paste with an image in clipboardData', async () => {
    const fixture = TestBed.createComponent(StartComponent);
    const component = fixture.componentInstance;
    const navigateSpy = spyOn(router, 'navigate').and.resolveTo(true);

    const png = await createPngFile('clipboard.png');
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(png);

    const pasteEvent = new ClipboardEvent('paste', {
      clipboardData: dataTransfer,
      cancelable: true,
    });
    component.onPaste(pasteEvent);

    expect(pasteEvent.defaultPrevented).toBeTrue();
    await fixture.whenStable();
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(navigateSpy).toHaveBeenCalledWith(
      ['/gifmojify'],
      jasmine.objectContaining({
        state: jasmine.objectContaining({
          image: jasmine.any(File),
        }),
      })
    );
  });

  it('shows an error message when pasting non-image clipboard data', () => {
    const fixture = TestBed.createComponent(StartComponent);
    const component = fixture.componentInstance;

    const dataTransfer = new DataTransfer();
    dataTransfer.items.add('hello world', 'text/plain');

    const pasteEvent = new ClipboardEvent('paste', {
      clipboardData: dataTransfer,
      cancelable: true,
    });
    component.onPaste(pasteEvent);

    expect(component.errorMessage).toContain('Clipboard does not contain an image');
  });
});
