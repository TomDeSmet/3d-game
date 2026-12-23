import * as THREE from 'three';
import { createStage } from './scene';
import { createBoard, type Board } from './board/board';
import { createFigure, FIGURE_HEIGHT } from './piece/figure';
import { LIFT_HEIGHT, createDragController } from './input/drag';
import { Tweens } from './anim/tween';
import { startTile } from './hex/hexMath';
import { bindSizeSelect, type BoardRadius } from './ui/sizeSelect';

const canvas = document.querySelector<HTMLCanvasElement>('#scene')!;
const sizeSelect = document.querySelector<HTMLSelectElement>('#board-size')!;

const stage = createStage(canvas);
const tweens = new Tweens();
const figure = createFigure();
stage.scene.add(figure.object);

let board: Board | undefined;

const drag = createDragController({
  canvas,
  camera: stage.camera,
  figure,
  board: () => board,
  tweens,
});

function buildBoard(radius: BoardRadius): void {
  drag.cancel();
  board?.dispose();
  board = createBoard(radius);
  stage.scene.add(board.group);
  figure.placeOn(startTile(radius));

  // Frame the board plus head-room above it, so the (lifted) figure stays in view on any tile.
  const headroom = board.boundsPoints.map((p) => new THREE.Vector3(p.x, p.y + FIGURE_HEIGHT + LIFT_HEIGHT, p.z));
  stage.frame([...board.boundsPoints, ...headroom]);
  stage.environment.aimLamp(board.plinth.woodRadius);
}

bindSizeSelect(sizeSelect, buildBoard);

stage.renderer.setAnimationLoop((time) => {
  tweens.update(time);
  stage.renderer.render(stage.scene, stage.camera);
});

if (import.meta.env.DEV) {
  // Debug hook for automated browser checks.
  Object.assign(window, {
    __game: {
      stage,
      THREE,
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
            : (() => {
                const t = board!.tiles.get(`${q},${r}`)!;
                return t.position.clone();
              })();
        const ndc = world.project(stage.camera);
        const rect = canvas.getBoundingClientRect();
        return { x: rect.left + ((ndc.x + 1) / 2) * rect.width, y: rect.top + ((1 - ndc.y) / 2) * rect.height };
      },
    },
  });
}
