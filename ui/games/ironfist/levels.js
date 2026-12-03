'use strict';

// Coordinates use the character's feet. The areas share a 448 × 252 view.
const FIST_WIDTH = 448;
const FIST_HEIGHT = 252;
const CAMERA_WIDTH = 510;
const LANDMARK_RADIUS = 96;
const FLOOR_Y = 202;
const STREET_WIDTH = 7150;
const WORKSHOP_WIDTH = 7250;
const BOILER_WIDTH = 3675;
const PUMP_WIDTH = 4080;
const TRANSFER_WIDTH = 4620;
const CONTROL_WIDTH = 3260;

const PIT_TRAPS = {
  spikes: {depth:15, damage:24, label:'尖刺', reactionTicks:16},
  slag: {depth:22, damage:30, label:'熔渣', reactionTicks:17},
  current: {depth:22, damage:18, label:'急流', reactionTicks:18},
  roller: {depth:42, damage:24, label:'滚刀', reactionTicks:17, radius:36, travel:6, period:108}
};

function terrainWithGaps(width, gaps) {
  const floor = [], traps = [];
  let start = 0;
  for (const [left,right,kind] of gaps) {
    floor.push([start,left]);
    if (kind) traps.push({left,right,kind,...PIT_TRAPS[kind]});
    start = right;
  }
  floor.push([start,width]);
  return {floor,traps};
}

function rollerCenter(trap, tick) {
  return (trap.left+trap.right)/2 - trap.travel*Math.cos(tick*Math.PI*2/trap.period);
}

function pitContactHeight(trap, x, radius, tick) {
  const depth = FLOOR_Y + trap.depth;
  if (trap.kind !== 'roller') return depth;
  const dx = Math.max(0, Math.abs(x-rollerCenter(trap,tick))-radius);
  return dx <= trap.radius ? depth-Math.sqrt(trap.radius**2-dx**2) : Infinity;
}

function patrol(kind,x,range,traits = {}) {
  return {kind,x,min:x-range,max:x+range,...traits};
}

function rackDeck(left, right, y, supportY = FLOOR_Y) {
  return { left, right, y, supportY, kind:'bridge' };
}

