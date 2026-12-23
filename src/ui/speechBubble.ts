/** Things the adventurer shouts after a belly flop. Cartoon swearing: symbols, never words. */
export const SWEARS: readonly string[] = [
  '#@$%&!',
  '&%#@!!',
  '$#!@%*!',
  'Blast it! #@&%!',
  'Confounded snow!',
  'Gnngh… @#$%!',
  'Oi! Mind the hands!',
  'Who taught YOU to drop people?!',
  'My beard! #&@%!',
  '%@#! Every time!',
];

/** Grumbles while dusting off the snow. */
export const GRUMBLES: readonly string[] = ['hmph.', 'mutter mutter…', 'giants…', 'grmbl.'];

export interface SpeechBubble {
  /** Shows `text` for `seconds`. */
  say(text: string, seconds: number, style?: 'shout' | 'mutter'): void;
  /** Places the bubble's tail tip at a screen position (CSS px). */
  moveTo(x: number, y: number): void;
  hide(): void;
  readonly visible: boolean;
  update(dt: number): void;
  dispose(): void;
}

export function createSpeechBubble(parent: HTMLElement = document.body): SpeechBubble {
  const element = document.createElement('div');
  element.className = 'speech';
  element.setAttribute('role', 'status');
  const text = document.createElement('span');
  element.append(text);
  parent.append(element);

  let remaining = 0;

  function render(line: string): void {
    // Grawlix symbols get a punchier colour than the words around them.
    text.replaceChildren();
    for (const part of line.split(/([#@$%&*!]+)/)) {
      if (!part) continue;
      if (/^[#@$%&*!]+$/.test(part)) {
        const s = document.createElement('b');
        s.textContent = part;
        text.append(s);
      } else text.append(part);
    }
  }

  return {
    say(line, seconds, style = 'shout') {
      render(line);
      element.classList.toggle('mutter', style === 'mutter');
      element.classList.remove('show');
      void element.offsetWidth; // restart the pop-in animation
      element.classList.add('show');
      remaining = seconds;
    },
    moveTo(x, y) {
      element.style.transform = `translate3d(${x}px, ${y}px, 0)`;
    },
    hide() {
      remaining = 0;
      element.classList.remove('show');
    },
    get visible() {
      return remaining > 0;
    },
    update(dt) {
      if (remaining <= 0) return;
      remaining -= dt;
      if (remaining <= 0) element.classList.remove('show');
    },
    dispose() {
      element.remove();
    },
  };
}
