import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { GifmojifyComponent } from './gifmojify.component';
import { BackgroundCleanify } from './actions/background-cleanify';

describe('GifmojifyComponent', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [GifmojifyComponent],
      providers: [provideRouter([])],
    }).compileComponents();
  });

  it('disables autoDetect when backgroundColor is manually changed', () => {
    const fixture = TestBed.createComponent(GifmojifyComponent);
    const component = fixture.componentInstance;

    component.selectedStyle = 'background-cleanify';
    component.currentStyle = 'background-cleanify';
    const bgAction = new BackgroundCleanify();
    bgAction.detectedColorHex = '#FFFFFF';
    component.action = bgAction;

    expect(bgAction.settings.get('autoDetect')?.value).toBeTrue();

    bgAction.settings.get('backgroundColor')!.value = '#123456';
    component.onSettingChange('backgroundColor');

    expect(bgAction.settings.get('autoDetect')?.value).toBeFalse();
    expect(bgAction.detectedColorHex).toBeNull();
  });

  it('provides non-empty descriptions for every effect and every setting', () => {
    const fixture = TestBed.createComponent(GifmojifyComponent);
    const component = fixture.componentInstance;

    for (const style of component.styles) {
      const action = (component as any).createAction(style);
      expect(action).withContext(`action for ${style}`).toBeTruthy();
      expect(action.description.trim().length)
        .withContext(`description for ${style}`)
        .toBeGreaterThan(0);

      for (const [key, setting] of action.settings.entries()) {
        expect(setting.description.trim().length)
          .withContext(`setting description for ${style}.${key}`)
          .toBeGreaterThan(0);
      }
    }
  });
});
