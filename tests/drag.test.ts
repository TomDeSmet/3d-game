import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { distanceToSegment, resolveDrop } from '../src/input/drag';
import { hex, neighbors } from '../src/hex/hexMath';
import { Tweens } from '../src/anim/tween';

describe('resolveDrop', () => {
  const from = hex(0, 0);

  it('moves to any adjacent tile on the board', () => {
    for (const n of neighbors(from, 1)) expect(resolveDrop(from, n, 1)).toEqual(n);
  });

  it('returns home when dropped on its own tile, two tiles away, or off the board', () => {
    expect(resolveDrop(from, from, 2)).toEqual(from);
    expect(resolveDrop(from, hex(2, 0), 2)).toEqual(from);
    expect(resolveDrop(from, null, 2)).toEqual(from);
    expect(resolveDrop(hex(1, 0), hex(2, 0), 1)).toEqual(hex(1, 0)); // adjacent but outside radius 1
  });
});

describe('distanceToSegment', () => {
  const a = new THREE.Vector2(0, 0);
  const b = new THREE.Vector2(0, 10);
  it('measures perpendicular distance inside the segment and endpoint distance outside it', () => {
    expect(distanceToSegment(new THREE.Vector2(3, 5), a, b)).toBeCloseTo(3);
    expect(distanceToSegment(new THREE.Vector2(0, 14), a, b)).toBeCloseTo(4);
    expect(distanceToSegment(new THREE.Vector2(3, 4), a, a)).toBeCloseTo(5);
  });
});

describe('Tweens', () => {
  it('runs from 0 to 1 over the duration, then calls done once and stops', () => {
    const tweens = new Tweens();
    const seen: number[] = [];
    let done = 0;
    tweens.update(1000);
    tweens.add(100, (t) => seen.push(t), () => done++);
    tweens.update(1050);
    tweens.update(1100);
    tweens.update(1200);
    expect(seen).toEqual([0.5, 1]);
    expect(done).toBe(1);
  });

  it('can be cancelled', () => {
    const tweens = new Tweens();
    const seen: number[] = [];
    tweens.update(10);
    const tw = tweens.add(100, (t) => seen.push(t));
    tw.cancel();
    tweens.update(200);
    expect(seen).toEqual([]);
  });
});
