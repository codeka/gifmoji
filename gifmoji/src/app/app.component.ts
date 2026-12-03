import { isPlatformBrowser } from '@angular/common';
import { Component, Inject, PLATFORM_ID } from '@angular/core';
import { RouterLink, RouterOutlet } from '@angular/router';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, RouterLink],
  templateUrl: './app.component.html',
  styleUrl: './app.component.css'
})
export class AppComponent {
  title = 'Gifmoji';
  darkMode = false;
  readonly currentYear = new Date().getFullYear();

  constructor(@Inject(PLATFORM_ID) private platformId: object) {}

  toggleDarkMode() {
    this.darkMode = !this.darkMode;
    this.applyDarkMode();
    if (!isPlatformBrowser(this.platformId)) return;
    try {
      localStorage.setItem('gifmoji-theme', this.darkMode ? 'dark' : 'light');
    } catch {
      // ignore storage errors in restricted environments
    }
  }

  ngOnInit() {
    if (!isPlatformBrowser(this.platformId)) return;
    try {
      const saved = localStorage.getItem('gifmoji-theme');
      if (saved === 'dark') {
        this.darkMode = true;
      } else if (saved === 'light') {
        this.darkMode = false;
      } else if (window.matchMedia?.('(prefers-color-scheme: dark)').matches) {
        this.darkMode = true;
      }
    } catch {
      // ignore storage/matchMedia errors
    }
    this.applyDarkMode();
  }

  private applyDarkMode() {
    if (!isPlatformBrowser(this.platformId)) return;
    if (this.darkMode) {
      document.body.classList.add('dark-mode');
    } else {
      document.body.classList.remove('dark-mode');
    }
  }
}
