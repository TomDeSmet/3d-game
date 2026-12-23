import * as THREE from 'three';
import { createStage } from './scene';
import { createBoard, type Board } from './board/board';
import { createFigure, FIGURE_HEIGHT, type FigureEvent } from './piece/figure';
import { createSnowPuffs } from './piece/snowPuff';
import { createDragController } from './input/drag';
import { Tweens } from './anim/tween';
import { startTile } from './hex/hexMath';
import { bindSizeSelect, type BoardRadius } from './ui/sizeSelect';
import { createHand } from './hand/hand';
import { GRUMBLES, SWEARS, createSpeechBubble } from './ui/speechBubble';
import { createVoice } from './audio/voice';

const canvas = document.querySelector<HTMLCanvasElement>('#scene')!;
const sizeSelect = document.querySelector<HTMLSelectElement>('#board-size')!;
const soundToggle = document.querySelector<HTMLButtonElement>('#sound')!;

const stage = createStage(canvas);
const tweens = new Tweens();
const hand = createHand();
const bubble = createSpeechBubble();
const voice = createVoice();
const puffs = createSnowPuffs(stage.scene);
stage.scene.add(hand.object);

const pick = <T>(list: readonly T[]) => list[Math.floor(Math.random() * list.length)];

function onFigureEvent(e: FigureEvent): void {
  switch (e) {
    case 'pickup':
      bubble.hide();
      voice.yelp();
      break;
    case 'land':
      puffs.burst(figure.object.position, 0.45);
      voice.thud(false);
      break;
    case 'impact':
      puffs.burst(figure.object.position, 1);
      voice.thud(true);
      break;
    case 'swear':
      bubble.say(pick(SWEARS), 1.9);
      voice.swear();
      break;
    case 'grumble':
      bubble.say(pick(GRUMBLES), 1.1, 'mutter');
      voice.grumble();
      break;
  }
}

const figure = createFigure({ onEvent: onFigureEvent });
stage.scene.add(figure.object);

let board: Board | undefined;

const drag = createDragController({
  canvas,
  camera: stage.camera,
  figure,
  board: () => board,
  tweens,
  hand,
});

// Browsers only allow sound after a user gesture.
canvas.addEventListener('pointerdown', () => voice.unlock());
soundToggle.addEventListener('click', () => {
  voice.muted = !voice.muted;
  if (!voice.muted) voice.unlock();
  soundToggle.textContent = voice.muted ? '🔇' : '🔊';
  soundToggle.setAttribute('aria-pressed', String(!voice.muted));
});

function buildBoard(radius: BoardRadius): void {
  drag.cancel();
  bubble.hide();
  board?.dispose();
  board = createBoard(radius);
  stage.scene.add(board.group);
  figure.placeOn(startTile(radius), board.cellCentre(startTile(radius)));

  stage.frame(board.boundsPoints);
  stage.environment.aimLamp(board.plinth.woodRadius);
}

bindSizeSelect(sizeSelect, buildBoard);

const headScratch = new THREE.Vector3();
let last = 0;
stage.renderer.setAnimationLoop((time) => {
  const dt = last ? Math.min(0.05, (time - last) / 1000) : 0;
  last = time;
  tweens.update(time);
  figure.update(dt);
  puffs.update(dt);
  drag.update(dt);
  bubble.update(dt);
  if (bubble.visible) {
    const ndc = figure.headTop(headScratch).project(stage.camera);
    const rect = canvas.getBoundingClientRect();
    bubble.moveTo(rect.left + ((ndc.x + 1) / 2) * rect.width, rect.top + ((1 - ndc.y) / 2) * rect.height);
  }
  stage.renderer.render(stage.scene, stage.camera);
});

if (import.meta.env.DEV) {
  // Debug hook for automated browser checks.
  Object.assign(window, {
    __game: {
      stage,
      THREE,
      figure,
      hand,
      bubble,
      get board() {
        return board;
      },
      get tile() {
        return figure.tile;
      },
      get figureWorld() {
        const { x, y, z } = figure.object.position;
        return { x, y, z };
      },
      /** Screen position (CSS px) of a tile centre, or of the figure when no tile is given. */
      screenOf(q?: number, r?: number) {
        const world =
          q === undefined || r === undefined
            ? figure.object.position.clone().add(new THREE.Vector3(0, FIGURE_HEIGHT / 2, 0))
            : board!.cellCentre({ q, r });
        const ndc = world.project(stage.camera);
        const rect = canvas.getBoundingClientRect();
        return { x: rect.left + ((ndc.x + 1) / 2) * rect.width, y: rect.top + ((1 - ndc.y) / 2) * rect.height };
      },
    },
  });
}
