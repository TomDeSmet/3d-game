import * as THREE from 'three';
import { createStage } from './scene';
import { createBoard, type Board } from './board/board';
import { createFigure, FIGURE_HEIGHT } from './piece/figure';
import { startTile } from './hex/hexMath';
import { bindSizeSelect, type BoardRadius } from './ui/sizeSelect';

const canvas = document.querySelector<HTMLCanvasElement>('#scene')!;
const sizeSelect = document.querySelector<HTMLSelectElement>('#board-size')!;

const stage = createStage(canvas);
const figure = createFigure();
stage.scene.add(figure.object);

let board: Board | undefined;

function buildBoard(radius: BoardRadius): void {
  board?.dispose();
  board = createBoard(radius);
  stage.scene.add(board.group);
  figure.placeOn(startTile(radius));

  // Frame the board plus head-room above it, so the figure stays in view on any tile.
  const headroom = board.boundsPoints.map((p) => new THREE.Vector3(p.x, p.y + FIGURE_HEIGHT, p.z));
  stage.frame([...board.boundsPoints, ...headroom]);
}

bindSizeSelect(sizeSelect, buildBoard);

stage.renderer.setAnimationLoop(() => {
  stage.renderer.render(stage.scene, stage.camera);
});
