import type { ScoreEntry } from '../score/store';

/** Scoreboard panel toggled from the HUD; pops open after every finished hunt. */
export interface Scoreboard {
  show(entries: ScoreEntry[], highlight?: ScoreEntry): void;
  toggle(entries: () => Promise<ScoreEntry[]>): void;
}

const TOP = 10;

export function createScoreboard(): Scoreboard {
  const panel = document.createElement('div');
  panel.className = 'scoreboard';
  panel.hidden = true;
  document.body.append(panel);

  function show(entries: ScoreEntry[], highlight?: ScoreEntry): void {
    const title = document.createElement('h2');
    title.textContent = '🏆 Scorebord';
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'scoreboard-close';
    close.textContent = '✕';
    close.setAttribute('aria-label', 'Sluiten');
    close.addEventListener('click', () => (panel.hidden = true));

    const list = document.createElement('ol');
    const top = entries.slice(0, TOP);
    for (const e of top) {
      const li = document.createElement('li');
      if (e === highlight) li.className = 'mine';
      const name = document.createElement('span');
      name.className = 'name';
      name.textContent = e.name;
      const meta = document.createElement('span');
      meta.className = 'time';
      meta.textContent = `${Math.round(e.seconds)}s · ${e.steps} stappen`;
      const score = document.createElement('span');
      score.className = 'score';
      score.textContent = String(e.score);
      li.append(name, meta, score);
      list.append(li);
    }
    const children: HTMLElement[] = [close, title];
    if (top.length === 0) {
      const empty = document.createElement('p');
      empty.textContent = 'Nog geen scores.';
      children.push(empty);
    } else children.push(list);
    if (highlight && !top.includes(highlight)) {
      const own = document.createElement('p');
      own.className = 'mine';
      own.textContent = `${highlight.name}: ${highlight.score} (plaats ${entries.indexOf(highlight) + 1})`;
      children.push(own);
    }
    panel.replaceChildren(...children);
    panel.hidden = false;
  }

  return {
    show,
    toggle(entries) {
      if (!panel.hidden) {
        panel.hidden = true;
        return;
      }
      void entries().then((list) => show(list));
    },
  };
}

/** Modal asking the player's name; resolves once they confirm. */
export function askName(initial: string): Promise<string> {
  return new Promise((resolve) => {
    const overlay = document.createElement('div');
    overlay.className = 'name-prompt';
    const form = document.createElement('form');
    const label = document.createElement('label');
    label.textContent = 'Hoe heet je?';
    label.htmlFor = 'player-name';
    const input = document.createElement('input');
    input.id = 'player-name';
    input.maxLength = 20;
    input.autocomplete = 'name';
    input.required = true;
    input.value = initial;
    const button = document.createElement('button');
    button.type = 'submit';
    button.textContent = 'Start!';
    form.append(label, input, button);
    overlay.append(form);
    document.body.append(overlay);
    input.focus();
    input.select();
    form.addEventListener('submit', (ev) => {
      ev.preventDefault();
      const name = input.value.trim();
      if (!name) return;
      overlay.remove();
      resolve(name);
    });
  });
}
