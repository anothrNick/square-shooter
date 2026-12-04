import { CHAT_MAX, QUICK_CHAT, type ChatLine } from '../net/protocol';

/** how long a line stays up in the feed while the chat box is closed (s) */
const LINE_LIFE = 10;
const KEEP = 40;
/** name colour per player number (matches the in-game name tags) */
const COLORS = ['#4dabf7', '#69db7c', '#ffa94d', '#f783ac'];

/**
 * Co-op chat: a feed bottom-left and a text box that opens with Enter (or the 💬 button on touch).
 * Plain DOM over the canvas, so typing works with every keyboard, including phones'. Lines are
 * set as text, never HTML.
 */
export class Chat {
  private root = document.createElement('div');
  private feed = document.createElement('div');
  private bar = document.createElement('form');
  private input = document.createElement('input');
  private quick = document.createElement('div');
  private toggle = document.createElement('button');
  private lines: { el: HTMLDivElement; at: number }[] = [];
  isOpen = false;
  onSend = (_text: string) => {};
  onOpen = () => {};

  constructor() {
    this.root.id = 'chat';
    this.root.hidden = true;
    this.feed.className = 'chat-feed';
    this.bar.className = 'chat-bar';
    this.input.maxLength = CHAT_MAX;
    this.input.placeholder = 'Say something… (Enter to send, Esc to close)';
    this.input.autocomplete = 'off';
    this.input.enterKeyHint = 'send';
    this.bar.append(this.input);
    this.quick.className = 'chat-quick';
    QUICK_CHAT.forEach((q, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = q;
      b.title = `${i + 1}`;
      b.addEventListener('pointerdown', (e) => {
        e.preventDefault(); // keep the text box focused
        this.send(q);
      });
      this.quick.append(b);
    });
    this.toggle.className = 'chat-toggle';
    this.toggle.type = 'button';
    this.toggle.textContent = '💬';
    this.toggle.setAttribute('aria-label', 'Chat');
    this.toggle.addEventListener('click', () => (this.isOpen ? this.close() : this.open()));
    this.root.append(this.feed, this.quick, this.bar, this.toggle);
    document.body.appendChild(this.root);

    this.bar.addEventListener('submit', (e) => {
      e.preventDefault();
      this.send(this.input.value);
    });
    this.input.addEventListener('keydown', (e) => {
      if (e.code === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        this.close();
      }
      // a number key on an empty line sends a quick phrase
      const n = /^Digit([1-5])$/.exec(e.code);
      if (n && !this.input.value) {
        e.preventDefault();
        this.send(QUICK_CHAT[Number(n[1]) - 1]);
      }
    });
    this.input.addEventListener('blur', () => {
      // tapping away closes it (unless it's the lobby, where the box just stays)
      if (this.isOpen && !this.lobby) this.close();
    });
  }

  /** in the lobby the box is always open; in a run it opens on Enter */
  private lobby = false;

  /** show the chat at all (you're in a room), and whether that's the lobby or a run */
  show(inRoom: boolean, lobby: boolean) {
    this.root.hidden = !inRoom;
    if (!inRoom && this.isOpen) this.close();
    if (lobby !== this.lobby) {
      this.lobby = lobby;
      this.root.classList.toggle('lobby', lobby);
      this.root.classList.toggle('open', lobby || this.isOpen);
    }
  }

  open() {
    if (this.root.hidden) return;
    this.isOpen = true;
    this.root.classList.add('open');
    this.onOpen();
    this.input.focus();
  }

  close() {
    this.isOpen = false;
    this.input.value = '';
    this.input.blur();
    this.root.classList.toggle('open', this.lobby);
  }

  private send(text: string) {
    const t = text.trim();
    if (t) this.onSend(t);
    this.input.value = '';
    // in a run, sending closes the box so you're straight back in the fight
    if (!this.lobby) this.close();
  }

  add(line: ChatLine) {
    const el = document.createElement('div');
    el.className = line.color < 0 ? 'chat-line system' : 'chat-line';
    if (line.color >= 0) {
      const who = document.createElement('b');
      who.textContent = `${line.from}: `;
      who.style.color = COLORS[line.color % COLORS.length];
      el.append(who);
    }
    el.append(document.createTextNode(line.text));
    this.feed.append(el);
    this.lines.push({ el, at: performance.now() });
    while (this.lines.length > KEEP) this.lines.shift()!.el.remove();
    this.feed.scrollTop = this.feed.scrollHeight;
  }

  clear() {
    for (const l of this.lines) l.el.remove();
    this.lines = [];
  }

  private lastUpdate = performance.now();
  /** every frame: old lines fade out of the feed while the box is closed */
  update() {
    const now = performance.now();
    // a line's time only counts while the chat is on screen (no missing what came in during a menu)
    if (this.root.hidden) for (const l of this.lines) l.at += now - this.lastUpdate;
    this.lastUpdate = now;
    for (const l of this.lines) l.el.classList.toggle('old', now - l.at > LINE_LIFE * 1000);
    if (!this.isOpen && !this.lobby) this.feed.scrollTop = this.feed.scrollHeight;
  }
}
