'use strict';

// Atlas rectangle and horizontal foot anchor, in four source pixels per world unit.
const FIST_POSES = {
  idle: [3, 3, 115, 204, 58],
  jab: [124, 3, 169, 196, 56],
  heavy: [299, 3, 173, 182, 57],
  jump: [478, 3, 87, 152, 42],
  dive: [571, 3, 141, 144, 48],
  guard: [718, 3, 117, 200, 56],
  crawl: [3, 213, 267, 70, 147],
  stepA: [276, 213, 141, 204, 79],
  stepB: [423, 213, 89, 202, 36],
  stepC: [518, 213, 166, 202, 73],
  finish: [690, 213, 169, 208, 76],
  cross: [3, 427, 187, 204, 80],
  airJab: [196, 427, 167, 158, 62],
  brawlerIdle: [369, 427, 117, 200, 63],
  brawlerWind: [492, 427, 148, 196, 83],
  brawlerStrike: [646, 427, 211, 194, 97],
  shieldIdle: [863, 427, 131, 196, 67],
  shieldWind: [3, 637, 157, 178, 80],
  shieldStrike: [166, 637, 242, 180, 109],
  throwerIdle: [414, 637, 108, 192, 55],
  throwerWind: [528, 637, 182, 192, 84],
  throwerStrike: [716, 637, 207, 180, 87],
  foremanIdle: [3, 835, 196, 260, 90],
  foremanWind: [205, 835, 215, 280, 112],
  foremanStrike: [426, 835, 322, 228, 113],
  brawlerWalk: [754, 835, 170, 196, 90],
  brawlerHurt: [3, 1121, 164, 196, 75],
  shieldWalk: [173, 1121, 174, 196, 96],
  shieldHurt: [353, 1121, 221, 196, 130],
  throwerWalk: [580, 1121, 154, 190, 72],
  throwerWindLate: [740, 1121, 183, 196, 79],
  foremanSweepWind: [3, 1323, 243, 264, 119],
  foremanSweep: [252, 1323, 306, 252, 122],
  overseerWalk: [2, 2, 132, 197, 57],
  overseerWind: [138, 2, 155, 175, 70],
  overseerStrike: [297, 2, 238, 181, 98],
  overseerIdle: [539, 2, 169, 196, 71],
  overseerHurt: [712, 2, 217, 193, 115]
};

// The bent arm holds the axe against the body. The outstretched hand bears weight.
const CRAWL_CARRY_POSES = {
  axeCarry: { frame: [0, 0, 267, 70, 147], hands: [188, 35], angle: Math.PI - .076, gripFraction: .29 }
};
