'use strict';

const easePit = t => t*t*(3-2*t);

function fallingPitPose(actor, trap, tick) {
  const side = actor.pitFall?.side || actor.pitSide || -actor.face;
  const foot = pitContactHeight(trap,actor.x,actor.kind ? foeRadius(actor.kind) : BODY_RADIUS,tick);
  const fall = Math.sqrt(clamp((actor.y-FLOOR_Y)/Math.max(5,foot-FLOOR_Y),0,1));
  return { mode:side*actor.face < 0 ? 'forward' : 'backward', progress:.55*fall, turn:0,
    blend:easePit(clamp(1.6*fall,0,1)) };
}

function reactionPitActor(body, tick) {
  const {actor,trap,x,y,side,start} = body;
  const direction = -side;
  const age = clamp((tick-start)/trap.reactionTicks,0,1);
  const swing = easePit(age);
  let across = direction*8*swing;
  let down = 54*age**1.46;
  let turn = .38*direction*swing;
  switch(trap.kind) {
    case 'spikes': {
      const slip = Math.max(0,(age-.17)/.83);
      const catchHeel = Math.sin(Math.PI*Math.min(1,age/.22));
      down = -2.8*catchHeel+58*slip**1.45;
      across = direction*(2*catchHeel + 9*easePit(slip));
      turn = direction*(.13*catchHeel+.63*easePit(slip));
      break;
    }
    case 'slag':
      across = direction*(2.1*age + 8*swing);
      down = 58*(1-(1-age)**1.52);
      turn = direction*.23*swing;
      break;
    case 'current':
      across = direction*10*easePit(Math.min(1,age*2.5))+26*age;
      down = 58*age**1.35;
      turn = .57*swing;
      break;
    case 'roller':
      across = direction*6*easePit(Math.min(1,age*2.8))+22*swing;
      down = 73*age**1.52-4*Math.sin(Math.PI*Math.min(1,age*4));
      turn = 1.68*swing;
      break;
  }
  const inset = .01 + 1.99*swing;
  const px=clamp(x+across,trap.left+inset,trap.right-inset);
  // At age zero the drawing has the same anatomical pose as the last falling frame.
  const progress=.55+.45*swing;
  return {...actor,x:px,y:y+down,pitPose:{
    mode:direction*actor.face>=0 ? 'forward' : 'backward',progress,turn,
    alpha:age>.87 ? 1-easePit((age-.87)/.13) : 1,
    hot:trap.kind==='slag' ? Math.min(.36,.09+age*.47) : 0
  }};
}
