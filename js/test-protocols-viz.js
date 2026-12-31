/* BIOMOTOR Testing Library – protocol visuals (v281).
   Self-made 2D animations (SVG) and a 3D mannequin view (three.js from motion-lab/, loaded only when asked).
   No outside images or videos are used: every figure, course and prop is drawn here from numbers.
   Pose model: side view, figure about 100 units tall, pelvis is the root.
     t  = trunk angle from vertical (+ leans forward)         h = thigh angle from straight down (+ forward)
     k  = knee bend (+)                                         f = foot pitch from flat (+ toes up)
     s  = upper-arm angle from straight down (+ forward)        e = elbow bend (+ forearm goes forward/up)
     a  = leg abduction, u = arm abduction (seen in front and 3D views)
   Suffix L / R = left / right side. air = height above the ground. x = forward travel. */
(function(){
'use strict';
const L={thigh:24,shank:23,foot:8,trunk:29,neck:5,head:6.5,ua:16,fa:15,hipW:5,shW:9};
const BASE={x:0,air:0,t:0,nk:0,hL:0,kL:0,fL:0,aL:0,hR:0,kR:0,fR:0,aR:0,sL:0,eL:8,uL:4,sR:0,eR:8,uR:4,rot:0};
const D2R=Math.PI/180,sin=d=>Math.sin(d*D2R),cos=d=>Math.cos(d*D2R);

/* forward kinematics: returns 3D points {x,y,z}; x forward, y up, z left(+)/right(-) */
function fk(p){p=Object.assign({},BASE,p);const J={};const P={x:p.x,y:0,z:0};J.pelvis=P;
 const tU={x:sin(p.t),y:cos(p.t)};J.neck={x:P.x+L.trunk*tU.x,y:P.y+L.trunk*tU.y,z:0};
 const hd=p.t+p.nk;J.head={x:J.neck.x+(L.neck+L.head)*sin(hd),y:J.neck.y+(L.neck+L.head)*cos(hd),z:0};
 for(const S of ['L','R']){const sd=S==='L'?1:-1;const h=p['h'+S],k=p['k'+S],a=p['a'+S],f=p['f'+S];
  const hip={x:P.x,y:P.y,z:sd*L.hipW};
  const th={x:sin(h)*cos(a),y:-cos(h)*cos(a),z:sd*sin(a)};const kn={x:hip.x+L.thigh*th.x,y:hip.y+L.thigh*th.y,z:hip.z+L.thigh*th.z};
  const sh=h-k;const sv={x:sin(sh)*cos(a),y:-cos(sh)*cos(a),z:sd*sin(a)};const an={x:kn.x+L.shank*sv.x,y:kn.y+L.shank*sv.y,z:kn.z+L.shank*sv.z};
  const to={x:an.x+L.foot*cos(f),y:an.y+L.foot*sin(f),z:an.z};
  J['hip'+S]=hip;J['knee'+S]=kn;J['ankle'+S]=an;J['toe'+S]=to;
  const s=p['s'+S],e=p['e'+S],u=p['u'+S];const shp={x:J.neck.x-1.5*tU.x,y:J.neck.y-1.5*tU.y,z:sd*L.shW};
  const av={x:sin(s)*cos(u),y:-cos(s)*cos(u),z:sd*sin(u)};const el={x:shp.x+L.ua*av.x,y:shp.y+L.ua*av.y,z:shp.z+L.ua*av.z};
  const fv={x:sin(s+e)*cos(u),y:-cos(s+e)*cos(u),z:sd*sin(u)};const wr={x:el.x+L.fa*fv.x,y:el.y+L.fa*fv.y,z:el.z+L.fa*fv.z};
  J['sh'+S]=shp;J['elbow'+S]=el;J['wrist'+S]=wr}
 /* whole-body rotation in the side plane (rot, degrees) about the pelvis – used for lying poses */
 if(p.rot){const c=cos(p.rot),s=sin(p.rot);for(const k in J){if(k==='pelvis')continue;const q=J[k],dx=q.x-P.x,dy=q.y-P.y;J[k]={x:P.x+dx*c+dy*s,y:P.y-dx*s+dy*c,z:q.z}}}
 /* put the lowest point on the ground, then lift by air */
 let mn=Infinity;for(const k in J){const q=J[k];const off=/ankle/.test(k)?3:/head/.test(k)?L.head:/wrist/.test(k)?1.5:/pelvis/.test(k)?4:/toe/.test(k)?0.6:0;mn=Math.min(mn,q.y-off)}
 const dy=(p.py!=null?p.py:(p.gy||0)-mn)+p.air;for(const k in J)J[k]={x:J[k].x,y:J[k].y+dy,z:J[k].z};return J}

/* ---------- animation library ---------- */
const sm=x=>x*x*(3-2*x);
function poseAt(A,tt){const fr=A.fr;if(fr.length===1)return Object.assign({},A.base||{},fr[0][1]);const u=((tt%A.dur)+A.dur)%A.dur/A.dur;
 let i=0;while(i<fr.length-1&&fr[i+1][0]<=u)i++;const a=fr[i],b=fr[(i+1)%fr.length];const t0=a[0],t1=i+1<fr.length?b[0]:1;const w=t1>t0?sm((u-t0)/(t1-t0)):0;
 const pa=Object.assign({},A.base||{},a[1]),pb=Object.assign({},A.base||{},b[1]);const o={};
 new Set([...Object.keys(pa),...Object.keys(pb)]).forEach(k=>{const va=pa[k]!=null?pa[k]:BASE[k]!=null?BASE[k]:0,vb=pb[k]!=null?pb[k]:BASE[k]!=null?BASE[k]:0;o[k]=(typeof va==='number'&&typeof vb==='number')?va+(vb-va)*w:(w<.5?va:vb)});return o}
const ST={};                                             /* standing */
const RUN=[[0,{t:12,hL:45,kL:70,fL:10,hR:-25,kR:40,fR:-30,sL:-45,eL:90,sR:50,eR:85}],[.25,{t:12,hL:15,kL:20,hR:0,kR:100,fR:-10,sL:-10,eL:85,sR:15,eR:80,air:3}],
 [.5,{t:12,hR:45,kR:70,fR:10,hL:-25,kL:40,fL:-30,sR:-45,eR:90,sL:50,eL:85}],[.75,{t:12,hR:15,kR:20,hL:0,kL:100,fL:-10,sR:-10,eR:85,sL:15,eL:80,air:3}]];
const WALK=[[0,{hL:22,kL:3,fL:12,hR:-15,kR:8,fR:-12,sL:-14,sR:16}],[.25,{hL:5,kL:5,hR:5,kR:40,sL:0,sR:0}],[.5,{hR:22,kR:3,fR:12,hL:-15,kL:8,fL:-12,sR:-14,sL:16}],[.75,{hR:5,kR:5,hL:5,kL:40,sL:0,sR:0}]];
const SQ=(d,x)=>Object.assign({t:d*0.42,hL:d*0.95,kL:d*1.9,hR:d*0.95,kR:d*1.9,fL:0,fR:0},x||{});
const A={
 stand:{dur:3,fr:[[0,{sL:2,sR:-2}],[.5,{sL:-1,sR:1,t:1}]]},
 walk:{dur:1.3,fr:WALK,ground:1},
 run:{dur:.62,fr:RUN,ground:1},
 sprint:{dur:.5,fr:RUN.map(([u,p])=>[u,Object.assign({},p,{t:18,hL:p.hL*1.25,hR:p.hR*1.25,sL:p.sL*1.4,sR:p.sR*1.4})]),ground:1.6},
 cmj:{dur:2.6,fr:[[0,{sL:0,sR:0}],[.2,{sL:-40,sR:-40,eL:5,eR:5}],[.36,SQ(48,{sL:-55,sR:-55,eL:5,eR:5})],[.46,{t:5,sL:160,sR:160,eL:5,eR:5,fL:-45,fR:-45}],[.56,{air:26,sL:170,sR:170,fL:-40,fR:-40,eL:5,eR:5}],[.68,{air:0,sL:150,sR:150,fL:-35,fR:-35}],[.78,SQ(30,{sL:40,sR:40})],[1,{}]]},
 cmjh:{dur:2.6,base:{sL:0,sR:0,eL:120,eR:120,uL:20,uR:20},fr:[[0,{}],[.3,SQ(45)],[.44,{fL:-45,fR:-45}],[.56,{air:22,fL:-40,fR:-40}],[.7,{air:0}],[.8,SQ(28)],[1,{}]]},
 sj:{dur:3,base:{sL:0,sR:0,eL:120,eR:120,uL:20,uR:20},fr:[[0,{}],[.2,SQ(45)],[.5,SQ(45)],[.6,{fL:-45,fR:-45}],[.7,{air:20,fL:-40,fR:-40}],[.82,{air:0}],[.9,SQ(25)],[1,{}]]},
 vjreach:{dur:2.8,prop:['wall'],fr:[[0,{sR:175,eR:0}],[.25,SQ(45,{sL:-50,sR:-50})],[.42,{fL:-45,fR:-45,sL:150,sR:178,eR:0}],[.55,{air:24,sL:120,sR:178,eR:0,fL:-40,fR:-40}],[.7,{air:0,sL:30,sR:60}],[.8,SQ(25)],[1,{sR:175,eR:0}]]},
 sbj:{dur:3,ground:0,fr:[[0,{}],[.2,SQ(40,{t:35,sL:-60,sR:-60})],[.34,{t:40,x:8,hL:-20,hR:-20,fL:-45,fR:-45,sL:150,sR:150}],[.5,{x:45,air:16,t:25,hL:70,kL:60,hR:70,kR:60,sL:90,sR:90}],[.66,{x:80,air:0,t:40,hL:80,kL:110,hR:80,kR:110,sL:60,sR:60}],[.9,{x:80,t:30,hL:60,kL:90,hR:60,kR:90,sL:40,sR:40}],[1,{x:80}]],travel:1},
 dropjump:{dur:2.8,prop:['box'],fr:[[0,{x:-26,gy:22}],[.18,{x:-14,gy:22,hR:30,kR:20}],[.32,{x:4,gy:0,air:6,fL:-25,fR:-25,sL:-20,sR:-20}],[.4,SQ(30,{x:6,sL:-40,sR:-40})],[.5,{x:6,air:24,fL:-40,fR:-40,sL:150,sR:150}],[.66,{x:6,air:0}],[.76,SQ(26,{x:6})],[1,{x:6}]]},
 hop:{dur:1.6,ground:0,base:{hR:20,kR:70,sL:-20,sR:20},fr:[[0,{x:0}],[.2,{x:0,hL:40,kL:70,t:25,sL:-40,sR:-40}],[.45,{x:30,air:12,hL:-10,kL:10,fL:-30}],[.7,{x:60,air:0,hL:40,kL:60,t:20}],[1,{x:60}]],travel:1},
 rj:{dur:1.2,base:{sL:10,sR:10,eL:60,eR:60},fr:[[0,{kL:10,kR:10,fL:-30,fR:-30}],[.2,{air:14,fL:-35,fR:-35}],[.45,{air:0,kL:20,kR:20,hL:10,hR:10}],[.5,{kL:20,kR:20,hL:10,hR:10}],[.7,{air:14,fL:-35,fR:-35}],[.95,{air:0,kL:20,kR:20,hL:10,hR:10}]]},
 tuck:{dur:1.3,fr:[[0,SQ(20,{sL:-30,sR:-30})],[.25,{air:16,hL:95,kL:120,hR:95,kR:120,sL:60,sR:60,eL:60,eR:60}],[.5,{air:0}],[.62,SQ(20)],[.85,{air:16,hL:95,kL:120,hR:95,kR:120,sL:60,sR:60,eL:60,eR:60}],[1,SQ(20,{sL:-30,sR:-30})]]},
 land:{dur:3,prop:['box30'],fr:[[0,{x:-26,gy:30}],[.2,{x:-10,gy:30,hR:30,kR:20}],[.36,{x:10,gy:0,air:5}],[.46,SQ(42,{x:12,sL:40,sR:40})],[.56,{x:30,air:20,sL:160,sR:160}],[.72,{x:42,air:0}],[.82,SQ(30,{x:44})],[1,{x:44}]]},
 squat:{dur:3.2,prop:['barBack'],base:{sL:-50,eL:140,sR:-50,eR:140,uL:30,uR:30},fr:[[0,{}],[.45,SQ(58,{sL:-40,sR:-40})],[.55,SQ(58,{sL:-40,sR:-40})],[1,{}]]},
 ohs:{dur:3.2,base:{sL:165,sR:165,eL:0,eR:0,uL:20,uR:20},fr:[[0,{}],[.45,SQ(58,{t:18})],[.55,SQ(58,{t:18})],[1,{}]]},
 slsq:{dur:3,base:{hR:40,kR:30,sL:80,sR:80,eL:0,eR:0},fr:[[0,{}],[.45,{t:18,hL:55,kL:85,hR:55,kR:30}],[.55,{t:18,hL:55,kL:85,hR:55,kR:30}],[1,{}]]},
 deadlift:{dur:3.2,prop:['barHand'],base:{eL:0,eR:0},fr:[[0,{t:58,hL:55,kL:70,hR:55,kR:70,sL:-58,sR:-58}],[.45,{}],[.55,{}],[1,{t:58,hL:55,kL:70,hR:55,kR:70,sL:-58,sR:-58}]]},
 imtp:{dur:1.4,prop:['barHand','rack'],base:{t:22,hL:22,kL:35,hR:22,kR:35,sL:-22,sR:-22,eL:0,eR:0},fr:[[0,{}],[.5,{t:21,kL:33,kR:33}],[1,{}]]},
 bench:{dur:2.8,prop:['bench','barPress'],base:{rot:-90,py:24,hL:-5,kL:85,hR:-5,kR:85,fL:-90,fR:-90,uL:40,uR:40},fr:[[0,{sL:90,sR:90,eL:0,eR:0}],[.45,{sL:-25,sR:-25,eL:115,eR:115}],[.55,{sL:-25,sR:-25,eL:115,eR:115}],[1,{sL:90,sR:90,eL:0,eR:0}]]},
 pushup:{dur:2.2,base:{rot:74,hL:0,hR:0,fL:-10,fR:-10,uL:15,uR:15},fr:[[0,{sL:74,sR:74,eL:0,eR:0}],[.45,{rot:86,sL:10,sR:10,eL:100,eR:100}],[.55,{rot:86,sL:10,sR:10,eL:100,eR:100}],[1,{sL:74,sR:74,eL:0,eR:0}]]},
 situp:{dur:2,base:{hL:135,kL:95,hR:135,kR:95,fL:40,fR:40,sL:-30,sR:-30,eL:150,eR:150,uL:30,uR:30},fr:[[0,{t:-85}],[.45,{t:-10}],[.55,{t:-10}],[1,{t:-85}]]},
 flexor:{dur:3,base:{t:-30,hL:135,kL:95,hR:135,kR:95,fL:40,fR:40,sL:-20,sR:-20,eL:150,eR:150,uL:30,uR:30},prop:['wedge'],fr:[[0,{}],[.5,{t:-31}],[1,{}]]},
 sideplank:{dur:3,view:'front',base:{rot:0},fr:[[0,{}],[1,{}]]},
 plank:{dur:3,base:{rot:80,hL:0,hR:0,fL:-10,fR:-10,sL:80,sR:80,eL:100,eR:100},fr:[[0,{}],[.5,{rot:79}],[1,{}]]},
 sorensen:{dur:3,prop:['benchHigh'],base:{rot:90,py:28,hL:0,hR:0,fL:-10,fR:-10,sL:40,sR:40,eL:130,eR:130,uL:40,uR:40},fr:[[0,{t:0}],[.5,{t:-2}],[1,{t:0}]]},
 hang:{dur:3,prop:['barHang'],base:{sL:-12,sR:-12,eL:172,eR:172,uL:12,uR:12,kL:20,kR:20,hL:5,hR:5,fL:-50,fR:-50,air:44},fr:[[0,{}],[.5,{air:43.5}],[1,{}]]},
 pullup:{dur:2.4,prop:['barHang'],base:{kL:30,kR:30,hL:10,hR:10,fL:-50,fR:-50},fr:[[0,{air:20,sL:178,sR:178,eL:5,eR:5,uL:15,uR:15}],[.45,{air:44,sL:-12,sR:-12,eL:172,eR:172,uL:12,uR:12}],[.55,{air:44,sL:-12,sR:-12,eL:172,eR:172,uL:12,uR:12}],[1,{air:20,sL:178,sR:178,eL:5,eR:5,uL:15,uR:15}]]},
 grip:{dur:1.6,prop:['dyno'],base:{sR:0,eR:5},fr:[[0,{eR:5}],[.5,{eR:12}],[1,{eR:5}]]},
 mbthrow:{dur:2.6,prop:['wallSeat','ball'],base:{rot:0,t:-8,hL:90,kL:0,hR:90,kR:0,fL:85,fR:85},fr:[[0,{sL:40,sR:40,eL:130,eR:130,ball:0}],[.25,{sL:30,sR:30,eL:150,eR:150,ball:0}],[.42,{sL:90,sR:90,eL:0,eR:0,ball:0}],[.9,{sL:60,sR:60,eL:20,eR:20,ball:1}],[1,{sL:40,sR:40,eL:130,eR:130,ball:0}]]},
 stork:{dur:3,base:{hR:5,kR:95,sL:20,sR:20,eL:120,eR:120,uL:35,uR:35},fr:[[0,{fL:-25}],[.5,{fL:-28,t:1}],[1,{fL:-25}]]},
 flamingo:{dur:3,prop:['beamLow'],base:{hR:-10,kR:120,sR:-25,eR:60,sL:5,uL:40},fr:[[0,{}],[.5,{uL:44,t:2}],[1,{}]]},
 sls:{dur:3,base:{hR:15,kR:60,sL:30,sR:30,eL:110,eR:110},fr:[[0,{}],[.5,{t:2}],[1,{}]]},
 bess:{dur:3,base:{hL:8,hR:-8,sL:20,sR:20,eL:110,eR:110},fr:[[0,{}],[.5,{t:2}],[1,{}]]},
 ybal:{dur:4,prop:['ytape'],base:{sL:10,sR:10,uL:30,uR:30},fr:[[0,{}],[.35,{t:25,hL:50,kL:70,hR:70,kR:5,fR:-5}],[.5,{t:25,hL:50,kL:70,hR:70,kR:5,fR:-5}],[.7,{}],[.85,{t:35,hL:60,kL:80,hR:-35,kR:5}],[1,{}]]},
 beam:{dur:2.4,prop:['beamLow'],base:{uL:70,uR:70},fr:WALK.map(([u,p])=>[u,Object.assign({},p,{hL:-p.hL*.5,hR:-p.hR*.5,x:-u*20})]),travel:1},
 sidejump:{dur:1,view:'front',prop:['line'],base:{sL:20,sR:20,eL:60,eR:60},fr:[[0,{x:0,kL:20,kR:20,hL:10,hR:10}],[.25,{x:0,air:10,z:-12}],[.5,{kL:20,kR:20,hL:10,hR:10,z:-24}],[.75,{air:10,z:-12}],[1,{kL:20,kR:20,hL:10,hR:10,z:0}]]},
 platetap:{dur:1,view:'front',prop:['table'],base:{t:20,sL:40,eL:60,uL:-10},fr:[[0,{sR:40,eR:60,uR:35}],[.5,{sR:40,eR:60,uR:-35}],[1,{sR:40,eR:60,uR:35}]]},
 ruler:{dur:2.4,prop:['ruler'],base:{sR:40,eR:50},fr:[[0,{ru:0}],[.3,{ru:0}],[.55,{ru:1}],[1,{ru:1}]]},
 screenrt:{dur:1.6,prop:['screen'],base:{t:10,sL:30,eL:70,sR:40,eR:60},fr:[[0,{eR:60,lit:0}],[.4,{eR:60,lit:0}],[.5,{eR:30,lit:1}],[.7,{eR:30,lit:1}],[1,{eR:60,lit:0}]]},
 cycle:{dur:.9,prop:['bike'],base:{py:50,t:38,sL:55,sR:55,eL:15,eR:15},fr:[[0,{hL:68,kL:110,fL:5,hR:28,kR:35,fR:-20}],[.25,{hL:55,kL:65,fL:-5,hR:22,kR:80,fR:-25}],[.5,{hR:68,kR:110,fR:5,hL:28,kL:35,fL:-20}],[.75,{hR:55,kR:65,fR:-5,hL:22,kL:80,fL:-25}]]},
 step:{dur:2,prop:['stepBox'],fr:[[0,{}],[.25,{hL:75,kL:95,fL:0,x:2}],[.5,{x:20,gy:16}],[.75,{x:2,hR:-10,kR:10,gy:0}],[1,{}]]},
 treadmill:{dur:.62,prop:['treadmill'],fr:RUN,gyPlus:8,ground:1},
 nordic:{dur:4,prop:['strap'],base:{fL:180,fR:180,sL:40,sR:40,eL:90,eR:90},fr:[[0,{t:0,hL:0,kL:90,hR:0,kR:90}],[.7,{t:65,hL:65,kL:155,hR:65,kR:155,sL:110,sR:110,eL:40,eR:40}],[.8,{t:80,hL:78,kL:168,hR:78,kR:168,sL:170,sR:170,eL:0,eR:0}],[1,{t:0,hL:0,kL:90,hR:0,kR:90}]]},
 sitreach:{dur:3,prop:['srbox'],base:{hL:90,kL:0,hR:90,kR:0,fL:85,fR:85,eL:0,eR:0},fr:[[0,{t:-10,sL:80,sR:80}],[.5,{t:40,sL:90,sR:90}],[.65,{t:40,sL:90,sR:90}],[1,{t:-10,sL:80,sR:80}]]},
 backsaver:{dur:3,prop:['srbox'],base:{hL:90,kL:0,fL:85,hR:160,kR:150,fR:60,eL:0,eR:0},fr:[[0,{t:-10,sL:80,sR:80}],[.5,{t:38,sL:90,sR:90}],[.65,{t:38,sL:90,sR:90}],[1,{t:-10,sL:80,sR:80}]]},
 thomas:{dur:4,prop:['table'],base:{rot:-90,py:24,hR:150,kR:130,fR:60,sL:0,sR:150,eR:90},fr:[[0,{hL:0,kL:90,fL:-60}],[.5,{hL:14,kL:62,fL:-50}],[.65,{hL:14,kL:62,fL:-50}],[1,{hL:0,kL:90,fL:-60}]]},
 lunge:{dur:3,prop:['wall2'],base:{x:-14,hR:-25,kR:60,fR:-40,sL:60,sR:60,eL:30,eR:30},fr:[[0,{hL:30,kL:35}],[.5,{hL:40,kL:85,t:5}],[1,{hL:30,kL:35}]]},
 slr:{dur:3,base:{rot:-90,sL:5,sR:5,fR:0},fr:[[0,{hL:0,kL:0,fL:0}],[.5,{hL:75,kL:0,fL:-5}],[.65,{hL:75,kL:0,fL:-5}],[1,{hL:0,kL:0,fL:0}]]},
 supine:{dur:3,base:{rot:-90,fL:0,fR:0,sL:5,sR:5},fr:[[0,{}],[.5,{t:1}],[1,{}]]},
 squeeze:{dur:2,prop:['cuff'],base:{rot:-90,gy:0,hL:135,kL:90,hR:135,kR:90,fL:40,fR:40,sL:5,sR:5},fr:[[0,{}],[.5,{aL:-2,aR:-2}],[1,{}]]},
 seated:{dur:4,prop:['chair'],base:{hL:90,kL:90,hR:90,kR:90,sL:30,sR:30,eL:60,eR:60,gy:0},fr:[[0,{}],[.5,{t:1}],[1,{}]]},
 kneeext:{dur:2.6,prop:['chairHigh'],base:{hL:90,hR:90,kR:90,sL:30,sR:30,eL:60,eR:60},fr:[[0,{kL:90}],[.5,{kL:5}],[.65,{kL:5}],[1,{kL:90}]]},
 stadio:{dur:3,prop:['stadio'],fr:[[0,{}],[.5,{}],[1,{}]]},
 posture:{dur:3,prop:['plumb'],fr:[[0,{}],[.5,{t:1}],[1,{}]]},
 tape:{dur:3,prop:['tapeWaist'],fr:[[0,{sL:10,sR:10,uL:25,uR:25}],[1,{sL:10,sR:10,uL:25,uR:25}]]},
 armspan:{dur:3,view:'front',prop:['wallSpan'],fr:[[0,{uL:88,uR:88,eL:0,eR:0}],[1,{uL:88,uR:88,eL:0,eR:0}]]},
 skinfold:{dur:2,prop:['caliper'],base:{sL:20,eL:80,sR:30,eR:70},fr:[[0,{}],[1,{}]]},
 scale:{dur:3,prop:['scale'],fr:[[0,{}],[1,{}]]},
 spiro:{dur:3,prop:['spiro','chair'],base:{hL:90,kL:90,hR:90,kR:90,sR:20,eR:120,sL:20,eL:60,gy:0},fr:[[0,{t:0}],[.3,{t:-5}],[.6,{t:10}],[1,{t:0}]]},
 lactate:{dur:3,prop:['drop'],base:{sL:30,eL:70,sR:30,eR:75},fr:[[0,{}],[1,{}]]},
 bp:{dur:3,prop:['chair','cuffArm'],base:{hL:90,kL:90,hR:90,kR:90,sL:20,eL:70,sR:10,eR:80,gy:0},fr:[[0,{}],[1,{}]]},
 goni:{dur:3.5,prop:['gon'],base:{rot:-90,fR:0,sL:5,sR:5},fr:[[0,{hL:0,kL:0,fL:0}],[.5,{hL:115,kL:120,fL:-30}],[.65,{hL:115,kL:120,fL:-30}],[1,{hL:0,kL:0,fL:0}]]},
};
/* side plank (front view): body straight and tilted, on one forearm */
A.sideplank={dur:3,view:'front',base:{},fr:[[0,{}],[1,{}]],custom:'sideplank'};

/* ---------- 2D drawing ---------- */
const C={body:'var(--text,#222)',far:'color-mix(in srgb,var(--text,#222) 38%,transparent)',acc:'var(--accent,#f26a1b)',muted:'var(--muted,#888)',line:'var(--line,#ddd)'};
function seg(a,b,w,c){return `<line x1="${a[0].toFixed(1)}" y1="${a[1].toFixed(1)}" x2="${b[0].toFixed(1)}" y2="${b[1].toFixed(1)}" stroke="${c}" stroke-width="${w}" stroke-linecap="round"/>`}
function propSvg(k,J,P,pr,v){const g=120;const X=q=>pr(q)[0],Y=q=>pr(q)[1];const mid=(a,b)=>[(X(a)+X(b))/2,(Y(a)+Y(b))/2];const s=[];const side=v==='side';
 switch(k){
  case 'box':s.push(`<rect x="${pr({x:-40,y:0,z:0})[0]}" y="${g-22}" width="${side?22:40}" height="22" fill="none" stroke="${C.muted}" stroke-width="1.5"/>`);break;
  case 'box30':s.push(`<rect x="${pr({x:-40,y:0,z:0})[0]}" y="${g-30}" width="${side?26:40}" height="30" fill="none" stroke="${C.muted}" stroke-width="1.5"/>`);break;
  case 'stepBox':s.push(`<rect x="${pr({x:10,y:0,z:0})[0]}" y="${g-16}" width="${side?24:40}" height="16" fill="none" stroke="${C.muted}" stroke-width="1.5"/>`);break;
  case 'wall':case 'wall2':{const x=pr({x:k==='wall2'?14:8,y:0,z:0})[0];s.push(`<line x1="${x}" y1="${g}" x2="${x}" y2="${g-130}" stroke="${C.muted}" stroke-width="2"/>`);if(k==='wall')for(let i=0;i<7;i++)s.push(`<line x1="${x}" y1="${g-82-i*7}" x2="${x-5}" y2="${g-82-i*7}" stroke="${C.muted}" stroke-width="1"/>`);break}
  case 'barBack':{const n=pr(J.neck);s.push(`<circle cx="${n[0]-(side?2:0)}" cy="${n[1]+2}" r="${side?4.5:2}" fill="none" stroke="${C.acc}" stroke-width="2"/>`);if(!side)s.push(seg([n[0]-34,n[1]+2],[n[0]+34,n[1]+2],3,C.acc));break}
  case 'barHand':case 'barPress':{const w=mid(J.wristL,J.wristR);if(side){s.push(`<circle cx="${w[0]}" cy="${w[1]}" r="6" fill="none" stroke="${C.acc}" stroke-width="2.5"/>`)}else s.push(seg([w[0]-34,w[1]],[w[0]+34,w[1]],3,C.acc));break}
  case 'rack':s.push(`<line x1="${pr({x:14,y:0,z:0})[0]}" y1="${g}" x2="${pr({x:14,y:0,z:0})[0]}" y2="${g-70}" stroke="${C.muted}" stroke-width="2" stroke-dasharray="3 3"/>`);break;
  case 'bench':s.push(`<rect x="${pr({x:-40,y:0,z:0})[0]}" y="${g-20}" width="50" height="4" fill="${C.muted}"/><line x1="${pr({x:-30,y:0,z:0})[0]}" y1="${g-16}" x2="${pr({x:-30,y:0,z:0})[0]}" y2="${g}" stroke="${C.muted}" stroke-width="2"/><line x1="${pr({x:4,y:0,z:0})[0]}" y1="${g-16}" x2="${pr({x:4,y:0,z:0})[0]}" y2="${g}" stroke="${C.muted}" stroke-width="2"/>`);break;
  case 'benchHigh':s.push(`<rect x="${pr({x:-50,y:0,z:0})[0]}" y="${g-24}" width="48" height="4" fill="${C.muted}"/><line x1="${pr({x:-40,y:0,z:0})[0]}" y1="${g-20}" x2="${pr({x:-40,y:0,z:0})[0]}" y2="${g}" stroke="${C.muted}" stroke-width="2"/><line x1="${pr({x:-8,y:0,z:0})[0]}" y1="${g-20}" x2="${pr({x:-8,y:0,z:0})[0]}" y2="${g}" stroke="${C.muted}" stroke-width="2"/>`);break;
  case 'barHang':{const y=Math.min(Y(J.wristL),Y(J.wristR));s.push(seg([pr({x:-30,y:0,z:-30})[0],y],[pr({x:30,y:0,z:30})[0],y],3,C.acc));break}
  case 'dyno':{const w=pr(J.wristR);s.push(`<rect x="${w[0]-3}" y="${w[1]-2}" width="6" height="11" rx="2" fill="none" stroke="${C.acc}" stroke-width="2"/>`);break}
  case 'wallSeat':s.push(`<line x1="${pr({x:-9,y:0,z:0})[0]}" y1="${g}" x2="${pr({x:-9,y:0,z:0})[0]}" y2="${g-60}" stroke="${C.muted}" stroke-width="2"/>`);break;
  case 'ball':{const w=mid(J.wristL,J.wristR),b=P.ball||0;const bx=w[0]+b*120,by=w[1]-b*(30-30*b)+b*25;s.push(`<circle cx="${bx}" cy="${Math.min(by,g-5)}" r="5" fill="${C.acc}"/>`);break}
  case 'beamLow':s.push(`<rect x="${pr({x:-60,y:0,z:-8})[0]}" y="${g}" width="${side?110:16}" height="3" fill="${C.muted}"/>`);break;
  case 'ytape':s.push(`<line x1="${pr({x:0,y:0,z:0})[0]}" y1="${g+1}" x2="${pr({x:52,y:0,z:0})[0]}" y2="${g+1}" stroke="${C.acc}" stroke-width="2" stroke-dasharray="4 3"/><line x1="${pr({x:0,y:0,z:0})[0]}" y1="${g+1}" x2="${pr({x:-45,y:0,z:0})[0]}" y2="${g+1}" stroke="${C.acc}" stroke-width="2" stroke-dasharray="4 3"/>`);break;
  case 'line':s.push(`<line x1="${pr({x:0,y:0,z:-12})[0]}" y1="${g+2}" x2="${pr({x:0,y:0,z:-12})[0]}" y2="${g-6}" stroke="${C.acc}" stroke-width="2"/>`);break;
  case 'table':s.push(side?`<rect x="${pr({x:-45,y:0,z:0})[0]}" y="${g-26}" width="70" height="4" fill="${C.muted}"/><line x1="${pr({x:-40,y:0,z:0})[0]}" y1="${g-22}" x2="${pr({x:-40,y:0,z:0})[0]}" y2="${g}" stroke="${C.muted}" stroke-width="2"/><line x1="${pr({x:20,y:0,z:0})[0]}" y1="${g-22}" x2="${pr({x:20,y:0,z:0})[0]}" y2="${g}" stroke="${C.muted}" stroke-width="2"/>`:`<rect x="${pr({x:0,y:0,z:50})[0]}" y="${g-58}" width="100" height="4" fill="${C.muted}"/><circle cx="${pr({x:0,y:0,z:28})[0]}" cy="${g-61}" r="4" fill="none" stroke="${C.acc}" stroke-width="2"/><circle cx="${pr({x:0,y:0,z:-28})[0]}" cy="${g-61}" r="4" fill="none" stroke="${C.acc}" stroke-width="2"/>`);break;
  case 'ruler':{const w=pr(J.wristR);const ru=P.ru||0;s.push(`<rect x="${w[0]+2}" y="${w[1]-34+ru*16}" width="3" height="40" fill="${C.acc}"/>`);break}
  case 'screen':{s.push(`<rect x="${pr({x:30,y:0,z:0})[0]}" y="${g-62}" width="6" height="30" fill="none" stroke="${C.muted}" stroke-width="2"/><circle cx="${pr({x:33,y:0,z:0})[0]}" cy="${g-47}" r="4" fill="${P.lit>.5?C.acc:'none'}" stroke="${C.acc}"/>`);break}
  case 'bike':{const cx=pr({x:4,y:0,z:0})[0];s.push(`<circle cx="${cx-26}" cy="${g-11}" r="11" fill="none" stroke="${C.muted}" stroke-width="1.5"/><circle cx="${cx+30}" cy="${g-11}" r="11" fill="none" stroke="${C.muted}" stroke-width="1.5"/><line x1="${cx-26}" y1="${g-11}" x2="${cx}" y2="${g-22}" stroke="${C.muted}" stroke-width="1.5"/><line x1="${cx}" y1="${g-22}" x2="${cx+30}" y2="${g-11}" stroke="${C.muted}" stroke-width="1.5"/><line x1="${cx}" y1="${g-22}" x2="${pr(J.pelvis)[0]}" y2="${pr(J.pelvis)[1]+3}" stroke="${C.muted}" stroke-width="1.5"/><line x1="${cx+30}" y1="${g-11}" x2="${cx+24}" y2="${g-62}" stroke="${C.muted}" stroke-width="1.5"/>`);break}
  case 'treadmill':s.push(`<rect x="${pr({x:-40,y:0,z:0})[0]}" y="${g-2}" width="80" height="6" rx="3" fill="none" stroke="${C.muted}" stroke-width="1.5"/><line x1="${pr({x:36,y:0,z:0})[0]}" y1="${g}" x2="${pr({x:42,y:0,z:0})[0]}" y2="${g-62}" stroke="${C.muted}" stroke-width="1.5"/>`);break;
  case 'strap':s.push(`<line x1="${X(J.ankleL)-2}" y1="${Y(J.ankleL)}" x2="${X(J.ankleL)-12}" y2="${g}" stroke="${C.acc}" stroke-width="2"/>`);break;
  case 'srbox':{const t=pr(J.toeL);s.push(`<rect x="${t[0]}" y="${g-24}" width="20" height="24" fill="none" stroke="${C.muted}" stroke-width="1.5"/><line x1="${t[0]}" y1="${g-24}" x2="${t[0]+38}" y2="${g-24}" stroke="${C.acc}" stroke-width="2"/>`);break}
  case 'wedge':s.push(`<polygon points="${pr({x:-42,y:0,z:0})[0]},${g} ${pr({x:-4,y:0,z:0})[0]},${g} ${pr({x:-4,y:0,z:0})[0]},${g-2} ${pr({x:-30,y:0,z:0})[0]},${g-22}" fill="none" stroke="${C.muted}" stroke-width="1.5"/>`);break;
  case 'cuff':{const m=mid(J.kneeL,J.kneeR);s.push(`<ellipse cx="${m[0]}" cy="${m[1]}" rx="4" ry="${side?3:5}" fill="${C.acc}"/>`);break}
  case 'chair':case 'chairHigh':{const p=pr(J.pelvis),h=k==='chairHigh'?40:24;s.push(`<rect x="${p[0]-12}" y="${p[1]+3}" width="18" height="3" fill="${C.muted}"/><line x1="${p[0]-11}" y1="${p[1]+6}" x2="${p[0]-11}" y2="${g}" stroke="${C.muted}" stroke-width="2"/><line x1="${p[0]+5}" y1="${p[1]+6}" x2="${p[0]+5}" y2="${g}" stroke="${C.muted}" stroke-width="2"/><line x1="${p[0]-12}" y1="${p[1]+3}" x2="${p[0]-12}" y2="${p[1]-28}" stroke="${C.muted}" stroke-width="2"/>`);break}
  case 'stadio':{const x=pr({x:-8,y:0,z:0})[0],hd=pr(J.head);s.push(`<line x1="${x}" y1="${g}" x2="${x}" y2="${g-118}" stroke="${C.muted}" stroke-width="2"/><line x1="${x}" y1="${hd[1]-7}" x2="${hd[0]+10}" y2="${hd[1]-7}" stroke="${C.acc}" stroke-width="2"/>`);for(let i=0;i<12;i++)s.push(`<line x1="${x}" y1="${g-i*10}" x2="${x+3}" y2="${g-i*10}" stroke="${C.muted}" stroke-width="1"/>`);break}
  case 'plumb':{const x=pr({x:2,y:0,z:0})[0];s.push(`<line x1="${x}" y1="${g-120}" x2="${x}" y2="${g-2}" stroke="${C.acc}" stroke-width="1" stroke-dasharray="3 2"/><polygon points="${x-3},${g-6} ${x+3},${g-6} ${x},${g}" fill="${C.acc}"/>`);break}
  case 'tapeWaist':{const p=pr(J.pelvis),n=pr(J.neck);const y=p[1]+(n[1]-p[1])*.28;s.push(`<ellipse cx="${p[0]}" cy="${y}" rx="${side?8:10}" ry="2" fill="none" stroke="${C.acc}" stroke-width="2"/>`);break}
  case 'wallSpan':s.push(`<line x1="${pr({x:0,y:0,z:-60})[0]}" y1="${g-80}" x2="${pr({x:0,y:0,z:60})[0]}" y2="${g-80}" stroke="${C.muted}" stroke-width="1" stroke-dasharray="4 2"/>`);break;
  case 'caliper':{const w=pr(J.wristR);s.push(`<path d="M${w[0]} ${w[1]} l8 -4 m-8 4 l8 4" stroke="${C.acc}" stroke-width="2" fill="none"/>`);break}
  case 'scale':s.push(`<rect x="${pr({x:-10,y:0,z:-10})[0]}" y="${g-3}" width="${side?24:26}" height="4" rx="1" fill="${C.acc}"/>`);break;
  case 'spiro':{const h=pr(J.head);s.push(`<rect x="${h[0]+6}" y="${h[1]-1}" width="14" height="4" rx="2" fill="none" stroke="${C.acc}" stroke-width="2"/>`);break}
  case 'drop':{const w=pr(J.wristL);s.push(`<circle cx="${w[0]+2}" cy="${w[1]-3}" r="2.4" fill="#d22"/>`);break}
  case 'cuffArm':{const e=mid(J.shL,J.elbowL);s.push(`<rect x="${e[0]-3}" y="${e[1]-3}" width="6" height="7" fill="none" stroke="${C.acc}" stroke-width="2"/>`);break}
  case 'gon':{const k2=pr(J.kneeL);s.push(`<circle cx="${k2[0]}" cy="${k2[1]}" r="9" fill="none" stroke="${C.acc}" stroke-width="1.5" stroke-dasharray="2 2"/>`);break}
 }return s.join('')}
/* v322: gear(c) of a movement gives shapes (lines, balls, rings, water) in the space of the figure; both views draw them */
function gearOf(A0,tt,J,P){if(!A0.gear)return [];const u=(((tt%A0.dur)+A0.dur)%A0.dur)/A0.dur;const M=A0._at||(A0._at={});const at={J:w=>M[w]||(M[w]=fk(poseAt(A0,A0.dur*w)))};
 try{return A0.gear({J,P,u,at}).flatMap(x=>Array.isArray(x)&&typeof x[0]!=='string'?x:[x])}catch(e){return []}}
const GC={a:C.acc,m:C.muted,b:C.body,w:'#3b8ad9'};
const ringPts=(p,r,ax,n)=>Array.from({length:n},(_,i)=>{const a=i/n*2*Math.PI,c=r*Math.cos(a),d=r*Math.sin(a);return ax==='y'?{x:p.x+c,y:p.y,z:p.z+d}:ax==='x'?{x:p.x,y:p.y+c,z:p.z+d}:{x:p.x+c,y:p.y+d,z:p.z}});
function gearSvg(G,pr,v){const o=[],w=[];G.forEach(g=>{const k=g[0];if(k==='l')o.push(seg(pr(g[1]),pr(g[2]),g[3],GC[g[4]]||C.muted));else if(k==='s'){const p=pr(g[1]);o.push(`<circle cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="${g[2]}" fill="${GC[g[3]]||C.acc}"/>`)}
  else if(k==='r'){const c=pr(g[1]);if(g[3]==='x'&&v==='side')o.push(`<ellipse cx="${c[0].toFixed(1)}" cy="${c[1].toFixed(1)}" rx="${(g[2]*.28).toFixed(1)}" ry="${g[2]}" fill="none" stroke="${GC[g[4]]}" stroke-width="1.8"/>`);else if(g[3]==='y')o.push(`<ellipse cx="${c[0].toFixed(1)}" cy="${c[1].toFixed(1)}" rx="${g[2]}" ry="${(g[2]*.22).toFixed(1)}" fill="none" stroke="${GC[g[4]]}" stroke-width="1.8"/>`);else if(g[3]==='z'&&v==='front')o.push(seg([c[0],c[1]-g[2]],[c[0],c[1]+g[2]],2,GC[g[4]]));else o.push(`<circle cx="${c[0].toFixed(1)}" cy="${c[1].toFixed(1)}" r="${g[2]}" fill="none" stroke="${GC[g[4]]}" stroke-width="1.8"/>`)}
  else if(k==='w'){const y=120-g[1],x=g[2]!=null&&v==='side'?120+g[2]-40:-300;w.push(`<rect x="${x}" y="${y}" width="900" height="${400}" fill="rgba(59,138,217,.20)"/><line x1="${x}" y1="${y}" x2="600" y2="${y}" stroke="#3b8ad9" stroke-width="1.6"/>`)}});return [o.join(''),w.join('')]}
function svgFrame(A0,tt,view){const v=view||A0.view||'side';const P=poseAt(A0,tt);const J=fk(P);const g=120;
 let ox=120;if(A0.travel)ox=80;const zf=P.z||0;
 const pr=q=>v==='front'?[ox+(-q.z-zf)*1.0,g-q.y]:[ox+q.x,g-q.y];const prP=q=>v==='front'?[ox-q.z,g-q.y]:[ox+q.x,g-q.y];
 let out=`<line x1="-300" y1="${g}" x2="540" y2="${g}" stroke="${C.line}" stroke-width="1.5"/>`;
 if(A0.ground){const sp=A0.ground;const off=((tt*sp*60)%20);for(let x=-off-100;x<340;x+=20)out+=`<line x1="${x}" y1="${g+3}" x2="${x+8}" y2="${g+3}" stroke="${C.line}" stroke-width="1.5"/>`}
 (A0.prop||[]).forEach(k=>{out+=propSvg(k,J,P,/^(line|table|wallSpan|beamLow|scale)$/.test(k)?prP:pr,v)});
 if(A0.custom==='sideplank'){const b=Math.sin(tt*2)*.6;const F=[150,g-1],H=[60,g-24+b],Sh=[60,g-46+b];out=`<line x1="-300" y1="${g}" x2="540" y2="${g}" stroke="${C.line}" stroke-width="1.5"/>`;
  out+=seg(F,[105,g-12+b/2],4,C.body)+seg([105,g-12+b/2],[106,g-11],0,C.body)+seg([105,g-12+b/2],Sh,4.5,C.body)+`<circle cx="${50}" cy="${g-53+b}" r="${L.head}" fill="var(--card,#fff)" stroke="${C.body}" stroke-width="3"/>`+seg(Sh,[62,g-2],3.5,C.body)+seg([62,g-2],[48,g-1],3.5,C.body)+seg(Sh,[80,g-28+b],3,C.far)+seg([80,g-28+b],[96,g-18+b],3,C.far);return out}
 const far=v==='side'?'R':null;
 const limb=(S,c)=>{const w=c===C.body?4:3.5;return seg(pr(J['hip'+S]),pr(J['knee'+S]),w,c)+seg(pr(J['knee'+S]),pr(J['ankle'+S]),w,c)+seg(pr(J['ankle'+S]),pr(J['toe'+S]),w-1,c)};
 const arm=(S,c)=>{const w=c===C.body?3.5:3;return seg(pr(J['sh'+S]),pr(J['elbow'+S]),w,c)+seg(pr(J['elbow'+S]),pr(J['wrist'+S]),w,c)};
 const cl=S=>v==='side'?(S===far?C.far:C.body):C.body;
 out+=limb('R',cl('R'))+arm('R',cl('R'));
 if(v==='front')out+=seg(pr(J.hipL),pr(J.hipR),4,C.body)+seg(pr(J.shL),pr(J.shR),4,C.body);
 out+=seg(pr(J.pelvis),pr(J.neck),4.5,C.body);
 const hd=pr(J.head);out+=`<circle cx="${hd[0].toFixed(1)}" cy="${hd[1].toFixed(1)}" r="${L.head}" fill="var(--card,#fff)" stroke="${C.body}" stroke-width="3"/>`;
 out+=limb('L',cl('L'))+arm('L',cl('L'));
 const gg=gearOf(A0,tt,J,P);if(gg.length){const [s1,s2]=gearSvg(gg,pr,v);out+=s1+s2}
 return out}
/* frame box: every frame of the movement (and the ground) stays in view */
const VB={};function vbox(key,v){const id=key+'|'+v;if(VB[id])return VB[id];const A0=A[key]||A.stand;let x0=1e9,x1=-1e9,y0=1e9,y1=120;
 for(let i=0;i<24;i++){const P=poseAt(A0,A0.dur*i/24),J=fk(P);const ox=A0.travel?80:120,zf=P.z||0;for(const k in J){const q=J[k];const px=v==='front'?ox+(-q.z-zf):ox+q.x,py=120-q.y;x0=Math.min(x0,px);x1=Math.max(x1,px);y0=Math.min(y0,py-(k==='head'?L.head:0));if(A0.gear)y1=Math.max(y1,py)}
  gearOf(A0,A0.dur*i/24,J,P).forEach(g=>{const e=(q,r)=>{if(!q)return;const px=v==='front'?ox+(-q.z-zf):ox+q.x,py=120-q.y;x0=Math.min(x0,px-r);x1=Math.max(x1,px+r);y0=Math.min(y0,py-r)};if(g[0]==='l'){e(g[1],g[3]/2);e(g[2],g[3]/2)}else if(g[0]!=='w')e(g[1],g[0]==='r'&&(g[3]==='y'?v==='front':0)?g[2]:g[2])})}
 x0-=22;x1+=22;y0-=14;y1+=10;let w=x1-x0,h=y1-y0;if(w<190){x0-=(190-w)/2;w=190}const want=240/140;if(w/h<want){const nw=h*want;x0-=(nw-w)/2;w=nw}else{const nh=w/want;y0-=nh-h;h=nh}
 return VB[id]=[x0,y0,w,h].map(n=>+n.toFixed(1)).join(' ')}
/* animated SVG element: returns html, start with TPV.play(el) */
function svg(key,o){o=o||{};const A0=A[key]||A.stand;const v=o.view||A0.view||'side';return `<svg class="tpv" data-anim="${key}" data-view="${v}" viewBox="${vbox(key,v)}" role="img" aria-label="${o.label||'Animated demonstration'}" style="width:100%;max-width:${o.w||420}px;display:block">${svgFrame(A0,0)}</svg>`}

/* ---------- top-view course diagrams (metres) ---------- */
const CO={
 line:d=>({w:d+10,h:8,gates:[[0,4],[d,4]].concat(d>=20?[[10,4]]:[]),path:[[-1,4,0.6],[d+4,4]],lab:[[d/2,7.5,d+' m']],spd:'sprint'}),
 flying:d=>({w:d+30,h:8,gates:[[20,4],[20+d,4]],zone:[[0,20,'run-in 20 m']],path:[[0,4,.4],[d+26,4]],lab:[[20+d/2,7.5,'timed '+d+' m']]}),
 shuttle20:()=>({w:26,h:10,cones:[[3,3],[3,7],[23,3],[23,7]],lines:[[3,1,3,9],[23,1,23,9]],path:[[3,5,.3],[23,5,.3],[3,5,.3],[23,5,.3]],lab:[[13,9.4,'20 m – run on each beep']],loop:1}),
 yoyo:()=>({w:32,h:10,cones:[[2,5],[7,5],[27,5]],lines:[[7,1,7,9],[27,1,27,9]],zone:[[2,5,'5 m active recovery']],path:[[7,5,.1],[27,5,.1],[7,5,.1],[2,5,.4],[7,5,.4]],lab:[[17,9.4,'2 × 20 m shuttle, then 10 s recovery']],loop:1}),
 ift:()=>({w:46,h:10,lines:[[3,1,3,9],[43,1,43,9]],zones:[[0,6],[20,23],[40,46]],path:[[3,5,.1],[43,5,.1],[3,5,.1],[43,5,1.2]],lab:[[23,9.4,'40 m shuttle, 30 s run / 15 s walk, 3 m zones']],loop:1}),
 pro:()=>({w:14,h:10,cones:[[2,5],[7,5],[12,5]],lines:[[2,1,2,9],[7,1,7,9],[12,1,12,9]],path:[[7,5,.5],[12,5,.15],[2,5,.15],[7,5,.6]],lab:[[7,9.4,'5 yd – 10 yd – 5 yd']]}),
 ttest:()=>({w:14,h:14,cones:[[7,2],[7,12],[2.4,12],[11.6,12]],path:[[7,2,.5],[7,12,.1],[2.4,12,.1],[11.6,12,.1],[7,12,.1],[7,2,.6]],lab:[[7,1,'start A'],[9.4,7,'10 yd'],[7,13.4,'5 yd each side']]}),
 illinois:()=>({w:14,h:12,cones:[[2,1],[12,1],[2,11],[12,11],[7,3.4],[7,4.8],[7,6.2],[7,7.6]],path:[[2,1,.5],[2,11,.05],[7,9],[7,3.4],[6.2,4.1],[7.8,4.8],[6.2,5.5],[7.8,6.2],[6.2,6.9],[7.8,7.6],[7,8.4],[7,3.4,.05],[12,1,.05],[12,11,.6]],lab:[[7,11.9,'10 m × 5 m, 4 centre cones 3.3 m apart']]}),
 f505:()=>({w:22,h:8,gates:[[15,4]],lines:[[20,1,20,7],[5,1,5,7]],path:[[5,4,.5],[20,4,.1],[10,4,.5]],lab:[[17.5,7.5,'turn 5 m past the gate'],[10,1,'10 m run-in']]}),
 reactive:()=>({w:16,h:14,cones:[[2,12],[14,12],[8,2]],screen:[8,13.5],path:[[8,2,.6],[8,7,.2],[2,12,.6]],lab:[[8,1,'start'],[8,13.9,'turn on the cue']]}),
 rsa:()=>({w:36,h:8,gates:[[0,4],[30,4]],path:[[0,4,.3],[30,4,.6],[33,4,.2],[0,4,.4]],lab:[[15,7.5,'30 m sprint, walk back, start again']],loop:1}),
 rast:()=>({w:40,h:8,gates:[[0,4],[35,4]],path:[[0,4,.3],[35,4,.3],[0,4,.3]],lab:[[17.5,7.5,'6 × 35 m, 10 s between']],loop:1}),
 s300:()=>({w:30,h:8,lines:[[2,1,2,7],[27,1,27,7]],path:[[2,4,.05],[27,4,.05],[2,4,.05],[27,4,.05],[2,4,.4]],lab:[[14.5,7.5,'25 yd × 12 (300 yd)']],loop:1}),
 track:()=>({w:40,h:22,track:1,path:Array.from({length:41},(_,i)=>{const a=i/40*2*Math.PI;return [20+15*Math.cos(a),11+7*Math.sin(a)]}),lab:[[20,11,'400 m track']],loop:1}),
 corridor:()=>({w:36,h:8,cones:[[3,4],[33,4]],path:[[3,4,.1],[33,4,.1],[3,4,.1]],lab:[[18,7.5,'30 m corridor, turn around the cones']],loop:1}),
 ybal:()=>({w:20,h:20,ylines:1,path:[[10,9,.3],[10,2,.4],[10,9,.3],[4.5,15,.4],[10,9,.3],[15.5,15,.4],[10,9,.3]],lab:[[10,1,'anterior'],[3,18.8,'posteromedial'],[17,18.8,'posterolateral']],loop:1})
};
function courseSvg(key,arg){const f=CO[key];if(!f)return '';const c=f(arg);const W=240,H=Math.max(70,Math.min(170,W*c.h/c.w));const sx=(W-20)/c.w,sy=(H-20)/c.h;const X=x=>10+x*sx,Y=y=>10+y*sy;const s=[];
 (c.zone||[]).forEach(([a,b,t])=>{s.push(`<rect x="${X(a)}" y="${Y(1)}" width="${(b-a)*sx}" height="${(c.h-2)*sy}" fill="color-mix(in srgb,var(--accent,#f26a1b) 10%,transparent)"/>`)});
 (c.zones||[]).forEach(([a,b])=>s.push(`<rect x="${X(a)}" y="${Y(1)}" width="${(b-a)*sx}" height="${(c.h-2)*sy}" fill="color-mix(in srgb,var(--accent,#f26a1b) 8%,transparent)"/>`));
 if(c.track)s.push(`<ellipse cx="${X(20)}" cy="${Y(11)}" rx="${15*sx}" ry="${7*sy}" fill="none" stroke="${C.muted}" stroke-width="5" opacity=".35"/>`);
 if(c.ylines){const o=[10,9];[[10,1.5],[3.8,16],[16.2,16]].forEach(p=>s.push(`<line x1="${X(o[0])}" y1="${Y(o[1])}" x2="${X(p[0])}" y2="${Y(p[1])}" stroke="${C.acc}" stroke-width="2" stroke-dasharray="5 3"/>`))}
 (c.lines||[]).forEach(([a,b,d,e])=>s.push(`<line x1="${X(a)}" y1="${Y(b)}" x2="${X(d)}" y2="${Y(e)}" stroke="${C.muted}" stroke-width="1.5"/>`));
 (c.cones||[]).forEach(([x,y])=>s.push(`<polygon points="${X(x)-4},${Y(y)+4} ${X(x)+4},${Y(y)+4} ${X(x)},${Y(y)-5}" fill="${C.acc}"/>`));
 (c.gates||[]).forEach(([x,y])=>s.push(`<line x1="${X(x)}" y1="${Y(y)-14}" x2="${X(x)}" y2="${Y(y)+14}" stroke="${C.body}" stroke-width="1" stroke-dasharray="2 2"/><rect x="${X(x)-2}" y="${Y(y)-17}" width="4" height="5" fill="${C.body}"/><rect x="${X(x)-2}" y="${Y(y)+12}" width="4" height="5" fill="${C.body}"/>`));
 if(c.screen)s.push(`<rect x="${X(c.screen[0])-8}" y="${Y(c.screen[1])-4}" width="16" height="7" fill="none" stroke="${C.body}" stroke-width="1.5"/>`);
 const pts=c.path.map(p=>X(p[0])+','+Y(p[1])).join(' ');s.push(`<polyline points="${pts}" fill="none" stroke="${C.acc}" stroke-width="1.2" stroke-dasharray="3 3" opacity=".7"/>`);
 (c.lab||[]).forEach(([x,y,t])=>s.push(`<text x="${X(x)}" y="${Y(y)}" font-size="9" text-anchor="middle" fill="${C.muted}">${t}</text>`));
 s.push(`<circle class="tpv-dot" r="5" cx="${X(c.path[0][0])}" cy="${Y(c.path[0][1])}" fill="${C.acc}" stroke="var(--card,#fff)" stroke-width="1.5"/>`);
 return `<svg class="tpv-course" data-course="${key}" data-arg="${arg==null?'':arg}" viewBox="0 0 ${W} ${H.toFixed(0)}" style="width:100%;max-width:520px;display:block" role="img" aria-label="Course layout">${s.join('')}</svg>`}
function coursePos(key,arg,tt){const c=CO[key](arg);const W=240,H=Math.max(70,Math.min(170,W*c.h/c.w));const sx=(W-20)/c.w,sy=(H-20)/c.h;
 /* timeline: each leg takes time ∝ length (speed 6 m/s scaled), pauses from the 3rd value */
 const seq=[];let T=0;for(let i=0;i<c.path.length;i++){const p=c.path[i];if(p[2])seq.push({a:p,b:p,t0:T,t1:T+=p[2]});if(i<c.path.length-1){const q=c.path[i+1];const d=Math.hypot(q[0]-p[0],q[1]-p[1]);seq.push({a:p,b:q,t0:T,t1:T+=Math.max(.15,d/(c.w>30?14:6))})}}
 const u=c.loop?tt%T:Math.min(tt%(T+1),T);const s=seq.find(x=>u>=x.t0&&u<=x.t1)||seq[seq.length-1];const w=s.t1>s.t0?(u-s.t0)/(s.t1-s.t0):1;
 return [10+(s.a[0]+(s.b[0]-s.a[0])*w)*sx,10+(s.a[1]+(s.b[1]-s.a[1])*w)*sy]}

/* ---------- player loop ---------- */
let RAF=0;const live=new Set();
function tick(ts){const t=ts/1000;live.forEach(el=>{if(!el.isConnected){live.delete(el);return}if(el._pause)return;
 const t0=el._t0==null?(el._t0=t):el._t0;const tt=(t-t0)*(el._spd||1);
 if(el.classList.contains('tpv')){const A0=A[el.dataset.anim]||A.stand;el.innerHTML=svgFrame(A0,tt,el.dataset.view)}
 else if(el.classList.contains('tpv-course')){const d=el.querySelector('.tpv-dot');if(d){const p=coursePos(el.dataset.course,el.dataset.arg===''?undefined:+el.dataset.arg,tt);d.setAttribute('cx',p[0].toFixed(1));d.setAttribute('cy',p[1].toFixed(1))}}});
 RAF=live.size?requestAnimationFrame(tick):0}
function start(){if(!RAF&&live.size&&typeof requestAnimationFrame==='function')RAF=requestAnimationFrame(tick)}
/* small thumbnails stay still (many on one page) and move only while the pointer is over them */
function play(root){root=root||document;root.querySelectorAll('svg.tpv,svg.tpv-course').forEach(el=>{if(el.closest('.tpthumb')){if(!el._hv){el._hv=1;const p=el.closest('.tpthumb');p.addEventListener('pointerenter',()=>{el._pause=false;live.add(el);start()});p.addEventListener('pointerleave',()=>{el._pause=true})}}else live.add(el)});start()}
function ctl(el,what){if(!el)return;if(what==='pause')el._pause=!el._pause;else if(what==='slow')el._spd=el._spd===.4?1:.4;else if(what==='view'){el.dataset.view=el.dataset.view==='front'?'side':'front';el.setAttribute('viewBox',vbox(el.dataset.anim,el.dataset.view))}}

/* ---------- 3D mannequin (three.js r160 from motion-lab/, loaded on demand) ---------- */
let threeP=null;function loadThree(){if(globalThis.THREE)return Promise.resolve(THREE);if(threeP)return threeP;threeP=new Promise((ok,no)=>{const s=document.createElement('script');s.src='motion-lab/three.min.js';s.onload=()=>globalThis.THREE?ok(THREE):no(new Error('3D library missing'));s.onerror=()=>{threeP=null;no(new Error('Could not load the 3D library'))};document.head.appendChild(s)});return threeP}
const BONES=[['pelvis','neck',3.2],['hipL','hipR',2.6],['shL','shR',2.6],['hipL','kneeL',2.6],['kneeL','ankleL',2.2],['ankleL','toeL',1.6],['hipR','kneeR',2.6],['kneeR','ankleR',2.2],['ankleR','toeR',1.6],['shL','elbowL',2],['elbowL','wristL',1.7],['shR','elbowR',2],['elbowR','wristR',1.7]];
function open3D(host,key){host.innerHTML='<div class="muted" style="padding:20px">Loading 3D view…</div>';return loadThree().then(T=>{host.innerHTML='';const W=host.clientWidth||420,H=Math.round(W*0.62);
  const r=new T.WebGLRenderer({antialias:true,alpha:true});r.setPixelRatio(Math.min(2,globalThis.devicePixelRatio||1));r.setSize(W,H);host.appendChild(r.domElement);
  const sc=new T.Scene();const cam=new T.PerspectiveCamera(40,W/H,1,2000);sc.add(new T.HemisphereLight(0xffffff,0x445566,2.2));const dl=new T.DirectionalLight(0xffffff,2.4);dl.position.set(120,200,160);sc.add(dl);
  const acc=getComputedStyle(document.body).getPropertyValue('--accent').trim()||'#f26a1b';
  const mB=new T.MeshStandardMaterial({color:0x8a94a6,roughness:.55}),mL=new T.MeshStandardMaterial({color:new T.Color(acc),roughness:.5}),mR=new T.MeshStandardMaterial({color:0x3b82f6,roughness:.5});
  const grid=new T.GridHelper(300,30,0x888888,0x444444);grid.material.opacity=.35;grid.material.transparent=true;sc.add(grid);
  const cyl=new T.CylinderGeometry(1,1,1,12),sph=new T.SphereGeometry(1,16,12);
  const parts=BONES.map(([a,b,w])=>{const m=new T.Mesh(cyl,/L$/.test(a)&&/L$/.test(b)?mL:/R$/.test(a)&&/R$/.test(b)?mR:mB);m.userData={a,b,w};sc.add(m);return m});
  const head=new T.Mesh(sph,mB);head.scale.setScalar(L.head);sc.add(head);
  const joints=['kneeL','kneeR','elbowL','elbowR','ankleL','ankleR','wristL','wristR','hipL','hipR','shL','shR'].map(k=>{const m=new T.Mesh(sph,mB);m.scale.setScalar(2.4);m.userData.k=k;sc.add(m);return m});
  const A0=A[key]||A.stand;let yaw=A0.gear?1.15:-.9,pitch=.25,drag=null,auto=true;const up=new T.Vector3(0,1,0);
  const cv=r.domElement;cv.style.touchAction='none';cv.style.cursor='grab';
  cv.addEventListener('pointerdown',e=>{drag=[e.clientX,e.clientY,yaw,pitch];auto=false;cv.setPointerCapture(e.pointerId)});
  cv.addEventListener('pointermove',e=>{if(!drag)return;yaw=drag[2]+(e.clientX-drag[0])*.01;pitch=Math.max(-.2,Math.min(1.2,drag[3]+(e.clientY-drag[1])*.008))});
  cv.addEventListener('pointerup',()=>{drag=null});
  const pool={l:[],s:[],r:[],w:[]},mat={a:mL,m:mB,b:new T.MeshStandardMaterial({color:0x333a45}),w:new T.MeshStandardMaterial({color:0x3b8ad9})},mW=new T.MeshStandardMaterial({color:0x3b8ad9,transparent:true,opacity:.35,side:T.DoubleSide});
  const mesh=(k,i)=>pool[k][i]||(pool[k][i]=(()=>{const m=new T.Mesh(k==='l'?cyl:k==='s'?sph:k==='r'?new T.TorusGeometry(1,.06,8,28):new T.PlaneGeometry(300,300),k==='w'?mW:mB);if(k==='w')m.rotation.x=-Math.PI/2;sc.add(m);return m})());
  /* camera: wide enough for the figure and what it uses */
  let bx0=1e9,bx1=-1e9,by1=100;for(let i=0;i<16;i++){const P1=poseAt(A0,A0.dur*i/16),J1=fk(P1);for(const k in J1){bx0=Math.min(bx0,J1[k].x);bx1=Math.max(bx1,J1[k].x);by1=Math.max(by1,J1[k].y+8)}gearOf(A0,A0.dur*i/16,J1,P1).forEach(g=>{if(g[0]==='w')return;(g[0]==='l'?[g[1],g[2]]:[g[1]]).forEach(q=>{bx0=Math.min(bx0,q.x);bx1=Math.max(bx1,q.x);by1=Math.max(by1,q.y)})})}
  const t0=performance.now();let raf=0;
  function fr(){if(!cv.isConnected){cancelAnimationFrame(raf);try{r.dispose();r.forceContextLoss&&r.forceContextLoss()}catch(e){}return}const tt=(performance.now()-t0)/1000;if(auto)yaw+=.004;
   const P0=poseAt(A0,tt),J=fk(P0);const V=q=>new T.Vector3(q.x,q.y,q.z);
   parts.forEach(m=>{const a=V(J[m.userData.a]),b=V(J[m.userData.b]);const d=b.clone().sub(a);const len=d.length()||.01;m.position.copy(a).add(b).multiplyScalar(.5);m.scale.set(m.userData.w,len,m.userData.w);m.quaternion.setFromUnitVectors(up,d.normalize())});
   head.position.copy(V(J.head));joints.forEach(m=>m.position.copy(V(J[m.userData.k])));
   if(A0.gear){const n={l:0,s:0,r:0,w:0};gearOf(A0,tt,J,P0).forEach(g=>{const k=g[0],m=mesh(k,n[k]++);m.visible=true;if(k==='l'){const a=V(g[1]),b=V(g[2]),d=b.clone().sub(a),len=d.length()||.01;m.position.copy(a).add(b).multiplyScalar(.5);const w=Math.max(.5,g[3]*.55);m.scale.set(w,len,w);m.quaternion.setFromUnitVectors(up,d.normalize());m.material=mat[g[4]]||mB}
     else if(k==='s'){m.position.copy(V(g[1]));m.scale.setScalar(g[2]);m.material=mat[g[3]]||mL}else if(k==='r'){m.position.copy(V(g[1]));m.scale.setScalar(g[2]);m.rotation.set(g[3]==='y'?Math.PI/2:0,g[3]==='x'?Math.PI/2:0,0);m.material=mat[g[4]]||mB}else m.position.set(0,g[1],0)});for(const k in pool)for(let i=n[k];i<pool[k].length;i++)pool[k][i].visible=false}
   const wide=A0.gear?Math.max(190,(bx1-bx0)*1.25,by1*1.55):190;const R=wide,cx=A0.gear?(bx0+bx1)/2:J.pelvis.x,cy=A0.gear?by1/2:50;cam.position.set(cx+R*Math.cos(yaw)*Math.cos(pitch),cy+5+R*Math.sin(pitch),R*Math.sin(yaw)*Math.cos(pitch));cam.lookAt(cx,cy,0);r.render(sc,cam);raf=requestAnimationFrame(fr)}
  fr();return true}).catch(e=>{host.innerHTML='<div class="muted" style="padding:20px">The 3D view could not start on this device ('+String(e.message||e).replace(/</g,'')+'). The 2D animation above shows the same movement.</div>';return false})}

globalThis.TPV={gearOf,A,CO,fk,poseAt,svg,vbox,svgFrame,courseSvg,coursePos,play,ctl,open3D,keys:Object.keys(A)};
})();