const IRON_DISTRICT = [
  {
    name: '厂区外街', sign: 'BRAMA', theme: 'street', width: STREET_WIDTH,
    machines: [{kind:'cart',id:'street-cart-west',from:2285,to:2365},
      {kind:'cart',id:'street-cart-east',from:6705,to:6795}],
    landmarks: [{x:165,label:'厂区门卫室'},{x:1660,label:'砖窑货场'},{x:3040,label:'铁路转盘'},
      {x:4560,label:'煤车侧线'},{x:6380,label:'东侧货运闸'}],
    ...terrainWithGaps(STREET_WIDTH,[[530,603,'spikes'],[1988,2052],[3450,3518],[4618,4686],[6110,6173]]),
    platforms: [{left:1580,right:1702,y:163,kind:'crate'},{left:1765,right:1850,y:139,kind:'bridge'},
      {left:3310,right:3392,y:163,kind:'crate'},{left:3415,right:3556,y:139,kind:'bridge'},
      rackDeck(3580,4010,151),rackDeck(3744,3984,98,151),
      {left:4380,right:4505,y:157,kind:'crate'},{left:5660,right:5800,y:154,kind:'bridge'}],
    ducts: [{left:1460,right:1520,bottom:183},{left:2845,right:2952,bottom:183},{left:5240,right:5330,bottom:183}],
    boxes: [685,1760,2648,3220,3870,4940,5952,6480].map(x=>({x,drop:'bread'})),
    items: [{kind:'staff',x:94,y:FLOOR_Y},{kind:'glove',x:1810,y:139},{kind:'axe',x:2085,y:FLOOR_Y},
      {kind:'glove',x:3500,y:139},{kind:'axe',x:3928,y:98},{kind:'bread',x:5728,y:154}],
    enemies: [
      { kind: 'punk', x: 171, min: 107, max: 213, shirt: 0 },
      { kind: 'brawler', x: 260, min: 78, max: 507 },
      { kind: 'punk', x: 525, min: 514, max: 529, shirt: 1 },
      { kind: 'suit', x: 762, min: 712, max: 816 },
      { kind: 'bruiser', x: 1099, min: 1042, max: 1145 },
      { kind: 'punk', x: 1362, min: 1310, max: 1386, shirt: 0, encounterRole:'parley' },
      patrol('bruiser',1612,60), patrol('punk',1875,54,{shirt:2}), patrol('brawler',2450,27),
      patrol('punk',2770,48,{shirt:1,encounterRole:'feign'}), patrol('thrower',3050,75), patrol('bruiser',3300,55),
      patrol('punk',3640,46,{y:151}), patrol('bruiser',3795,44),
      patrol('suit',3830,42,{y:98}), patrol('suit',4270,48), patrol('punk',4565,37,{shirt:2}),
      patrol('shield',4820,55), patrol('bruiser',5110,60), patrol('thrower',5540,68),
      patrol('punk',5860,68,{shirt:1}), patrol('bruiser',6255,48),
      patrol('suit',7014,48,{encounterRole:'freightGuard'}),
      patrol('thrower',6670,0,{gate:true,encounterRole:'keyRunner',encounterHp:58})
    ],
    encounters: {
      maintenance:rackDeck(1530,1580,163),
      freight:{start:6636,cart:'street-cart-east',gateX:6930,guardX:7014}
    },
    hints: [
      [0, '走到长棍标记下方即可拾取。手持武器时，按 E 可丢下。'],
      [135, '长棍 J 跨步前捅，K 小跳重落。棍梢砸地时命中。按住 L 格挡。'],
      [378, '断桥下面有尖刺。靠近黄黑标线，按住 D 再按空格跃过。也能把坑边的敌人击落。'],
      [610, '留意西装混混抬手，按 S 趴下避开子弹。击败他会掉落手枪。'],
      [940, '穿过砖窑货场。货箱上方的栈桥有强化拳套。'],
      [2850, '沿铁路转盘前进，断口上方有旧栈桥。'],
      [3558, '铁路货架有两层。空中再按空格可以直接上顶层，消防斧在东端。'],
      [6230, '东侧货运闸在前方。留意靠站的运料车和带钥匙的守门人。']
    ]
  },
  {
    name:'装配车间',sign:'MONTAŻ',theme:'workshop',width:WORKSHOP_WIDTH,
    machines:[{kind:'basket',id:'workshop-basket',from:6280,to:6317}],
    landmarks:[{x:405,label:'冲压线'},{x:1765,label:'吊装区'},{x:3020,label:'车体装配台'},
      {x:4680,label:'天车走廊'},{x:6365,label:'成品调度口'}],
    ...terrainWithGaps(WORKSHOP_WIDTH,[[1880,1945],[3180,3245],[4650,4715],[6265,6332]]),
    ducts:[{left:202,right:340,bottom:183},{left:2260,right:2340,bottom:183},
      {left:3830,right:3920,bottom:183},{left:5460,right:5545,bottom:183}],
    platforms:[{left:493,right:563,y:160,kind:'crate'},{left:593,right:667,y:127,kind:'crate'},
      {left:694,right:881,y:99,kind:'bridge'},{left:910,right:1016,y:119,kind:'bridge'},
      {left:1750,right:1830,y:163,kind:'crate'},{left:1865,right:1978,y:131,kind:'bridge'},
      rackDeck(2400,2860,151),rackDeck(2595,2860,94,151),
      {left:2910,right:3020,y:161,kind:'crate'},{left:3060,right:3180,y:129,kind:'bridge'},
      {left:4510,right:4610,y:165,kind:'crate'},{left:4625,right:4770,y:138,kind:'bridge'},
      {left:5900,right:6035,y:158,kind:'crate'}],
    boxes:[1088,1590,2185,2800,3380,4380,5050,6490,6830].map(x=>({x,drop:'bread'})),
    items:[{kind:'glove',x:806,y:99},{kind:'axe',x:106,y:FLOOR_Y},
      {kind:'gun',x:1790,y:163},{kind:'staff',x:2650,y:94},{kind:'glove',x:4680,y:138},
      {kind:'axe',x:5165,y:FLOOR_Y},{kind:'glove',x:5940,y:158}],
    enemies:[
      {kind:'shield',x:713,min:595,max:927},{kind:'punk',x:148,min:105,max:151,shirt:2},
      {kind:'punk',x:445,min:401,max:476,shirt:0},{kind:'punk',x:834,min:796,max:870,shirt:1},
      {kind:'bruiser',x:1117,min:1050,max:1210},{kind:'shield',x:1226,min:1182,max:1412},
      patrol('bruiser',1670,56),patrol('suit',2070,55),
      patrol('punk',2420,35,{shirt:2}),patrol('punk',2485,36,{shirt:2,y:151}),patrol('brawler',2517,40),
      patrol('thrower',2840,26),patrol('shield',2660,42,{y:151}),patrol('thrower',3340,52),
      patrol('bruiser',2679,44,{y:94,encounterRole:'bridgeBruiser'}),patrol('punk',3730,65,{shirt:1}),
      patrol('shield',4285,55),patrol('suit',2810,36,{y:94}),patrol('punk',4800,50),
      patrol('shield',5250,75,{encounterRole:'gunGuard'}),patrol('brawler',5650,77),patrol('punk',5845,45,{shirt:1}),
      patrol('bruiser',6420,45),patrol('thrower',7020,85,{gate:true})
    ],
    encounters: {
      oil:{left:1108,right:1285},
      looseDeck:{left:2692,right:2775,y:94},
      emptyGun:{x:5190,y:FLOOR_Y}
    },
    hints:[[0,'车间入口有消防斧。持械走到标记下，按 E 交换武器。'],[155,'按住 S + D 爬过管道，趴着也能按 J 攻击。'],
      [351,'跳上货箱，走到上层走道的拳套蓝图下方，可拾取强化拳套。'],[660,'可以从上层绕到持盾工身后。拳击重击、棒击大地和旋风斧都能破盾。'],
      [1018,'前方地面漏油。可以跳上货箱躲避，或借惯性按 S 滑到盾后。'],
      [1300,'沿装配线向东。前方吊装区的货箱上有一把手枪。'],
      [2360,'装配架上下都有守卫。单跳可以上第一层，空中补跳能直达放长棍的顶层。'],
      [4660,'天车走廊跨过地槽，沿高处也能通过。'],
      [5060,'下一名持盾工会抢地上的手枪。按 E 可丢下当前武器。'],
      [6070,'吊篮往返两岸，等它靠近后上篮。'],[6380,'调度口的守门人控制着通往锅炉大厅的闸门。']]
  },
  {
    name:'锅炉大厅',sign:'KOTŁOWNIA',theme:'boiler',width:BOILER_WIDTH,
    machines:[{kind:'press',id:'valve-press',x:1740},{kind:'press',id:'boiler-press',x:2240},
      {kind:'basket',id:'boiler-basket',from:2525,to:2560}],
    landmarks:[{x:420,label:'运煤道'},{x:1340,label:'阀门组'},{x:2250,label:'热交换站'},{x:3300,label:'主炉台'}],
    ...terrainWithGaps(BOILER_WIDTH,[[875,944,'slag'],[2510,2575]]),
    platforms:[{left:760,right:850,y:164,kind:'crate'},{left:875,right:990,y:139,kind:'bridge'},
      rackDeck(1370,1670,148),rackDeck(1470,1670,96,148),
      {left:1880,right:2020,y:161,kind:'crate'},rackDeck(2780,2846,152)],
    ducts:[{left:1230,right:1330,bottom:183},{left:2670,right:2745,bottom:183},{left:2868,right:2940,bottom:183}],
    boxes:[138,1130,1450,2990,3035].map(x=>({x,drop:'bread'})),
    items:[{kind:'staff',x:400,y:FLOOR_Y},{kind:'glove',x:925,y:139},{kind:'axe',x:1060,y:FLOOR_Y},
      {kind:'glove',x:1640,y:96},{kind:'bread',x:3070,y:FLOOR_Y}],
    enemies:[
      patrol('punk',240,27,{shirt:1}),patrol('punk',337,27,{shirt:2}),patrol('punk',481,25,{shirt:0}),
      patrol('bruiser',610,84,{elite:true}),{kind:'brawler',x:869,min:836,max:874},
      patrol('punk',1014,13,{shirt:1}),patrol('brawler',1180,20),patrol('punk',1398,21,{shirt:2}),
      patrol('punk',1413,23,{y:148,shirt:0}),patrol('punk',1535,25,{y:148,shirt:1}),
      patrol('suit',1580,65,{elite:true,y:96}),patrol('bruiser',1605,33),
      patrol('punk',1841,17,{shirt:1}),patrol('punk',1940,25,{shirt:2}),patrol('thrower',2050,18),
      {kind:'shield',x:2160,min:2066,max:2190,elite:true},
      patrol('punk',2350,24,{shirt:0}),patrol('punk',2792,10,{shirt:2,encounterRole:'evacuate',refugeX:2799}),
      patrol('punk',2822,14,{shirt:1,encounterRole:'evacuate',refugeX:2826}),
      patrol('bruiser',2927,25),patrol('punk',3030,12,{shirt:2}),
      {kind:'foreman',x:3430,min:3185,max:3600,gate:true}
    ],
    encounters: { steam:{start:2762,end:2868,safeX:2947,shelf:{left:2780,right:2846,y:152}} },
    hints:[[0,'沿运煤道穿过三处岗哨，铁锤工头在最东侧主炉台。'],
      [730,'前方是熔渣沟。从货箱跳上炉前栈桥，或者直接跳过断口。'],
      [1340,'持枪护卫守在阀门铁架顶层，旁边有强化拳套。东侧压机升起后可从下方穿过。'],
      [2390,'吊篮停靠时可上篮，随它横过炉前地槽。'],
      [3080,'主炉台在前方。面向横扫按 L 格挡，工头举锤时留意地面震波。']]
  },
  {
    name:'冷却泵站',sign:'POMPOWNIA',theme:'canal',width:PUMP_WIDTH,
    machines:[{kind:'basket',id:'canal-ferry',from:1075,to:1241}],
    landmarks:[{x:375,label:'回水管廊'},{x:1015,label:'冷却渠西岸'},{x:1320,label:'巡检栈桥'},
      {x:1970,label:'分流阀室'},{x:2630,label:'泵组平台'},{x:3835,label:'泵站东闸'}],
    ...terrainWithGaps(PUMP_WIDTH,[[1060,1256],[2370,2446,'current']]),
    platforms:[
      {left:850,right:921,y:159,kind:'crate'},
      {left:938,right:1148,y:105,kind:'bridge'},
      {left:1158,right:1325,y:111,kind:'bridge'},
      {left:1360,right:1475,y:153,kind:'crate'},
      {left:2310,right:2495,y:150,kind:'bridge'},
      rackDeck(2745,2990,155)
    ],
    ducts:[{left:1950,right:2030,bottom:183}],
    boxes:[192,700,1650,2290,3160,3715].map(x=>({x,drop:'bread'})),
    items:[{kind:'staff',x:95,y:FLOOR_Y},{kind:'bread',x:1295,y:111},
      {kind:'glove',x:1264,y:111},{kind:'axe',x:1505,y:FLOOR_Y},
      {kind:'bread',x:2360,y:150},{kind:'gun',x:2850,y:155},
      {kind:'bread',x:3655,y:FLOOR_Y}],
    enemies:[
      patrol('punk',249,23,{shirt:0}),patrol('brawler',365,42),patrol('punk',510,46,{shirt:1}),
      patrol('punk',610,35,{shirt:2}),patrol('bruiser',785,35),
      patrol('punk',1435,20,{y:153,shirt:2}),patrol('shield',1565,52),
      patrol('punk',1699,23,{shirt:1}),patrol('punk',1800,42,{shirt:0}),
      patrol('punk',2077,18,{shirt:2}),{kind:'suit',x:2365,min:2345,max:2369},
      patrol('punk',2520,20,{shirt:0}),patrol('bruiser',2580,51),patrol('punk',2742,34,{shirt:2}),
      patrol('punk',2791,22,{y:155,shirt:1}),patrol('thrower',2900,52,{y:155}),
      patrol('punk',3070,47,{shirt:2}),patrol('bruiser',3223,29),patrol('brawler',3370,52),
      patrol('punk',3473,23,{shirt:1}),patrol('suit',3550,41),patrol('punk',3790,29,{shirt:0}),
      patrol('shield',3925,64,{elite:true,gate:true})
    ],
    encounters: { floats:[
      {id:'canal-float-a',x:994,y:198,width:37,stop:1132,speed:1.42},
      {id:'canal-float-b',x:1039,y:197,width:37,stop:1219,speed:1.79}
    ] },
    hints:[[0,'锅炉后方是冷却泵站。沿回水管廊往东，到冷却渠选择渡口。'],
      [725,'等吊篮停靠再走上去。也可以在空中再按一次空格，跳上有补给的巡检栈桥。'],
      [932,'朝西岸的空木箱走，把它们推下水，再跳上去。也能继续搭吊篮。'],
      [1290,'两条路在东岸汇合。阀室管道较低，按住 S 爬过去。'],
      [2220,'排水槽里有急流。跳上维修栈桥过槽，泵组平台上还有一把手枪。'],
      [3590,'夜班转运场在闸门外。先击败带标记的持盾工。']]
  },
  {
    name:'夜班转运场',sign:'PRZEŁADUNEK',theme:'transfer',width:TRANSFER_WIDTH,
    machines:[{kind:'cart',id:'transfer-cart',from:1216,to:1370},
      {kind:'press',id:'transfer-press',x:1840,top:106}],
    landmarks:[{x:400,label:'夜班收货口'},{x:1280,label:'运料车轨道'},
      {x:1785,label:'双层转运架'},{x:2425,label:'装卸月台'},
      {x:3240,label:'探照灯走廊'},{x:4270,label:'调度闸门'}],
    ...terrainWithGaps(TRANSFER_WIDTH,[[2470,2560],[3250,3320,'roller']]),
    platforms:[{left:590,right:730,y:154,kind:'crate'},
      rackDeck(1448,1705,130),rackDeck(1530,2034,81),
      {left:2070,right:2190,y:141,kind:'bridge'},
      {left:2410,right:2585,y:155,kind:'bridge'},
      {left:3200,right:3350,y:153,kind:'bridge'},rackDeck(4090,4340,145)],
    ducts:[{left:3540,right:3620,bottom:183}],
    boxes:[180,770,1100,2275,2690,3090,3755,3985].map(x=>({x,drop:'bread'})),
    items:[{kind:'axe',x:102,y:FLOOR_Y},{kind:'bread',x:2195,y:FLOOR_Y},
      {kind:'glove',x:1930,y:81},{kind:'staff',x:1995,y:81},
      {kind:'bread',x:2540,y:155},{kind:'gun',x:2900,y:FLOOR_Y},
      {kind:'bread',x:4180,y:145}],
    enemies:[
      patrol('punk',249,26,{shirt:0}),patrol('punk',350,54,{shirt:2}),patrol('bruiser',475,44),
      patrol('punk',636,23,{y:154,shirt:1}),patrol('suit',819,51),patrol('shield',975,35),
      patrol('punk',1460,40,{shirt:2,encounterRole:'ladderBase'}),
      patrol('punk',1500,35,{shirt:0,encounterRole:'ladderClimber'}),
      patrol('punk',1740,27,{y:81,shirt:1}),patrol('brawler',1750,97),
      patrol('punk',1970,32,{shirt:2,y:81}),patrol('punk',2035,55,{shirt:1}),
      patrol('suit',2350,49),patrol('bruiser',2650,56),
      patrol('punk',2735,24,{shirt:0}),patrol('punk',3148,25,{shirt:2}),
      {kind:'thrower',x:3245,min:3202,max:3249},
      patrol('brawler',3415,52),patrol('punk',3692,29,{shirt:1}),patrol('shield',3885,42),
      patrol('brawler',4092,24),patrol('thrower',4250,62,{y:145,elite:true}),
      patrol('suit',4465,50,{elite:true,gate:true})
    ],
    encounters: { ladder:{left:1448,right:1705,y:130} },
    hints:[[0,'总控机房在转运场东面。顺着夜班收货线找到运料车。'],
      [1050,'跳上运料车，到东端后再跳，空中补跳可上转运架。地面也有路。'],
      [1680,'上层走道能越过压梁。走地面就按住 S 爬过，也能借压梁打退追兵。'],
      [2330,'从月台上方的短桥跨过两处地槽。'],
      [3110,'探照灯下方有滚刀。踩上短桥，或跳过有黄黑标线的槽口。'],
      [4020,'留意转运架上的投掷手。击败地面的守门人就能进入总控机房。']]
  },
  {
    name:'总控机房',sign:'STEROWNIA',theme:'control',width:CONTROL_WIDTH,
    machines:[{kind:'press',id:'control-interlock',x:780}],
    landmarks:[{x:380,label:'断路器列柜'},{x:820,label:'安全联锁区'},
      {x:1520,label:'仪表走廊'},{x:2320,label:'主控台'},
      {x:2925,label:'总电源隔离门'}],
    ...terrainWithGaps(CONTROL_WIDTH,[[1620,1696]]),
    platforms:[{left:1110,right:1230,y:154,kind:'crate'},
      {left:1580,right:1740,y:144,kind:'bridge'},
      rackDeck(2010,2185,155)],
    ducts:[{left:1300,right:1385,bottom:183}],
    boxes:[203,610,1020,1810,2140].map(x=>({x,drop:'bread'})),
    items:[{kind:'staff',x:110,y:FLOOR_Y},{kind:'glove',x:1195,y:154},
      {kind:'axe',x:2090,y:155},{kind:'bread',x:2275,y:FLOOR_Y},
      {kind:'gun',x:2355,y:FLOOR_Y}],
    enemies:[
      patrol('punk',273,30,{shirt:0}),patrol('punk',339,17,{shirt:1}),patrol('shield',404,53,{elite:true}),
      patrol('punk',506,28,{shirt:2}),patrol('punk',567,14,{shirt:0}),patrol('bruiser',678,26),
      patrol('brawler',895,60),patrol('punk',972,15,{shirt:1}),patrol('punk',1080,22,{shirt:2}),
      patrol('suit',1155,41,{y:154}),patrol('punk',1259,17,{shirt:1}),
      patrol('punk',1430,19,{shirt:0}),patrol('punk',1536,27,{shirt:2}),patrol('punk',1638,24,{y:144,shirt:1}),
      patrol('punk',1760,23,{shirt:0}),patrol('bruiser',1880,56,{elite:true}),
      patrol('shield',1968,24,{encounterRole:'scrapShield'}),
      patrol('punk',2044,16,{y:155,shirt:2}),patrol('punk',2045,18,{shirt:1}),
      patrol('thrower',2120,48,{y:155,encounterRole:'scrapThrower'}),patrol('punk',2204,16,{shirt:0}),
      {kind:'overseer',x:2860,min:2550,max:3185}
    ],
    encounters: { scrap:{left:1870,right:1992,deckEdge:2010,deckY:155} },
    hints:[[0,'穿过联锁区，抵达主控台。压梁亮灯时提前趴下。'],
      [1480,'走仪表走廊上方的栈桥。决战前可以补充体力或更换武器。'],
      [2420,'装甲监工举盾时可绕后或用重击破盾。冲撞过后有一段反击机会。']]
  }
];
