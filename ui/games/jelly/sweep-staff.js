/* 金箍棒的旋制模型。棍身、端面和金纹分别用半透明材质显形。 */
const JellyStaff = (() => {
  'use strict';
  const { length, profile, project } = JellySweep;
  const sections = 56;
  // 每一圈的轴向位置与半径；原模型径向减半，纹饰坐标沿用整套金箍。
  const rings = [
    [0, 0.235], [0.036, 0.294], [0.067, 0.327], [0.102, 0.338], [0.145, 0.338],
    [0.173, 0.310], [0.216, 0.303], [0.247, 0.324], [0.290, 0.324], [0.316, 0.305],
    [0.635, 0.305], [0.663, 0.326], [0.714, 0.326], [0.747, 0.291], [0.798, 0.288],
    [0.820, 0.307], [0.865, 0.307], [0.900, 0.272], [0.937, 0.252]
  ];
  const vertexShader = `#version 300 es
precision highp float;
in vec3 aLocal;
in vec3 aNormal;
in vec3 aParam;
uniform vec3 uTail,uAxis,uY,uZ;
uniform float uScale,uGround,uFocal;
out vec3 vPosition,vNormal,vParam,vLocal;
void main(){
    vec3 p=uTail+uScale*(aLocal.x*uAxis+aLocal.y*uY+aLocal.z*uZ);
    float w=uFocal-p.z;
    gl_Position=vec4(p.x*uFocal/6.,(1.-uGround/12.)*w-p.y*uFocal/12.,(80.25*w-40.)/79.75,w);
    vPosition=p;
    vNormal=aNormal.x*uAxis+aNormal.y*uY+aNormal.z*uZ;
    vParam=aParam;
    vLocal=aLocal;
}`;
  const fragmentShader = `#version 300 es
precision highp float;
in vec3 vPosition,vNormal,vParam,vLocal;
uniform float uFocal,uOpacity;
uniform vec4 uReveal;
out vec4 frag;
float ink(float d,float w){return 1.-smoothstep(w,w+max(fwidth(d)*.70,.002),abs(d));}
void main(){
    float s=vParam.x, angle=vParam.y, d=min(s,9.45-s);
    vec3 N=normalize(vNormal),V=normalize(vec3(0.,0.,uFocal)-vPosition);
    vec3 L=normalize(vec3(-.36,-.74,.76)),L2=normalize(vec3(.85,.60,.65));
    float nl=max(0.,dot(N,L)), nv=clamp(dot(N,V),0.,1.);
    float rim=pow(1.-nv,2.05);
    float spec=pow(max(0.,dot(N,normalize(L+V))),36.);
    float spec2=pow(max(0.,dot(N,normalize(L2+V))),16.);
    float belt=1.-smoothstep(.884,.935,d);
    float sky=belt*.08+.23*max(0.,-N.y);
    vec3 gold=mix(vec3(.50,.237,.055),vec3(.99,.78,.367),clamp(.22+.75*nl+sky,0.,1.));
    vec3 lacquer=mix(vec3(.69,.205,.052),vec3(1.,.63,.225),clamp(.21+.78*nl,0.,1.));
    vec3 col=mix(lacquer,gold,belt);
    float metalStripe=ink(d-.112,.030)+ink(d-.268,.017)+ink(d-.691,.026)+ink(d-.847,.014);
    float phi=angle*6.2831853;
    float design=0.;
    if(d>.319 && d<.65 && vParam.z<.5) {
        float u=(d-.319)/.331;
        float w=3.*phi+(s>4.725 ? -.28:.28);
        float curl=.49+.27*sin(w)+.09*sin(w*2.+.45);
        design=(ink(u-curl,.039)+.58*ink(u-curl-.17,.023))*smoothstep(0.,.10,u)*(1.-smoothstep(.90,1.,u));
    }
    float grip=smoothstep(1.40,1.55,s)*(1.-smoothstep(2.14,2.31,s));
    float binding=grip*ink(sin(s*25.+phi),.105); float rings=ink(abs(s-2.72)-.085,.021)+ink(abs(s-6.73)-.074,.017); col=mix(col,vec3(.99,.77,.36),.75*min(1.,rings));
    if(vParam.z>.5) {
        vec2 disc=vLocal.yz/.1175;
        float r=length(disc), a=atan(disc.y,disc.x);
        design=clamp(ink(r-.81,.028)+ink(r-.64,.035)+ink(r-(.34+.13*cos(3.*a+2.1*r)),.045),0.,1.);
        metalStripe=0.;
        gold=mix(vec3(.61,.314,.076),vec3(.97,.745,.32),.26+.64*nl);
        col=gold;
    }
    col=mix(col,vec3(1.,.865,.48),clamp(.66*metalStripe+.74*design+.46*binding,0.,.92));
    float upper=dot(N,normalize(vec3(-.64,-.77,0.))); float side=.57+.43*tanh(4.*upper); float rail=exp(-pow((nv-.66)/.115,2.))*side*(1.-belt); float fringe=(1.-smoothstep(.055,.31,nv))*(1.-.45*belt); float light=clamp(.86*spec+.34*spec2+.82*rim+.92*rail+.70*fringe,0.,1.);
    col=mix(col,vec3(1.,.942,.736),light);
    // Opacity lives in local coordinates so the veil remains still when the strike is held.
    float axial=clamp(s/9.45,0.,1.);
    float towardHead=smoothstep(.19,.90,axial);
    float eddy=dot(vec3(.46,.33,.21),vec3(
      sin(s*1.27+1.22*sin(phi*1.3-.44*s)),
      sin(s*2.48-.73*cos(phi+.64*s)),
      cos(s*.68+2.18*phi)));
    float mist=smoothstep(-.55,.78,eddy);
    float thread=1.-smoothstep(.045,.31,abs(sin(phi+.55*s+.31*sin(s*1.32))));
    float edge=1.-smoothstep(.055,.40,nv);
    float patina=clamp(metalStripe+design,0.,1.);
    vec3 spectral=mix(vec3(1.,.73,.38),vec3(1.,.91,.68),clamp(.32*nl+.68*edge+.28*rail,0.,1.));
    col=mix(col,spectral,.68*(1.-belt)+.33*belt);
    float skin=mix(.067,.145,towardHead)+mist*mix(.022,.048,towardHead);
    skin+=thread*mix(.026,.052,towardHead);
    skin+=(.14*rim+.15*edge+.12*rail+.048*spec+.040*min(1.,rings))*
          mix(.66,1.,towardHead)*mix(.65,1.,mist);
    float cuff=mix(.13,.235,towardHead)+(.078*nl+.11*rim+.075*edge+.055*spec+.22*patina)*mix(.50,1.,towardHead);
    float alpha=mix(skin,cuff,belt);
    float etched=clamp(max(max(edge,.9*rim),max(.85*patina+binding*.15,rail*.70)),0.,1.);
    if(vParam.z>.5){
      float radial=length(vLocal.yz)/.1175;
      float lip=smoothstep(.86,.99,radial);
      etched=max(lip,clamp(design*.91,0.,1.));
      alpha=mix(.105,.185,towardHead)+
            (.33*design+.22*lip+.06*spec+.028*nl)*mix(.58,1.,towardHead);
      col=mix(col,vec3(1.,.90,.64),.33+.35*lip);
    }
    vec2 reveal=mix(uReveal.zw,uReveal.xy,smoothstep(.09,.92,axial));
    float material=mix(reveal.y,reveal.x,etched);
    alpha=clamp(alpha,0.,.74)*uOpacity*material;
    frag=vec4(col*alpha,alpha);
}`;

  function mesh() {
    const collar = rings.map(([s, r]) => [s * profile.collarLengthScale, r * 0.5, s]);
    const surface = [...collar, ...collar.slice().reverse().map(([s, r, u]) => [length - s, r, length - u])];
    const vertices = [];
    function vertex([s, radius, u], i, slope) {
      const t = i / sections, angle = t * Math.PI * 2;
      const cos = Math.cos(angle), sin = Math.sin(angle), norm = Math.hypot(1, slope);
      return [s, radius * cos, radius * sin, -slope / norm, cos / norm, sin / norm, u, t, 0];
    }
    for (let j = 0; j < surface.length - 1; j++) {
      const a = surface[j], b = surface[j + 1], slope = (b[1] - a[1]) / (b[0] - a[0]);
      for (let i = 0; i < sections; i++) {
        const p = vertex(a, i, slope), q = vertex(b, i, slope);
        const r = vertex(b, i + 1, slope), t = vertex(a, i + 1, slope);
        vertices.push(...p, ...q, ...r, ...p, ...r, ...t);
      }
    }
    for (const end of [0, length]) {
      const normal = end === 0 ? -1 : 1;
      for (let i = 0; i < sections; i++) {
        vertices.push(end, 0, 0, normal, 0, 0, end, 0, 1);
        for (const j of [i, i + 1]) {
          const angle = j / sections * Math.PI * 2;
          vertices.push(end, profile.faceRadius * Math.cos(angle), profile.faceRadius * Math.sin(angle),
            normal, 0, 0, end, 0, 1);
        }
      }
    }
    return new Float32Array(vertices);
  }

  function compile(gl, type, source) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      gl.deleteShader(shader);
      return null;
    }
    return shader;
  }

  function setup(gl) {
    const vs = compile(gl, gl.VERTEX_SHADER, vertexShader);
    const fs = compile(gl, gl.FRAGMENT_SHADER, fragmentShader);
    if (!vs || !fs) {
      if (vs) gl.deleteShader(vs);
      if (fs) gl.deleteShader(fs);
      return null;
    }
    const program = gl.createProgram();
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      gl.deleteProgram(program);
      return null;
    }
    gl.useProgram(program);
    const data = mesh(), buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    ['aLocal', 'aNormal', 'aParam'].forEach((name, i) => {
      const loc = gl.getAttribLocation(program, name);
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, 3, gl.FLOAT, false, 36, i * 12);
    });
    const names = ['uTail', 'uAxis', 'uY', 'uZ', 'uScale', 'uGround', 'uFocal', 'uOpacity', 'uReveal'];
    const uniforms = Object.fromEntries(names.map(name => [name, gl.getUniformLocation(program, name)]));
    gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
    gl.clearColor(0, 0, 0, 0);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    return { gl, uniforms, count: data.length / 9 };
  }

  let layer, renderer;
  function init() {
    layer = document.createElement('canvas');
    layer.width = 504;
    layer.height = 1008;
    const gl = layer.getContext('webgl2', { alpha: true, antialias: true, premultipliedAlpha: true });
    if (!gl) return;
    layer.addEventListener('webglcontextlost', event => { event.preventDefault(); renderer = null; });
    layer.addEventListener('webglcontextrestored', () => { renderer = setup(gl); });
    renderer = setup(gl);
  }

  function drawCanvas(ctx, p, cw, ch, reveal) {
    // 无 WebGL 时沿同一组三维端面投影，保留远近比例、透明度和挥棒时机。
    const ends = [
      { point: p.tail, outline: reveal[2], body: reveal[3], end: 0, dir: 1 },
      { point: p.head, outline: reveal[0], body: reveal[1], end: length, dir: -1 }
    ].sort((a, b) => a.point.zoom - b.point.zoom);
    const [far, near] = ends;
    ctx.save();
    ctx.scale(cw, ch);
    const radius = point => profile.shaftRadius * point.zoom * p.scale;
    const shade = ctx.createLinearGradient(far.point.x, far.point.y, near.point.x, near.point.y);
    shade.addColorStop(0, 'rgba(231,182,113,' + 0.15 * far.body + ')');
    shade.addColorStop(1, 'rgba(255,212,145,' + 0.29 * near.body + ')');
    ctx.fillStyle = shade;
    ctx.beginPath();
    ctx.moveTo(far.point.x, far.point.y - radius(far.point));
    ctx.lineTo(near.point.x, near.point.y - radius(near.point));
    ctx.lineTo(near.point.x, near.point.y + radius(near.point));
    ctx.lineTo(far.point.x, far.point.y + radius(far.point));
    ctx.closePath();
    ctx.fill();
    for (const end of ends) {
      for (const [distance, r] of [[0.82, 0.307], [0.36, 0.305], [0.102, 0.338], [0, 0.235]]) {
        const s = end.end + end.dir * distance * profile.collarLengthScale;
        ctx.beginPath();
        for (let i = 0; i <= 32; i++) {
          const angle = p.roll + i * Math.PI / 16;
          const world = p.world.map((v, j) => v + p.scale * (s * p.axis[j] +
            r * 0.5 * (p.up[j] * Math.cos(angle) + p.front[j] * Math.sin(angle))));
          const pt = project(world, p.ground);
          if (i === 0) ctx.moveTo(pt.x, pt.y);
          else ctx.lineTo(pt.x, pt.y);
        }
        ctx.closePath();
        if (distance === 0) { ctx.fillStyle = 'rgba(255,207,134,' + end.body * 0.15 + ')'; ctx.fill(); }
        ctx.strokeStyle = 'rgba(255,222,166,' + end.outline * 0.56 + ')';
        ctx.lineWidth = 0.008 * end.point.zoom * p.scale;
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  function draw(ctx, p, cw, ch, reveal) {
    if (!layer) init();
    if (!renderer || renderer.gl.isContextLost()) {
      drawCanvas(ctx, p, cw, ch, reveal);
      return;
    }
    const { gl, uniforms: u, count } = renderer;
    const cos = Math.cos(p.roll), sin = Math.sin(p.roll);
    gl.uniform3fv(u.uTail, p.world);
    gl.uniform3fv(u.uAxis, p.axis);
    gl.uniform3fv(u.uY, p.up.map((v, i) => v * cos + p.front[i] * sin));
    gl.uniform3fv(u.uZ, p.front.map((v, i) => v * cos - p.up[i] * sin));
    gl.uniform1f(u.uScale, p.scale);
    gl.uniform1f(u.uGround, p.ground);
    gl.uniform1f(u.uFocal, p.focal);
    gl.uniform1f(u.uOpacity, 1);
    gl.uniform4fv(u.uReveal, reveal);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.drawArrays(gl.TRIANGLES, 0, count);
    ctx.drawImage(layer, 0, 0, 12 * cw, 24 * ch);
  }
  return { draw };
})();
