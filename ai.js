// Battle Stations computer opponent. Zero dependencies.
// Fair by construction: the bot only ever reads view(g,seat) – exactly what a human client receives
// (its own fleet, empty enemy lanes, destroyed ships, token counts and each turn's revealed shots).
//
// How memory works per level:
//  - Easy   remembers at most 2 enemy ships, forgets half of them every turn, and naively assumes
//           a ship it saw is still on the same lane (swapping fools it easily).
//  - Normal remembers up to 5 ships, sometimes forgets, and expects you to swap revealed ships now and then.
//  - Hard   never forgets, but its knowledge still goes stale because you can swap unseen: it keeps a
//           probability for every lane, learns how often YOU move a ship after it has been revealed,
//           and deduces swaps (saw your Battlecruiser where your Frigate used to be? the Frigate is probably
//           where the Battlecruiser was). It also tracks what you have seen of its fleet and hides those ships.
'use strict';
const CNT=[2,2,1,2,1,2,2],PTS=[1,1,3,2,3,2,1];
const BT=[[3,4,5],[0,4,5,6],[0,1,2,3,5],[1,2,6],[1,2,3,5,6],[1,2,3,4,5],[0,1]];
const BEAT=BT.map(b=>CNT.map((_,d)=>b.includes(d)?1:0)); // BEAT[a][d]=1 if type a destroys type d
const LEVELS={
  easy:  {label:'Easy',  cap:2, forget:.5, decay:false,adapt:false,deduce:false,temp:.6, blunder:.3, info:0,  expo:0,  defend:.25,bluff:0,evThr:Infinity,evRandom:.2},
  normal:{label:'Normal',cap:5, forget:.15,decay:true, adapt:false,deduce:false,temp:.12,blunder:.05,info:.25,expo:.25,defend:.75,bluff:.25,evThr:.5,     evRandom:0},
  hard:  {label:'Hard',  cap:12,forget:0,  decay:true, adapt:true, deduce:true, temp:0,  blunder:0,  info:.4, expo:.35,defend:1,bluff:.25,  evThr:.35,    evRandom:0}};
const swp=(b,s)=>{b=[...b];if(s[0]>=0&&s[1]>=0)[b[s[0]],b[s[1]]]=[b[s[1]],b[s[0]]];return b};
const lanes=a=>a.map((x,i)=>x?i:-1).filter(i=>i>=0);

class Bot{
  constructor(level='normal',seat=1,rng=Math.random){
    this.L=LEVELS[level]||LEVELS.normal;this.level=LEVELS[level]?level:'normal';this.me=seat;this.rng=rng;
    this.facts=new Map(); // enemy lane -> {t:type, c:confidence, age:turns since seen, seen:turn}
    this.known=new Map(); // own lane -> {t, seen}: what the enemy has seen of our fleet (their belief, not updated by our secret swaps)
    this.moved=0;this.stay=0;this.seenRep=0;this.agedTurn=1}
  remaining(v){const R=CNT.slice();for(const t of v.des[this.me])R[t]--;return R} // enemy ships still afloat, by type
  pFresh(){return this.L.adapt?(this.moved+2)/(this.moved+this.stay+5):.35} // chance a just-revealed enemy ship is swapped away

