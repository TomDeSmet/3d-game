import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { Pendulum } from '../src/piece/pendulum';
import { FACEPLANT, FIDGETS, createFigure, type FigureEvent } from '../src/piece/figure';

const run = (seconds: number, step: (dt: number) => void, dt = 1 / 60) => {
  for (let t = 0; t < seconds; t += dt) step(dt);
};

describe('Pendulum', () => {
  it('keeps the rod length and comes to rest straight under a moved anchor', () => {
    const p = new Pendulum(0.02);
    const anchor = new THREE.Vector3(0, 0.1, 0);
    p.reset(anchor);
    anchor.x += 0.03; // yank the hand sideways
    let maxSwing = 0;
    run(8, (dt) => {
      p.step(anchor, dt);
      expect(p.bob.distanceTo(anchor)).toBeCloseTo(0.02, 6);
      maxSwing = Math.max(maxSwing, Math.abs(p.bob.x - anchor.x));
    });
    expect(maxSwing).toBeGreaterThan(0.005); // it swung
    expect(p.bob.x).toBeCloseTo(anchor.x, 3); // and settled
    expect(p.bob.y).toBeCloseTo(anchor.y - 0.02, 3);
  });

  it('never swings past its maximum angle', () => {
    const p = new Pendulum(0.02, 1.7, 0, THREE.MathUtils.degToRad(60));
    const anchor = new THREE.Vector3();
    p.reset(anchor);
    run(1, (dt) => {
      anchor.x += 0.2 * dt * 60 * (Math.random() - 0.5);
      p.step(anchor, dt);
      const down = (anchor.y - p.bob.y) / 0.02;
      expect(down).toBeGreaterThanOrEqual(Math.cos(THREE.MathUtils.degToRad(60)) - 1e-6);
    });
  });
});

describe('Figure', () => {
  const ground = new THREE.Vector3(0.1, 0.05, -0.02);

  function setup(random = () => 0.99) {
    const events: FigureEvent[] = [];
    const figure = createFigure({ random, onEvent: (e) => events.push(e) });
    figure.placeOn({ q: 1, r: 0 }, ground);
    return { figure, events };
  }

  it('hangs by its backpack loop from the hand', () => {
    const { figure } = setup();
    figure.pickUp();
    const anchor = figure.grabPoint(new THREE.Vector3()).add(new THREE.Vector3(0.01, 0.02, 0));
    figure.carry(anchor);
    run(3, (dt) => figure.update(dt));
    expect(figure.mode).toBe('carried');
    expect(figure.grabPoint(new THREE.Vector3()).distanceTo(anchor)).toBeLessThan(1e-6);
    // Feet dangle below the hand, clear of the snow.
    expect(figure.object.position.y).toBeLessThan(anchor.y - 0.015);
    expect(figure.object.position.y).toBeGreaterThan(ground.y + 0.015);
  });

  it('drops onto the target, lands on its feet and goes back to idling', () => {
    const { figure, events } = setup();
    figure.pickUp();
    figure.carry(figure.grabPoint(new THREE.Vector3()).add(new THREE.Vector3(0.05, 0.02, 0)));
    run(0.5, (dt) => figure.update(dt));
    const target = new THREE.Vector3(0.15, 0.052, -0.02);
    figure.drop(target);
    expect(figure.mode).toBe('falling');
    run(0.6, (dt) => figure.update(dt));
    expect(figure.object.position.distanceTo(target)).toBeLessThan(1e-9);
    run(0.6, (dt) => figure.update(dt));
    expect(figure.mode).toBe('idle');
    expect(events).toEqual(['pickup', 'land']);
  });

  it('trips onto its belly when flung hard, swears, then gets back up', () => {
    const { figure, events } = setup(() => 0.99);
    figure.pickUp();
    const hand = figure.grabPoint(new THREE.Vector3());
    run(0.2, (dt) => {
      figure.carry(hand.add(new THREE.Vector3(1.5 * dt, 0, 0)));
      figure.update(dt);
    });
    figure.drop(ground);
    const modes = new Set<string>();
    run(0.6 + FACEPLANT.end, (dt) => {
      figure.update(dt);
      modes.add(figure.mode);
    });
    expect(modes.has('faceplant')).toBe(true);
    expect(events).toEqual(['pickup', 'land', 'impact', 'swear', 'grumble']);
    expect(figure.mode).toBe('idle');
    expect(figure.object.position.distanceTo(ground)).toBeLessThan(1e-9);
  });

  it('lands on its feet when moved gently', () => {
    const { figure, events } = setup(() => 0);
    figure.pickUp();
    const hand = figure.grabPoint(new THREE.Vector3());
    run(0.5, (dt) => {
      figure.carry(hand.add(new THREE.Vector3(0.1 * dt, 0, 0)));
      figure.update(dt);
    });
    figure.drop(ground);
    run(1.5, (dt) => figure.update(dt));
    expect(events).toEqual(['pickup', 'land']);
  });

  it('can be forced to trip (or not) regardless of chance', () => {
    const { figure, events } = setup(() => 0.99);
    figure.forceFaceplant = true;
    figure.pickUp();
    figure.drop(ground);
    run(1.5, (dt) => figure.update(dt));
    expect(events).toContain('swear');
  });

  it('fidgets while idle', () => {
    expect(FIDGETS.length).toBeGreaterThanOrEqual(5);
    const { figure } = setup(() => 0.5);
    const head = figure.object.getObjectByName('neck')!;
    const seen = new Set<string>();
    run(20, (dt) => {
      figure.update(dt);
      seen.add(head.rotation.toArray().slice(0, 3).map((v) => (v as number).toFixed(2)).join());
    });
    expect(seen.size).toBeGreaterThan(30); // the head keeps moving
    expect(figure.mode).toBe('idle');
  });
});
