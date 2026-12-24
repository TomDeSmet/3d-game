import { updateWater } from './materials/water';
import * as THREE from 'three';
import { createStage } from './scene';
import { createBoard, type Board } from './board/board';
import { createFigure, FIGURE_HEIGHT, type FigureEvent } from './piece/figure';
import { createSnowPuffs } from './piece/snowPuff';
import { createDragController } from './input/drag';
import { Tweens } from './anim/tween';
import { createHand } from './hand/hand';
import { GRUMBLES, SWEARS, createSpeechBubble } from './ui/speechBubble';
import { createVoice } from './audio/voice';
import { createPreloader } from './ui/preloader';
import { createQuizGame } from './quiz/game';
import { addScore, allScores, type ScoreEntry } from './score/store';
import { askName, createScoreboard } from './ui/scoreboard';

// Preloader: file downloads fill the bar to 80%, shader compilation to 95%,
// the first rendered frame completes it.
const preloader = createPreloader();
preloader.setProgress(0.05); // the bundle itself has arrived
const assetsLoaded = new Promise<void>((resolve) => {
  THREE.DefaultLoadingManager.onProgress = (_url, loaded, total) => preloader.setProgress(0.05 + 0.75 * (loaded / total));
  THREE.DefaultLoadingManager.onLoad = () => resolve();
  THREE.DefaultLoadingManager.onError = (url) => console.warn(`Failed to load ${url}`);
});

const canvas = document.querySelector<HTMLCanvasElement>('#scene')!;
const soundToggle = document.querySelector<HTMLButtonElement>('#sound')!;
const scoresButton = document.querySelector<HTMLButtonElement>('#scores')!;
const scoreboard = createScoreboard();
let playerName = '';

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
      quiz.landed();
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
const quiz = createQuizGame({ scene: stage.scene, camera: stage.camera, canvas, figure, puffs, bubble, onFinish: saveScore });
quiz.paused = true; // until the player has told us their name

async function saveScore(score: number, seconds: number, steps: number): Promise<void> {
  const entry: ScoreEntry = { name: playerName, score, seconds, steps, date: Date.now() };
  try {
    await addScore(entry);
    const list = await allScores();
    scoreboard.show(list, list.find((e) => e.date === entry.date && e.name === entry.name));
  } catch (err) {
    console.warn('Could not save score', err);
    scoreboard.show([entry], entry);
  }
}

scoresButton.addEventListener('click', () => scoreboard.toggle(() => allScores().catch(() => [])));

let board: Board | undefined;

const drag = createDragController({
  canvas,
  camera: stage.camera,
  figure,
  board: () => board,
  tweens,
  hand,
  targets: () => quiz.targets(),
  canGrab: () => quiz.canGrab(),
  onMove: (from, to) => quiz.moved(from, to),
});

// Browsers only allow sound after a user gesture.
canvas.addEventListener('pointerdown', () => voice.unlock());
soundToggle.addEventListener('click', () => {
  voice.muted = !voice.muted;
  if (!voice.muted) voice.unlock();
  soundToggle.textContent = voice.muted ? '🔇' : '🔊';
  soundToggle.setAttribute('aria-pressed', String(!voice.muted));
});

function buildBoard(radius: number): void {
  drag.cancel();
  bubble.hide();
  board?.dispose();
  board = createBoard(radius);
  stage.scene.add(board.group);
  quiz.start(board);

  stage.frame(board.boundsPoints);
  stage.environment.aimLamp(board.plinth.woodRadius);
}

buildBoard(3);

async function preload(): Promise<void> {
  await assetsLoaded;
  preloader.setProgress(0.8);
  await stage.renderer.compileAsync(stage.scene, stage.camera);
  preloader.setProgress(0.95);
  stage.render();
  await preloader.finish();
  // Suggest the most recent player's name.
  const last = await allScores()
    .then((list) => list.reduce<ScoreEntry | undefined>((a, b) => (!a || b.date > a.date ? b : a), undefined)?.name ?? '')
    .catch(() => '');
  playerName = await askName(last);
  quiz.start(board!); // fresh clock from the moment they start playing
  quiz.paused = false;
}
void preload();

const headScratch = new THREE.Vector3();
let last = 0;
stage.renderer.setAnimationLoop((time) => {
  const dt = last ? Math.min(0.05, (time - last) / 1000) : 0;
  last = time;
  tweens.update(time);
  figure.update(dt);
  puffs.update(dt);
  updateWater(dt);
  drag.update(dt);
  quiz.update(dt);
  bubble.update(dt);
  if (bubble.visible) {
    const ndc = figure.headTop(headScratch).project(stage.camera);
    const rect = canvas.getBoundingClientRect();
    bubble.moveTo(rect.left + ((ndc.x + 1) / 2) * rect.width, rect.top + ((1 - ndc.y) / 2) * rect.height);
  }
  stage.render();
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
      quiz,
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