  // Called once per resolved turn with the results view.
  observe(v){
    if(!v.rep||v.repN===this.seenRep)return;this.seenRep=v.repN;
    const op=1-this.me,turn=v.turn-1;
    for(const r of v.rep){
      if(r.p===op){this.learn(r.L,r.a,turn);if(r.d>=0)this.known.set(r.T,{t:r.d,seen:turn})}
      else{this.known.set(r.L,{t:r.a,seen:turn});if(r.d>=0)this.learn(r.T,r.d,turn)}}
    const R=this.remaining(v);
    for(const[j,f]of[...this.facts])if(!v.enemy[j]||R[f.t]<=0)this.facts.delete(j);
    for(const i of[...this.known.keys()])if(v.board[i]<0)this.known.delete(i)}
  learn(j,x,turn){
    const old=this.facts.get(j);
    if(old&&old.seen<turn){
      if(old.age===1&&!old.ded){if(old.t===x)this.stay++;else this.moved++}
      if(old.t!==x&&this.L.deduce){ // lane j changed type: it was probably swapped with the lane where we last saw type x
        const cand=[...this.facts].filter(([i,f])=>i!==j&&f.t===x&&f.seen<turn);
        if(cand.length===1){const[i,f]=cand[0];this.facts.set(i,{t:old.t,c:.8*Math.min(f.c,old.c),age:f.age,seen:f.seen,ded:1})}}}
    this.facts.set(j,{t:x,c:1,age:0,seen:turn})}

  // Probability distribution over enemy ship types for every occupied enemy lane.
  belief(v){
    const R=this.remaining(v),E=lanes(v.enemy),n=E.length,P={};
    for(const j of E){const base=R.map(c=>c/n),f=this.facts.get(j);
      if(f&&R[f.t]>0){const c=Math.min(.97,f.c);P[j]=base.map((b,t)=>(1-c)*b+(t===f.t?c:0))}else P[j]=base}
    if(n>1)for(const[j,f]of this.facts)if(f.m&&R[f.t]>0)for(const i of E)if(i!==j)P[i][f.t]+=f.m/(n-1); // a ship that probably moved went to some other lane
    for(let it=0;it<60;it++){ // Sinkhorn: each lane holds one ship, each type appears as often as it remains
      for(const j of E){const s=P[j].reduce((a,b)=>a+b,0)||1;P[j]=P[j].map(x=>x/s)}
      for(let t=0;t<7;t++){const s=E.reduce((a,j)=>a+P[j][t],0);for(const j of E)P[j][t]=s>0?P[j][t]*R[t]/s:0}}
    for(const j of E){const s=P[j].reduce((a,b)=>a+b,0)||1;P[j]=P[j].map(x=>x/s)}
    return{P,E,R}}

  // Chance that our ship of type y on lane i is destroyed this turn, given what the enemy has seen.
  threat(i,y,R,n,turn){
    const tot=R.reduce((a,b)=>a+b,0)||1;let p=Math.min(1,2/n)*.5*R.reduce((s,c,t)=>s+c*BEAT[t][y],0)/tot;
    const k=this.known.get(i);
    if(k){const A=R.map((c,t)=>c*BEAT[t][k.t]),sa=A.reduce((a,b)=>a+b,0);
      if(sa>0)p+=.75*Math.pow(.7,Math.max(0,turn-1-k.seen))*A.reduce((s,c,t)=>s+c*BEAT[t][y],0)/sa}
    return Math.min(.95,p)}

  pick(opts){ // opts: [score,payload]; Hard takes the best, others sample with a softmax
    const L=this.L,rng=this.rng;
    if(L.blunder&&rng()<L.blunder)return opts[Math.floor(rng()*opts.length)][1];
    const mx=Math.max(...opts.map(o=>o[0]));
    if(!L.temp){const best=opts.filter(o=>o[0]>=mx-1e-9);return best[Math.floor(rng()*best.length)][1]}
    const w=opts.map(o=>Math.exp((o[0]-mx)/L.temp)),s=w.reduce((a,b)=>a+b,0);let r=rng()*s;
    for(let i=0;i<w.length;i++){r-=w[i];if(r<=0)return opts[i][1]}return opts[opts.length-1][1]}

