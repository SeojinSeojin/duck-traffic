/**
 * Shared HUD shell: title, stat chips, sound/motion/help/restart buttons, modal cards and toasts.
 * All controls are real <button>s so they work with mouse, touch and keyboard.
 */
import { audio } from './audio';
import { Store } from './storage';

const ICONS = {
  soundOn: '<svg viewBox="0 0 24 24"><path d="M4 9h4l5-4v14l-5-4H4z" fill="currentColor"/><path d="M16 8.5a5 5 0 0 1 0 7M18.5 6a8.5 8.5 0 0 1 0 12" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round"/></svg>',
  soundOff: '<svg viewBox="0 0 24 24"><path d="M4 9h4l5-4v14l-5-4H4z" fill="currentColor"/><path d="M16.5 9.5l5 5m0-5l-5 5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  restart: '<svg viewBox="0 0 24 24"><path d="M5 12a7 7 0 1 0 2.1-5" stroke="currentColor" stroke-width="2.4" fill="none" stroke-linecap="round"/><path d="M4 3.5v5h5" stroke="currentColor" stroke-width="2.4" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  motion: '<svg viewBox="0 0 24 24"><path d="M3 12c3-6 6-6 9 0s6 6 9 0" stroke="currentColor" stroke-width="2.2" fill="none" stroke-linecap="round"/></svg>',
  still: '<svg viewBox="0 0 24 24"><path d="M3 12h18" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>',
  help: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="2" fill="none"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.3-1 .8-1 1.5v.4" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round"/><circle cx="12" cy="17" r="1.2" fill="currentColor"/></svg>',
};

export interface CardButton { label: string; primary?: boolean; id?: string; onClick: () => void }

export class Shell {
  readonly root: HTMLElement;
  readonly store: Store;
  private stats = new Map<string, HTMLElement>();
  private overlay: HTMLElement;
  private toastEl: HTMLElement;
  private soundBtn: HTMLButtonElement;
  private motionBtn: HTMLButtonElement;
  reducedMotion: boolean;
  onRestart: () => void = () => {};
  onMotionChange: (reduced: boolean) => void = () => {};
  onHelp: () => void = () => {};
  readonly hint: HTMLElement;

  constructor(opts: { title: string; ns: string }) {
    this.store = new Store(opts.ns);
    const muted = this.store.get('muted', false);
    audio.setMuted(muted);
    this.reducedMotion = this.store.get('reducedMotion', window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false);

    this.root = document.getElementById('hud')!;
    this.root.innerHTML = `
      <header class="bar">
        <h1 class="title">${opts.title}</h1>
        <div class="stats" id="stats"></div>
        <div class="tools">
          <button class="icon" id="btn-help" aria-label="How to play" title="How to play">${ICONS.help}</button>
          <button class="icon" id="btn-motion" aria-label="Toggle reduced motion" title="Reduced motion"></button>
          <button class="icon" id="btn-sound" aria-label="Toggle sound" title="Sound"></button>
          <button class="icon" id="btn-restart" aria-label="Restart" title="Restart (R)">${ICONS.restart}</button>
        </div>
      </header>
      <div class="hint" id="hint" aria-live="polite"></div>
      <div class="toast" id="toast" aria-live="polite"></div>
      <div class="overlay hidden" id="overlay"><div class="card" role="dialog" aria-modal="true"></div></div>`;
    this.overlay = this.root.querySelector('#overlay')!;
    this.toastEl = this.root.querySelector('#toast')!;
    this.hint = this.root.querySelector('#hint')!;
    this.soundBtn = this.root.querySelector('#btn-sound')!;
    this.motionBtn = this.root.querySelector('#btn-motion')!;
    this.refreshButtons();
    this.soundBtn.onclick = () => {
      audio.unlock();
      audio.setMuted(!audio.muted);
      this.store.set('muted', audio.muted);
      this.refreshButtons();
      audio.click();
    };
    this.motionBtn.onclick = () => {
      this.reducedMotion = !this.reducedMotion;
      this.store.set('reducedMotion', this.reducedMotion);
      this.refreshButtons();
      this.onMotionChange(this.reducedMotion);
      this.toast(this.reducedMotion ? 'Reduced motion on' : 'Full motion on');
    };
    (this.root.querySelector('#btn-restart') as HTMLButtonElement).onclick = () => { audio.unlock(); audio.click(); this.onRestart(); };
    (this.root.querySelector('#btn-help') as HTMLButtonElement).onclick = () => { audio.unlock(); audio.click(); this.onHelp(); };
    // unlock audio on first interaction anywhere
    const unlock = () => { audio.unlock(); window.removeEventListener('pointerdown', unlock); window.removeEventListener('keydown', unlock); };
    window.addEventListener('pointerdown', unlock);
    window.addEventListener('keydown', unlock);
  }

  private refreshButtons(): void {
    this.soundBtn.innerHTML = audio.muted ? ICONS.soundOff : ICONS.soundOn;
    this.soundBtn.setAttribute('aria-pressed', String(!audio.muted));
    this.motionBtn.innerHTML = this.reducedMotion ? ICONS.still : ICONS.motion;
    this.motionBtn.setAttribute('aria-pressed', String(this.reducedMotion));
  }

  stat(id: string, label: string, value: string | number): void {
    let el = this.stats.get(id);
    if (!el) {
      el = document.createElement('div');
      el.className = 'stat';
      el.id = `stat-${id}`;
      el.innerHTML = `<span class="label">${label}</span><span class="value"></span>`;
      this.root.querySelector('#stats')!.appendChild(el);
      this.stats.set(id, el);
    }
    const v = el.querySelector('.value')!;
    const s = String(value);
    if (v.textContent !== s) {
      v.textContent = s;
      el.classList.remove('bump'); void el.offsetWidth; el.classList.add('bump');
    }
  }

  setHint(text: string): void { this.hint.textContent = text; this.hint.classList.toggle('show', !!text); }

  toast(text: string, ms = 1400): void {
    this.toastEl.textContent = text;
    this.toastEl.classList.add('show');
    window.clearTimeout((this.toastEl as unknown as { _t: number })._t);
    (this.toastEl as unknown as { _t: number })._t = window.setTimeout(() => this.toastEl.classList.remove('show'), ms);
  }

  get modalOpen(): boolean { return !this.overlay.classList.contains('hidden'); }

  card(html: string, buttons: CardButton[], cls = ''): void {
    const card = this.overlay.querySelector('.card')!;
    card.className = `card ${cls}`;
    card.innerHTML = `${html}<div class="buttons"></div>`;
    const row = card.querySelector('.buttons')!;
    buttons.forEach((b, i) => {
      const el = document.createElement('button');
      el.className = b.primary ? 'btn primary' : 'btn';
      el.textContent = b.label;
      if (b.id) el.id = b.id;
      el.onclick = () => { audio.unlock(); audio.click(); this.hide(); b.onClick(); };
      row.appendChild(el);
      if (i === 0) setTimeout(() => el.focus(), 30);
    });
    this.overlay.classList.remove('hidden');
  }

  hide(): void { this.overlay.classList.add('hidden'); }
}
