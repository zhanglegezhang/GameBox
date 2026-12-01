'use strict';

// Coordinates use the character's feet. All three areas share a 448 × 252 view.
const FIST_WIDTH = 448;
const FIST_HEIGHT = 252;
const CAMERA_WIDTH = 382;
const FLOOR_Y = 202;

const IRON_DISTRICT = [
  {
    name: '厂区外街', sign: 'BRAMA', theme: 'street', width: 1430,
    floor: [[0, 530], [603, 1430]], platforms: [], ducts: [],
    boxes: [{ x: 685, drop: 'bread' }], items: [{ kind: 'staff', x: 94, y: FLOOR_Y }],
    enemies: [
      { kind: 'punk', x: 171, min: 107, max: 213, shirt: 0 },
      { kind: 'brawler', x: 260, min: 78, max: 507 },
      { kind: 'punk', x: 409, min: 326, max: 468, shirt: 1 },
      { kind: 'suit', x: 762, min: 712, max: 816 },
      { kind: 'brawler', x: 870, min: 720, max: 1090 },
      { kind: 'punk', x: 970, min: 925, max: 1024, shirt: 2 },
      { kind: 'bruiser', x: 1099, min: 1042, max: 1145 },
      { kind: 'thrower', x: 1200, min: 1050, max: 1330, gate: true },
      { kind: 'punk', x: 1362, min: 1310, max: 1386, shirt: 0 }
    ],
    hints: [
      [0, '前方有长棍。空手走近即可拾取。'],
      [135, '长棍 J 跨步前捅，K 小跳重落。棍梢砸地时命中。按住 L 格挡。'],
      [378, '前方断桥，靠近黄线后按住 D，再按空格跃过。'],
      [610, '留意西装混混抬手，按 S 趴下避开子弹。击败他会掉落手枪。'],
      [940, '投掷手守着出口。格挡飞来的螺帽，靠近后出拳。']
    ]
  },
  {
    name: '装配车间', sign: 'MONTAŻ', theme: 'workshop', width: 1450,
    floor: [[0, 1450]], ducts: [{ left: 202, right: 340, bottom: 183 }],
    platforms: [
      { left: 493, right: 563, y: 160, kind: 'crate' },
      { left: 593, right: 667, y: 127, kind: 'crate' },
      { left: 694, right: 881, y: 99, kind: 'bridge' },
      { left: 910, right: 1016, y: 119, kind: 'bridge' }
    ],
    boxes: [{ x: 1088, drop: 'bread' }], items: [
      { kind: 'glove', x: 806, y: 99 }, { kind: 'axe', x: 106, y: FLOOR_Y }
    ],
    enemies: [
      { kind: 'shield', x: 713, min: 595, max: 927 },
      { kind: 'punk', x: 148, min: 105, max: 151, shirt: 2 },
      { kind: 'punk', x: 445, min: 401, max: 476, shirt: 0 },
      { kind: 'punk', x: 834, min: 796, max: 870, shirt: 1 },
      { kind: 'brawler', x: 973, min: 838, max: 1054 },
      { kind: 'bruiser', x: 1117, min: 1050, max: 1158 },
      { kind: 'thrower', x: 1230, min: 1100, max: 1360, gate: true },
      { kind: 'punk', x: 1374, min: 1325, max: 1412, shirt: 2 }
    ],
    hints: [
      [0, '车间入口有消防斧。手里有武器时，靠近按 E 交换。'],
      [155, '按住 S + D 爬过管道，趴着也能按 J 攻击。'],
      [351, '地面有持盾工。也可以跳上货箱，沿上层拾取强化拳套。'],
      [660, '可以从上层绕到持盾工身后。拳击重击、棒击大地和旋风斧都能破盾。'],
      [1018, '击退守门人，进入锅炉大厅。']
    ]
  },
  {
    name: '锅炉大厅', sign: 'KOTŁOWNIA', theme: 'boiler', width: 735,
    floor: [[0, 735]], platforms: [], ducts: [],
    boxes: [{ x: 138, drop: 'bread' }], items: [],
    enemies: [{ kind: 'foreman', x: 517, min: 170, max: 678 }],
    hints: [
      [0, '击败铁锤工头。留意他的锤子和地面预警。'],
      [269, '面向横扫按 L 格挡。锤子举过头顶时，跳过地面震波。']
    ]
  }
];