  // Called once per turn in the orders phase. Returns orders in the server's format.
  decide(v){
    const L=this.L,rng=this.rng,op=1-this.me,turn=v.turn;
    if(turn>this.agedTurn){this.agedTurn=turn; // a turn has passed: the enemy may have swapped, and we may forget
      for(const f of this.facts.values()){if(L.decay){const p=f.age===0?this.pFresh():.1;f.m=(f.m||0)+f.c*p;f.c*=1-p}f.age++}
      for(const j of[...this.facts.keys()])if(rng()<L.forget)this.facts.delete(j)}
    if(this.facts.size>L.cap)this.facts=new Map([...this.facts].sort((a,b)=>b[1].seen-a[1].seen).slice(0,L.cap));
    const{P,E,R}=this.belief(v),occ=v.board.map((t,i)=>t>=0?i:-1).filter(i=>i>=0),n=occ.length;
    const loss=b=>occ.reduce((s,i)=>s+PTS[b[i]]*this.threat(i,b[i],R,n,turn),0);
    // 1. swap: hide ships the enemy has seen
    let sw=[-1,-1];
    if(turn>=2&&n>=2&&rng()<L.defend){const opts=[[-loss(v.board)+.02,sw]];
      for(let a=0;a<n;a++)for(let b=a+1;b<n;b++){const s=[occ[a],occ[b]];opts.push([-loss(swp(v.board,s)),s])}
      const mx=Math.max(...opts.map(o=>o[0])),best=opts.filter(o=>o[0]>=mx-1e-9);sw=best[Math.floor(rng()*best.length)][1];
      if(rng()<L.bluff)sw=[-1,-1]} // stay unpredictable: sometimes leave a seen ship where it is
    const b=swp(v.board,sw),risk={};for(const i of occ)risk[i]=this.threat(i,b[i],R,n,turn);
    // 2. fire: expected points destroyed, plus a bonus for uncovering unknown lanes, minus the cost of revealing our shooter
    const evP=v.ev[op]>0?j=>{const f=this.facts.get(j);return f&&f.age<=1?.2:.04}:()=>0;
    const val=CNT.map((_,a)=>{const o={};for(const j of E)o[j]=(1-evP(j))*P[j].reduce((s,p,d)=>s+p*BEAT[a][d]*PTS[d],0);return o});
    const H={};for(const j of E)H[j]=L.info*-P[j].reduce((s,p)=>s+(p>1e-9?p*Math.log2(p):0),0)/Math.log2(7);
    const tot=R.reduce((a,c)=>a+c,0)||1,fb=y=>R.reduce((s,c,t)=>s+c*BEAT[t][y],0)/tot;
    const expo=i=>{const k=this.known.get(i);return k&&k.t===b[i]?0:L.expo*PTS[b[i]]*fb(b[i])};
    const opts=[[0,[-1,-1,-1,-1]]];
    for(const f1 of occ)for(const T1 of E){const a1=b[f1],s1=val[a1][T1]+H[T1]-expo(f1);opts.push([s1,[f1,T1,-1,-1]]);
      for(const f2 of occ){if(f2===f1)continue;const a2=b[f2],surv=1-.5*risk[f2];
        for(const T2 of E){let s;
          if(T2!==T1)s=s1+surv*val[a2][T2]+H[T2]-expo(f2);
          else s=(1-evP(T1))*P[T1].reduce((q,p,d)=>q+p*PTS[d]*(BEAT[a1][d]?1:surv*BEAT[a2][d]),0)+H[T1]-expo(f1)-expo(f2);
          opts.push([s,[f1,T1,f2,T2]])}}}
    const[f1,t1,f2,t2]=this.pick(opts.length>1&&L.blunder?opts.slice(1):opts);
    // 3. evasion: protect the most endangered ship that is not firing
    let ev=-1;
    if(v.ev[this.me]>0){const free=occ.filter(i=>i!==f1&&i!==f2);
      if(L.evRandom){if(free.length&&rng()<L.evRandom)ev=free[Math.floor(rng()*free.length)]}
      else{let bl=-1,bv=L.evThr;for(const i of free){const x=PTS[b[i]]*risk[i];if(x>=bv){bv=x;bl=i}}ev=bl}}
    return{swap:sw,f1,t1,f2,t2,ev}}
}
module.exports={Bot,LEVELS};
