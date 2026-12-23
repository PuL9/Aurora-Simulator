'use strict';
// Loaded only by the hidden host. No synchronous readback in the live render loop.
const assert=(condition,label)=>{if(!condition)throw Error(label);};
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
function answer(prefix,timeout=5000){
  return new Promise((resolve,reject)=>{
    const onMessage=({data})=>{
      if(data.startsWith(prefix)){
        host.removeEventListener('message',onMessage);clearTimeout(timer);
        resolve(data.slice(prefix.length));
      }
    };
    host.addEventListener('message',onMessage);
    const timer=setTimeout(()=>{host.removeEventListener('message',onMessage);reject(Error(prefix+' timeout'));},timeout);
  });
}
function capture(name,read=false){
  engine.draw(shot);
  const g=engine.g;
  assert(g.getError()===g.NO_ERROR,'WebGL at '+name);
  const bytes=read?new Uint8Array(engine.w*engine.h*4):null;
  if(bytes)g.readPixels(0,0,engine.w,engine.h,g.RGBA,g.UNSIGNED_BYTE,bytes);
  return bytes;
}
async function snapshot(p=shot){
  engine.draw(p);await next();await next();
  const done=answer('captured');post('snapshot');await done;
}
function manualInput(k){
  range.value=String(k);range.dispatchEvent(new Event('input'));
  shot.kp=target;
}
// Excite the entire footprint, then switch the input off. Read back a single
// texel from the actual FP16 buffers to test time constants and frame pacing.
function checkAfterglow(){
  const r=engine,g=r.g,lights=r.lights;
  function illuminate(power,energy=.5){
    r.bind(lights.map);
    g.clearColor(power,power*energy,power*.5,0);g.clear(g.COLOR_BUFFER_BIT);
    r.texture(4,lights.map.tex);g.generateMipmap(g.TEXTURE_2D);
  }
  function read(layer){
    r.bind(layer);
    const v=new Float32Array(4);
    g.readPixels(512,512,1,1,g.RGBA,g.FLOAT,v);
    assert(g.getError()===g.NO_ERROR,'afterglow readback');
    return v;
  }
  const [soft,hard]=[0,1].map(energy=>{
    lights.reset();illuminate(1,energy);
    return read(lights.integrate({...shot,kp:7,clock:0}));
  });
  assert(soft[0]===hard[0]&&hard[3]>0&&soft[3]>1.8*hard[3],'red response to energy');
  log('PASS stronger upper red emission for soft precipitation');
  for(const fps of [20,60]){
    const p={...shot,kp:7,clock:0};
    lights.reset();illuminate(1);
    const start=read(lights.integrate(p));
    assert(start[0]===1&&start[3]>.5,'oxygen not initialized');
    illuminate(0);
    for(let i=1;i<=fps;i++){
      p.clock=i/fps; p.t=p.clock*driftRate(p.kp);
      lights.integrate(p);
    }
    const layer=lights.integrate(p),v=read(layer);
    assert(Math.abs(v[0]-Math.exp(-1/.67))<.009,'green decay at '+fps);
    assert(Math.abs(v[3]/start[3]-Math.exp(-1/25))<.004,'red decay at '+fps);
    assert(lights.integrate({...p,az:180})===layer,'camera aged afterglow');
    log('PASS after 1s at '+fps+' fps green='+v[0].toFixed(3)+' red='+(v[3]/start[3]).toFixed(3));
  }
  r.draw({...shot,kp:0});
  assert(!lights.last,'stale afterglow at Kp 0');
}
// Render a complete optical event at one slider value. Measure sky pixels,
// not only the control curves, and carry the oxygen buffers between samples.
function expansionClock(pattern){
  const {rise,age}=Substorm.sample(pattern,0);
  return rise-age+11;
}
function checkSubstorm(){
  const startClock=shot.clock,startTime=shot.t;
  const g=engine.g,dark=new Uint8Array(engine.w*engine.h*4);
  const {age,rise}=Substorm.sample(shot.pattern,0);
  const onset=-age;
  function advance(clock){
    shot.clock=clock;shot.t=clock*driftRate(shot.kp);
  }
  // Limits on mean extra green in this fixed view, in 8-bit display units.
  // For the strong storm retain the spatial test on the bright core.
  for(const [kp,limit] of [[.3,.55],[1.3,2.5],[2.3,5],[7.5,null]]){
    manualInput(kp);
    let now=0;
    function measureLight(age,label){
      // Only the oxygen history needs the intervening frames.
      while(kp>2.8&&now+.25<onset+age){
        now+=.25;advance(now);engine.draw(shot);
      }
      now=onset+age;advance(now);
      if(limit!==null){
        // Use the exact same star positions and twinkle as the test frame.
        engine.draw({...shot,kp:0});
        g.readPixels(0,0,engine.w,engine.h,g.RGBA,g.UNSIGNED_BYTE,dark);
      }
      const frame=capture('cycle'+Math.round(kp*10)+'_'+label,true);
      let light=0;
      // A faint patch may stay below 100 even at maximum brightness.
      // Measure its green contribution above the same sky at Kp zero.
      for(let i=1;i<frame.length;i+=4){
        light+=limit===null?Number(frame[i]>100):Math.max(0,frame[i]-dark[i]);
      }
      assert(shot.kp===kp&&target===kp&&range.valueAsNumber===kp,'cycle changed Kp');
      return limit===null?light:light/(frame.length/4);
    }
    const quiet=measureLight(-.5,'growth');
    const early=measureLight(2,'early');
    const flash=measureLight(rise,'onset');
    const peak=measureLight(rise+11,'expansion');
    const fading=measureLight(rise+48,'recovery');
    const end=measureLight(rise+104,'quiet');
    const values=[quiet,early,flash,peak,fading,end];
    log('Kp '+kp+(limit===null?' bright pixels ':' mean green above sky ')+values.map(x=>+x.toFixed(3)).join('/'));
    assert(early<flash*.75,'onset too fast at Kp '+kp);
    assert(end<flash*.65,'no recovery at Kp '+kp);
    if(limit===null){
      assert(flash>quiet+2000&&peak>flash&&fading<peak,'no spatial expansion at Kp '+kp);
    }else{
      assert(flash>quiet+.04&&Math.max(...values)<limit,'weak event outside brightness range at Kp '+kp);
    }
    log('PASS fixed Kp '+kp+' cycle');
  }
  manualInput(0);
  advance(onset+rise+11);
  engine.draw(shot);
  assert(!engine.lights.last,'substorm excitation at zero');
  shot.clock=startClock;shot.t=startTime;
  manualInput(4.5);
}
function checkVisibility(){
  const r=engine,g=r.g,lights=r.lights;
  const {w,h}=r;
  // Partial edge tiles exercise the conservative 8 x 8 ray bounds.
  r.resize(1031,577);
  const pixels=new Uint8Array(r.w*r.h*4);
  const reference=new Uint8Array(pixels.length);
  const clock=expansionClock(shot.pattern);
  const read=(p,dst)=>{
    r.draw(p);
    g.readPixels(0,0,r.w,r.h,g.RGBA,g.UNSIGNED_BYTE,dst);
    assert(g.getError()===g.NO_ERROR,'visibility readback');
  };
  let time=clock;
  for(const [variant,kp,alt,az] of [
    ['quiet',.33,25,305.56],['quiet',2.8,12,188],['quiet',2.8,83,12],
    ['quiet',2.800000000000001,27.5,321.52],['weak',2.81,27.5,321.52],
    ['weak',3,14,2],['weak',3.9,25,305.56],
    ['sparse',4,85,169],['sparse',4.5,27.5,321.52],['storm',6,25,305.56],
    ['intense',7.6,25,305.56],['intense',9,60,20],
    // Keep the oxygen history from the storm while testing a falling Kp.
    ['sparse',4.5,25,305.56],['weak',3.5,25,305.56]
  ]){
    time+=.125;
    const p={...shot,kp,alt,az,clock:time,t:time*driftRate(kp)};
    const original=lights[variant];
    read(p,pixels);
    assert(Boolean(lights.last)===(variant!=='quiet'),'history boundary at Kp '+kp);
    try{
      lights[variant]=lights.volume;
      read(p,reference);
    }finally{lights[variant]=original;}
    // The compiler can round a constant expression one display code differently.
    let different=0;
    for(let i=0;i<pixels.length;i++){
      if(pixels[i]===reference[i])continue;
      different++;
      assert(Math.abs(pixels[i]-reference[i])<=1,'different radiance at Kp '+kp);
    }
    assert(different<pixels.length*.0001,'changed light distribution at Kp '+kp);
    log('PASS '+variant+' Kp '+kp+' vs full integration, rounded channels='+different);
  }
  assert(lights.history&&lights.occupied&&lights.blocks?.w===129&&lights.blocks.h===73,
    'missing or truncated visibility mask');
  r.draw({...shot,kp:0});
  lights.clearSince-=31000;lights.quietSince-=31000;
  r.draw({...shot,kp:0});
  assert(!lights.history&&!lights.map&&!lights.columns&&!lights.occupied&&!lights.blocks,'unused textures retained');
  r.draw({...shot,kp:9});
  assert(lights.history&&lights.map&&g.getError()===g.NO_ERROR,'textures did not recover');
  r.resize(w,h);
  log('PASS idle texture release and recovery');
}

function checkResume(){
  const r=engine,g=r.g,lights=r.lights;
  const clock=expansionClock(shot.pattern);
  const pixels=new Uint8Array(r.w*r.h*4),reference=new Uint8Array(pixels.length);
  const read=(p,dst)=>{
    r.draw(p);
    g.readPixels(0,0,r.w,r.h,g.RGBA,g.UNSIGNED_BYTE,dst);
    assert(g.getError()===g.NO_ERROR,'resume readback');
  };
  for(const kp of [9,3,2.8,0]){
    const p={...shot,kp,alt:25,az:188.16,clock,t:clock*driftRate(kp)};
    read(p,reference);
    const cache=r.terrain?.cache,last=lights.last;
    assert(shot.desktop?!r.terrain:cache,'unexpected terrain state');
    r.trimPaused();
    assert(!r.sky&&!r.backdrop&&!r.low&&!r.smeared&&!r.broad&&!r.diffuse&&!r.terrain?.aa&&
      !lights.map&&!lights.columns&&!lights.occupied&&!lights.blocks&&!lights.veil,'retained scratch buffers');
    assert(r.terrain?.cache===cache&&last===lights.last&&Boolean(lights.history)===(kp>0&&(shot.full||kp>2.8)),
      'lost a persistent layer');
    read(p,pixels);
    assert(pixels.every((v,i)=>reference[i]===v),'changed frame on resume at Kp '+kp);
    read({...p,az:189},pixels);
    if(r.terrain)assert(r.terrain.aa&&cache===r.terrain.cache,'could not pan after a long pause');
  }
  log('PASS identical frames after long pause in '+(shot.full?'Full':'Wallpaper'));
}
// The enlarged volume against the same sky integrated at every pixel, with the
// oxygen history replayed from the same start. Limits are 8-bit display codes.
function checkReduction(){
  const r=engine,g=r.g,lights=r.lights,{w,h}=r;
  function render(p){
    lights.reset();
    if(p.kp>2.8)for(let i=12;i>0;i--){
      const clock=p.clock-i/12;
      r.draw({...p,clock,t:clock*driftRate(p.kp)});
    }
    r.draw(p);
    const pixels=new Uint8Array(r.w*r.h*4);
    g.readPixels(0,0,r.w,r.h,g.RGBA,g.UNSIGNED_BYTE,pixels);
    assert(g.getError()===g.NO_ERROR,'reduction readback');
    return pixels;
  }
  const clock=expansionClock(shot.pattern);
  for(const [width,height] of [[1920,1080],[3440,1440]]){
    r.resize(width,height);
    for(const [kp,alt,az,limit] of [[.33,25,305.56,1],[1.67,27.5,321.52,1],[2.8,27.5,321.52,3],
      [2.81,27.5,321.52,4],[4.5,30,300,8],[6,27.5,321.52,16],[8.1,27.5,321.52,16],[9,25,188.16,16]]){
      const p={...shot,kp,alt,az,clock,t:clock*driftRate(kp)};
      const pixels=render(p),lines=kp>2.8?660:416;
      assert(lights.veil?.h===lines,'volume lines at Kp '+kp);
      let reference;
      try{
        lights.reduction=()=>1;
        reference=render(p);
        assert(!lights.veil,'reference used the reduced volume');
      }finally{delete lights.reduction;}
      let worst=0,visible=0;
      for(let i=0;i<pixels.length;i++){
        const d=Math.abs(pixels[i]-reference[i]);
        if(d>worst)worst=d;
        if(d>4)visible++;
      }
      assert(worst<=limit&&visible<pixels.length*.0002,'visible reduction at '+height+' Kp '+kp+' worst='+worst+' over4='+visible);
      log('PASS volume '+lines+' of '+height+' lines Kp '+kp+' worst='+worst+' over4='+visible);
    }
  }
  r.resize(860,360);r.draw({...shot,kp:1.67});
  assert(!lights.veil,'small preview lost resolution');
  r.resize(w,h);
}
// The kept night must match a fresh one, follow the Earth's rotation and never
// lag behind the camera or the storm exposure.
function checkBackdrop(){
  const r=engine,g=r.g,{w,h}=r,paint=r.paintNight;
  let paints=0;
  r.paintNight=function(target){paints++;paint.call(this,target);};
  const read=p=>{
    r.draw(p);
    const pixels=new Uint8Array(r.w*r.h*4);
    g.readPixels(0,0,r.w,r.h,g.RGBA,g.UNSIGNED_BYTE,pixels);
    assert(g.getError()===g.NO_ERROR,'backdrop readback');
    return pixels;
  };
  const same=(a,b)=>a.every((v,i)=>v===b[i]);
  try{
    r.resize(3440,1440);
    for(const [kp,alt,az] of [[0,27.5,321.52],[0,60,120],[6,85,20]]){
      const p={...shot,kp,alt,az,now:Date.UTC(2026,11,21,3)};
      const moving=read(p);
      paints=0;
      assert(same(moving,read(p))&&same(moving,read(p))&&paints===1&&r.backdrop,'kept night differs at '+alt);
      const later={...p,now:p.now+900},kept=read(later);
      assert(paints===1,'night repainted too early');
      r.nightTime=NaN;
      const fresh=read(later);
      let worst=0;
      for(let i=0;i<kept.length;i++)worst=Math.max(worst,Math.abs(kept[i]-fresh[i]));
      assert(worst<=1,'visible step in the night '+worst);
      paints=0;
      read({...later,now:later.now+1200});assert(paints===1,'night stopped turning');
      const turned={...later,az:az+.01};
      const pan=read(turned);r.nightTime=NaN;
      assert(same(pan,read(turned)),'night lagged behind the camera');
      const storm={...turned,kp:7},bright=read(storm);r.nightTime=NaN;
      if(kp===6)assert(same(bright,read(storm)),'night kept an old exposure');
      log('PASS kept night at Kp '+kp+' alt '+alt+' worst='+worst);
    }
  }finally{r.paintNight=paint;}
  r.resize(w,h);
}
// Start and finish at the upper-right limit, with the azimuth crossing north.
function checkReducedMotion(){
  const activity={live:isLive,kp:manual};
  const set=enabled=>applyActivity(JSON.stringify({...activity,reduced_motion:enabled}));
  const yaw=()=>wrap(shot.az-pose.az+180)-180;
  const distance=()=>Math.hypot(yaw(),shot.alt-tilt.centre);
  const near=(a,b)=>Math.abs(a-b)<1e-6;
  const corner=distance(),start=shot.az;
  set(true);
  assert(reducedMotion&&shot.az===start&&shot.alt===30,'jump on enabling reduced motion');
  trackCursor(1/60);
  assert(distance()>1&&distance()<corner,'reduction did not ease in');
  for(let i=0;i<240;i++)trackCursor(1/60);
  assert(near(distance(),1)&&yaw()>0&&shot.alt>tilt.centre,'stationary cursor did not settle');
  set('false');assert(reducedMotion,'invalid motion value');
  const centre=tilt.centre;
  for(const hz of [30,60,175]){
    for(const [x,y] of [[0,1],[1,1],[0,0],[1,0],[.5,0],[1,.5]]){
      resetCursor();moveCursor(x,y,15000);
      for(let frame=0;frame<hz*10;frame++){
        trackCursor(1/hz);
        assert(distance()<=1.000001&&shot.alt>=25&&shot.alt<=90,'one degree exceeded');
      }
      assert(near(distance(),1)&&near(pose.az,355.56)&&tilt.centre===centre,'motion limit or centre changed');
      if(x===.5)assert(near(shot.alt,centre+1)&&near(yaw(),0),'vertical limit');
      if(y===.5)assert(near(yaw(),1)&&near(shot.alt,centre),'horizontal limit');
    }
  }
  moveCursor(.9,.55,16000);
  assert(pan.aim===8&&tilt.aim===centre,'dead zone changed');
  const before=shot.az;
  applyActivity(JSON.stringify(activity)); // Old activity.json has no motion setting.
  assert(!reducedMotion&&shot.az===before,'jump on disabling reduced motion');
  resetCursor();moveCursor(1,0,17000);
  for(let i=0;i<600;i++)trackCursor(1/60);
  assert(near(yaw(),8)&&shot.alt===30,'normal range did not return');
  log('PASS reduced motion 1 degree, axes, corners, live switching and dead zone at 30/60/175 Hz');
}
function checkReplayAndAfterglow(){
  manualInput(0);
  const quiet=capture('kp0',true);
  assert(quiet.some((v,i)=>i%4!==3&&v>110),'empty night');
  for(const k of [.1,1,1.33,2,2.5,3,4,4.5,5,7,9]){
    manualInput(k);capture('kp'+String(k).replace('.','_'));
  }
  manualInput(0);
  const after=capture('zero_again',true);
  assert(quiet.every((v,i)=>after[i]===v),'Kp 0 residual');
  log('PASS identical zero after storm');
  const original=shot.pattern;
  manualInput(4.5);
  const reference=capture('pattern_a',true);
  shot.pattern=Float32Array.of(.88,.16,.52,.34);
  const variant=capture('pattern_b',true);
  const skyPixels=engine.w*Math.floor(engine.h*.5);
  // readPixels starts at the bottom. Count significant changes in the sky.
  let changed=0;
  for(let i=reference.length-4*skyPixels+1;i<reference.length;i+=4)
    if(Math.abs(variant[i]-reference[i])>=8)changed++;
  assert(changed>skyPixels*.05,'different aurora patterns look identical');
  manualInput(0);
  const dark=capture('pattern_zero',true);
  assert(quiet.every((v,i)=>dark[i]===v),'pattern changed stars or terrain');
  shot.pattern=original;
  manualInput(4.5);
  const repeat=capture('pattern_repeat',true);
  // Full uses FP16 buffers. Bound rounding to a few single-level changes.
  let differences=0,worst=0;
  for(let i=0;i<repeat.length;i++)if(repeat[i]!==reference[i]){
    differences++;
    worst=Math.max(worst,Math.abs(repeat[i]-reference[i]));
  }
  log('Replay '+(shot.full?'Full':'Wallpaper')+' channels='+differences+' worst='+worst);
  assert(shot.full?worst<=1&&differences<repeat.length*.00001:differences===0,'same pattern failed to replay');
  log('PASS different auroras, stable replay, unchanged Kp 0');
  checkAfterglow();
}
async function checkOptics(){
  // Hold star positions, camera and exposure fixed for exact image comparisons.
  shot.now=Date.UTC(2026,11,21,3);
  for(let i=0;i<=90;i++){
    manualInput(i/10);
    assert(!isLive&&target===i/10,'Range '+i);
  }
  log('PASS all 91 Kp settings');
  const sample=value=>JSON.stringify([{estimated_kp:value,kp_index:Math.round(value),time_tag:new Date().toISOString().slice(0,19)}]);
  live.click();
  assert(isLive&&target===9&&shot.kp===9,'switch to Live without a sample blanked the sky');
  assert($('#value').textContent==='9.00'&&range.valueAsNumber===9,'pending NOAA hid the current Kp');
  receiveData('');assert(warning&&target===9,'offline Live blanked manual sky');
  receiveData(sample(.33));assert(target===.33,'Live 0.33');
  receiveData(sample(3.67));assert(target===3.67,'Live 3.67');
  receiveData('');assert(warning&&target===3.67,'live disconnection');
  receiveData(sample(0));assert(target===0&&!warning&&shot.kp>0,'zero in Live');
  advanceKp(1/60);assert(shot.kp>0&&shot.kp<9,'no fade to zero');
  for(let frame=0;frame<600;frame++)advanceKp(1/60);
  assert(shot.kp===0,'fade did not reach exact zero');
  manualInput(7);receiveData(sample(.33));assert(target===7,'late NOAA replaced manual value');
  log('PASS Live, offline, recovery, late response');
  for(const invalid of ['{','false','{"v":1,"az":-1,"alt":80}','{"v":1,"az":1,"alt":91}']){
    restorePose(invalid);assert(pose.az===base.az&&pose.alt===base.alt,'invalid view');
  }
  const saved=answer('saved ');
  setAngles(355.56,90);savePose(true);
  const readBack=await saved;
  restorePose('null');restorePose(readBack);
  assert(Math.abs(pose.az-355.56)<.001&&pose.alt===90,'saved view');
  const reset=answer('saved ');$('#reset').click();
  assert(JSON.parse(await reset).alt===25&&shot.az===wrap(base.az)&&shot.alt===25,'reset to +25°');
  follow.click();
  const rect=canvas.getBoundingClientRect();
  const mouse=(x,y=(rect.height-1)/2)=>canvas.dispatchEvent(new PointerEvent('pointermove',
    {clientX:rect.left+x,clientY:rect.top+y}));
  mouse((rect.width-1)/2);
  mouse((rect.width-1)*.82);
  assert(pan.aim===0,'first move inside one third');
  mouse(0,0);
  assert(pan.aim===-8&&tilt.aim===30,'top left corner');
  for(let i=0;i<540;i++)trackCursor(1/60);
  const still=shot.az;
  mouse(100,100);
  for(const name of ['pointerdown','pointerup','click'])
    canvas.dispatchEvent(new PointerEvent(name,{clientX:rect.left+100,clientY:rect.top+5}));
  for(let i=0;i<100;i++)trackCursor(1/60);
  assert(pan.aim===-8&&pan.value===-8&&shot.az===still&&!drag&&shot.alt===30,
    '100px or click moved camera after settling');
  mouse(100,rect.height-1);
  for(let i=0;i<600;i++)trackCursor(1/60);
  assert(shot.alt===25&&shot.az===still&&pose.alt===25,'vertical motion affected bearing or saved view');
  for(const height of [360,1440]){
    resetCursor();moveCursor(.5,0,1000);
    const edge=height-1,threshold=Math.floor(edge/3);
    for(let px=1;px<=threshold;px++)moveCursor(.5,px/edge,1000+px*3);
    assert(tilt.aim===30&&pan.aim===0,'early tilt on vertical drift');
    moveCursor(.5,(threshold+1)/edge,1000+(threshold+1)*3);
    assert(tilt.aim<30&&tilt.aim>29.99,'abrupt tilt outside vertical dead zone');
    moveCursor(1,1,1000+(threshold+2)*3);
    assert(tilt.aim===25&&pan.aim===8,'bottom right corner');
  }
  log('PASS independent pan and tilt anchors, both vertical limits, 360 and 1440');
  for(const width of [860,3440]){
    resetCursor();pan.move(0,1000);
    const edge=width-1,free=Math.floor(edge/3);
    for(let px=1;px<=free;px++)pan.move(px/edge,1000+px*3);
    assert(pan.aim===-8,'small steps moved camera before threshold');
    pan.move((free+1)/edge,1000+(free+1)*3);
    assert(pan.aim>-8&&pan.aim<-7.95,'jump across first pixel beyond threshold');
    pan.move(1,1000+(free+2)*3);
    assert(pan.aim===8,'right edge after repeated small steps');
    pan.move(.7,1000+(free+3)*3);
    assert(pan.aim===8,'early reversal from right');
    pan.move(.65,1000+(free+4)*3);
    assert(pan.aim<8&&pan.aim>7,'late or abrupt reversal from right');
  }
  resetCursor();pan.move(0,1000);pan.move(.45,1100);
  const parked=pan.aim;
  pan.move(.55,1600);pan.move(.77,1700);
  assert(pan.aim===parked,'drift after settling away from centre');
  pan.move(.79,1750);
  assert(pan.aim>parked&&pan.aim<parked+.6,'did not follow from new anchor');
  resetCursor();pan.snap(0);
  mouse(rect.width-1);
  assert(pan.aim===8,'cursor reset failed');
  log('PASS floating dead zone, 100px, clicks, 860 and 3440, reverse and resume');
  for(let i=0;i<142;i++)trackCursor(1/60);
  assert(pan.value>7.19&&pan.value<7.23,'expected 90% of pan around 2.36 seconds');
  const edge=pan.value;
  document.body.dispatchEvent(new PointerEvent('pointerleave'));
  assert(pan.aim===0&&pan.value===edge,'jump on mouse leave');
  pose.az=355.56;
  let referenceTurn,referenceTilt;
  for(const hz of [30,60,120,175]){
    resetCursor();pan.snap(0);tilt.snap(27.5);moveCursor(1,0,1000);
    for(let i=0;i<hz*.4;i++)trackCursor(1/hz);
    referenceTurn??=pan.value;referenceTilt??=tilt.value;
    assert(tilt.value>27.5&&tilt.value<28&&Math.abs(tilt.value-referenceTilt)<.0001,'tilt rate dependence');
    assert(pan.value>1&&pan.value<1.3&&Math.abs(pan.value-referenceTurn)<.0001,'frame rate dependence');
    const before=pan.value,beforeTilt=tilt.value;
    moveCursor(0,1,1400);trackCursor(.001);
    assert(tilt.value>beforeTilt,'tilt reversal lost velocity');
    assert(pan.value>before,'cursor reversal lost velocity');
    for(let i=0;i<hz*9;i++){
      trackCursor(1/hz);
      assert(Math.abs(pan.value)<=8&&shot.alt>=25&&shot.alt<=30,'follow bounds');
    }
    assert(pan.value===-8&&pan.velocity===0&&shot.alt===25&&tilt.velocity===0,'camera never settled');
  }
  moveCursor(1,0,12000);
  for(let i=0;i<600;i++)trackCursor(1/60);
  assert(Math.abs(shot.az-3.56)<.001&&pose.az===355.56,'north crossing');
  checkReducedMotion();
  follow.click();
  assert(pan.value===8&&pan.aim===0&&shot.alt===30,'jump when disabling follow');
  for(let i=0;i<540;i++)trackCursor(1/60);
  assert(pan.value===0&&pan.velocity===0&&shot.alt===25,'return to centre');
  restorePose('{"v":1,"az":310,"alt":-32}');setFollow(true);view();
  assert(shot.alt===25&&pose.alt===-32,'low saved view crossed the wallpaper floor');
  restorePose('{"v":1,"az":310,"alt":89}');moveCursor(.5,0,0);
  for(let i=0;i<720;i++)trackCursor(1/60);
  assert(shot.alt===90&&pose.alt===89,'follow past zenith');
  setFollow(false);restorePose('null');
  view();
  log('PASS save, recovery, camera offsets and north crossing');
  const original=shot.pattern;
  checkReplayAndAfterglow();
  checkResume();
  checkBackdrop();
  // Use the actual desktop shaders without Live's solar wind controls or terrain.
  const full=engine;
  const savedShot={...shot};
  try{
    engine=new Renderer(document.createElement('canvas'),{stars:assets.stars},log);
    engine.resize(860,360);
    Object.assign(shot,{full:false,desktop:true,substorm:null});
    checkReplayAndAfterglow();
    checkSubstorm();
    checkVisibility();
    checkResume();
    checkReduction();
    checkBackdrop();
  }finally{
    engine=full;
    Object.assign(shot,savedShot);
  }
  shot.sheets=true;capture('sheets');shot.sheets=false;
  for(let i=0;i<4;i++){
    engine.resize(1032,432);engine.draw(shot);
    engine.resize(860,360);engine.draw(shot);
  }
  log('PASS resize');
  setPaused(true);
  assert(paused&&trimTimer,'hidden startup failed to schedule memory release');
  for(let i=0;i<3;i++){
    const prior=frames;
    setPaused(false);
    assert(!trimTimer,'resume left an idle timer');
    await delay(155);setPaused(true);
    const last=shot.t,count=frames;
    await delay(100);
    assert(last===shot.t&&frames===count&&count>prior,'animation or resume failure');
  }
  log('PASS pause/resume');
  const ext=engine.g.getExtension('WEBGL_lose_context');
  if(ext){
    const back=new Promise(resolve=>restored=resolve);
    ext.loseContext();await delay(200);ext.restoreContext();await back;
    capture('restored');
    log('PASS restored WebGL context');
  }
  assert(shot.pattern===original,'pattern reset during pause, resize or context recovery');
  await snapshot();
}
const percentile=(xs,p)=>xs.length?Number(xs.slice().sort((a,b)=>a-b)[Math.ceil(xs.length*p)-1].toFixed(3)):null;
async function measure(kp,n=120){
  const r=engine,g=r.g,ext=r.timing;
  let pending=[],gpu=[],timings=[],submission=[],discarded=0;
  function collect(){
    if(!ext)return;
    if(g.getParameter(ext.GPU_DISJOINT_EXT)){
      discarded+=pending.length;
      for(const q of pending)g.deleteQuery(q);
      pending=[];return;
    }
    while(pending.length&&g.getQueryParameter(pending[0],g.QUERY_RESULT_AVAILABLE)){
      const q=pending.shift();
      gpu.push(g.getQueryParameter(q,g.QUERY_RESULT)/1e6);g.deleteQuery(q);
    }
  }
  // Benchmark the expanded curtain, not the quiet interval before onset.
  const startClock=kp?expansionClock(shot.pattern):0;
  Object.assign(shot,{...base,kp,t:startClock*driftRate(kp),clock:startClock});
  const label=r.w+'x'+r.h+' kp='+kp+' '+(shot.full?'full':'wallpaper');
  for(let i=0;i<48;i++){await next();r.draw(shot);}
  if(ext)g.getParameter(ext.GPU_DISJOINT_EXT);
  log('START '+label);
  let before=await next(),start=before;
  for(let i=0;i<n;i++){
    shot.clock=startClock+i/60;
    shot.t=shot.clock*driftRate(kp);
    const q=ext?g.createQuery():null;
    if(ext)g.beginQuery(ext.TIME_ELAPSED_EXT,q);
    const begin=performance.now();r.draw(shot);
    submission.push(performance.now()-begin);
    if(ext){g.endQuery(ext.TIME_ELAPSED_EXT);pending.push(q);}
    const now=await next();
    timings.push(now-before);before=now;
    collect();
  }
  for(let i=0;pending.length&&i<100;i++){await next();collect();}
  const bytes=r.geometryBytes+[r.sky,r.backdrop,r.low,r.smeared,r.broad,r.diffuse,r.terrain?.aa,r.terrain?.cache,r.lights.map,r.lights.occupied,r.lights.columns,r.lights.blocks,r.lights.veil,r.lights.reflection,...(r.lights.history??[])]
    .reduce((s,target)=>s+(target?.bytes||0),0);
  const data={gpuSamples:gpu.length,discarded,gpuMedian:percentile(gpu,.5),gpuP95:percentile(gpu,.95),
    frames:n,fps:Number((1000*n/(before-start)).toFixed(1)),p95:percentile(timings,.95),worst:percentile(timings,1),
    jsMedian:percentile(submission,.5),jsP95:percentile(submission,.95),allocatedMiB:Math.round(bytes/1048576)};
  log('MEASURE '+label+' '+JSON.stringify(data));
  for(const q of pending)g.deleteQuery(q);
  assert(g.getError()===g.NO_ERROR,'WebGL while measuring');
}
function checkWindResponse(){
  // Freeze the event, sky, camera and Kp. Give the renderer no elapsed
  // time to hide stale wind or oxygen behind an eventual response.
  const r=engine,g=r.g,{t,kp,clock,substorm}=shot;
  const initial=lab.manual;
  const phase=player.run?'active':'quiet';
  const take=()=>{
    advanceWind(0);
    r.draw(shot);
    const pixels=new Uint8Array(r.w*r.h*4);
    g.readPixels(0,0,r.w,r.h,g.RGBA,g.UNSIGNED_BYTE,pixels);
    return pixels;
  };
  const reference=take();
  for(const [key,value] of Object.entries({bz:10,by:-7,bt:40,speed:360,density:1,pressure:15,temperature:1600000})){
    const field=$('#wind-value-'+key);
    field.value=String(value);field.dispatchEvent(new Event('input'));
    assert(Math.abs(lab.manual[key]-value)<1e-6,'waiting for blur on '+key);
    const pixels=take();
    let visible=0,peak=0;
    for(let i=1;i<pixels.length;i+=4){
      const d=Math.abs(pixels[i]-reference[i]);
      if(d>=5)visible++;
      peak=Math.max(peak,d);
    }
    assert(shot.t===t&&shot.clock===clock&&shot.kp===kp&&shot.substorm===substorm,'changed event on '+key);
    assert(visible>r.w*r.h*.005&&peak>=10,'weak first frame '+phase+' '+key+' '+visible+' '+peak);
    log('PASS first frame '+phase+' Kp '+kp+' '+key+' visible='+visible+' peak='+peak);
    lab.manual=initial;updateWind();
    const restored=take();
    // Repeated FP16 draws can differ by one display level on a few pixels.
    assert(restored.every((v,i)=>Math.abs(v-reference[i])<=1),'manual response kept old light on '+key);
  }
  const slider=$('#wind-range-bz'),prior=pose.az;
  slider.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}));
  assert(pose.az===prior,'wind slider turned camera');
}
function checkWindAfterglow(){
  // Build up actual oxygen history. Jumping straight into recovery
  // would hide any discontinuity caused by a small manual edit.
  const r=engine,g=r.g,initial=lab.manual;
  const run=player.run;
  const peak=run.start+StormPlayer.growth+Substorm.sample(shot.pattern,run.onset).peak;
  const saved={...shot};
  shot.kp=8;
  for(let i=0;i<=80;i++){
    shot.clock=peak+i/4;
    shot.t=shot.clock*driftRate(8);
    shot.substorm=player.sample(shot.pattern,shot.clock);
    r.draw(shot);
  }
  assert(shot.substorm.recovery>0,'expected a fading event');
  const read=()=>{
    const out=new Uint8Array(r.w*r.h*4);
    g.readPixels(0,0,r.w,r.h,g.RGBA,g.UNSIGNED_BYTE,out);
    return out;
  };
  const prior=read();
  lab.manual=WindLab.edit(initial,'density',8.1);updateWind();advanceWind(0);
  assert(shot.windInput.density===8.1,'density edit delayed');
  r.draw(shot);
  const redChange=()=>{
    const current=read();
    let red=0;
    for(let i=0;i<prior.length;i+=4)red+=Math.abs(current[i]-prior[i]);
    return red/(r.w*r.h);
  };
  const densityChange=redChange();
  assert(densityChange<1,'recovery flash after a small density edit '+densityChange);
  lab.manual=initial;updateWind();
  // Advance a frame so this measures a slider nudge, not a time seek.
  shot.clock+=1/60;shot.kp=7.9;advanceWind(1/60);r.draw(shot);
  const kpChange=redChange();
  assert(kpChange<5,'recovery flash after a small Kp edit '+kpChange);
  log('PASS Kp 8 recovery mean red change, density '+densityChange.toFixed(3)+', Kp '+kpChange.toFixed(3));
  Object.assign(shot,saved);updateWind();advanceWind(0);
  r.draw(shot);
}
function checkScatteredLight(){
  // Send a single clean edge through the actual display passes. A second
  // bright line on the dark side must not be generated by the filter.
  const r=engine,g=r.g,draw=r.lights.draw;
  const half=r.h/2;
  r.lights.draw=()=>{
    r.bind(r.sky);
    g.clearColor(.002,.006,.01,1);g.clear(g.COLOR_BUFFER_BIT);
    g.enable(g.SCISSOR_TEST);
    for(let y=-60;y<=60;y+=2){
      const f=1/(1+Math.exp(y/7));
      g.scissor(0,half+y,r.w,2);
      g.clearColor(.002+.2*f,.006+.68*f,.01+.24*f,1);
      g.clear(g.COLOR_BUFFER_BIT);
    }
    g.disable(g.SCISSOR_TEST);
  };
  try{
    r.draw({...shot,alt:70});
    const width=512,count=200,data=new Uint8Array(width*count*4);
    g.readPixels(1200,half,width,count,g.RGBA,g.UNSIGNED_BYTE,data);
    let low=255,rise=0,bend=0;
    const rows=[];
    for(let y=0;y<count;y++){
      let sum=0;
      for(let i=0;i<width;i++)sum+=data[4*(y*width+i)+1];
      rows.push(sum/width);
      if(y<60)continue;
      low=Math.min(low,rows[y]);
      rise=Math.max(rise,rows[y]-low);
      if(y>=72)bend=Math.max(bend,Math.abs(rows[y]+rows[y-12]-2*rows[y-6]));
    }
    log('Halo secondary rise '+rise.toFixed(3)+', row curvature '+bend.toFixed(3));
    assert(g.getError()===g.NO_ERROR&&rows[70]>29&&rise<.25&&bend<1.5,'secondary halo below edge');
  }finally{r.lights.draw=draw;}
}
// Exercise the real frame dispatcher, controls and GPU buffers in the hidden
// simulator. Manual changes must never write back to the shared shot.
async function checkMagnetosphere(){
  const r=engine,g=r.g;
  let m=magnet.model;
  const click=id=>{$('#mag-'+id).click();m=magnet.model;};
  const edit=(key,value)=>{
    const field=$('#mag-value-'+key);
    field.value=String(value);
    field.dispatchEvent(new Event('input'));
  };
  const epoch=Date.UTC(2026,11,23,2,20);
  function framePixels(){
    // Use the same star position and repaint the background on both sides.
    // drawNight can otherwise reuse a slightly older sky before a Kp change.
    r.nightCamera=-1;
    const now=Date.now;
    Date.now=()=>epoch;
    try{previous=due=0;paused=false;tick(1000);}
    finally{Date.now=now;paused=true;cancelAnimationFrame(frame);}
    const pixels=new Uint8Array(4*r.w*r.h);
    g.readPixels(0,0,r.w,r.h,g.RGBA,g.UNSIGNED_BYTE,pixels);
    assert(g.getError()===g.NO_ERROR,'magnetosphere frame');
    return pixels;
  }
  assert(!magnet.advanced&&player.run&&shot.kp===5,'standard storm preserved');
  if(test==='wide')checkScatteredLight();
  storm.click();shot.clock+=25;advanceWind(0);
  shot.substorm=player.sample(shot.pattern,shot.clock);
  wallMode.click();
  const reference=framePixels();
  const baseline=JSON.stringify(shot);
  wallMode.click();
  $('#magOpen').click();await next();
  click('manual');
  const panel=$('#magDetails'),body=$('#magDetails .wind-body');
  checkDrawer(body);
  assert(m.held&&m.phase==='expansion'&&m.budget.energy===950&&!player.run,'manual snapshot');
  const energy=$('#mag-range-energy'),flux=$('#mag-range-flux');
  for(let i=0;i<2;i++){
    flux.value=0;
    flux.dispatchEvent(new Event('input'));
    assert(Math.abs(flux.valueAsNumber-m.read().flux)<.011,'flux thumb overshot its physical range');
  }
  $('#magReset').click();
  const move=f=>{
    energy.value=Number(energy.min)+f*(energy.max-energy.min);
    energy.dispatchEvent(new Event('input'));
  };
  move(0);
  const rest=m.read().release;
  move(1/(energy.getBoundingClientRect().width-13));
  assert(m.read().energy>0&&m.read().energy<1&&Math.abs(m.read().release-rest)<1,'first pixel jumps');
  $('#magReset').click();
  storm.click();
  const initialFlux=flux.valueAsNumber;
  magnet.frame(shot,10);magnet.refresh();
  assert(flux.valueAsNumber-initialFlux>.4*(flux.max-flux.min),'flux thumb pinned during storm');
  energy.dispatchEvent(new PointerEvent('pointerdown',{pointerId:1,button:0}));
  move(.5);
  const held=m.read().energy;
  magnet.frame(shot,.5);
  assert(m.read().energy===held&&Number(energy.value)===Number(energy.max)/2,'budget fights the pointer');
  window.dispatchEvent(new PointerEvent('pointerup',{pointerId:1}));
  magnet.frame(shot,.5);
  assert(m.read().energy<held,'budget did not resume');
  $('#magReset').click();
  log('PASS manual slider travel, power continuity and pointer hold');
  manualInput(8);
  edit('energy',3000);
  energy.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight'}));
  const arrow=m.read().energy;
  $('#magReset').click();
  framePixels();
  edit('release',534);
  const nudge=!!r.lights.last;
  framePixels();
  energy.dispatchEvent(new PointerEvent('pointerdown',{pointerId:2,button:0}));
  let retained=0;
  for(const f of [.76,.68,.60,.52]){
    energy.dispatchEvent(new PointerEvent('pointermove',{pointerId:2,clientX:f*120}));
    move(f);
    if(r.lights.last)retained++;
    framePixels();
  }
  window.dispatchEvent(new PointerEvent('pointercancel',{pointerId:2}));
  log('Energy after arrow '+arrow+', nudge history '+nudge+', drag history '+retained+'/4');
  assert(arrow===3001&&nudge&&retained===4&&!magnet.drag,'unexpected slider jump or afterglow reset');
  manualInput(5);
  $('#magReset').click();
  edit('energy',0);
  assert(+$('#mag-value-field').value===10,'linked lobe field');
  edit('field',21.62);
  assert(Math.abs(m.budget.energy-950)<1,'linked energy');
  edit('input',100);edit('release',700);edit('flux',25);edit('radius',4);edit('kev',12);
  const state=m.read();
  assert(state.release===700&&state.input===100&&state.kev===12&&state.radius===4&&
    Math.abs(state.flux-25)<1e-6,'manual settings on input');
  click('quiet');
  const quiet=framePixels();
  click('expansion');
  const bright=framePixels();
  let difference=0;
  for(let i=0;i<bright.length;i+=4)difference+=Math.abs(bright[i+1]-quiet[i+1]);
  difference/=r.w*r.h;
  assert(difference>.1&&shot.kp===5&&target===5&&!shot.substorm.expansion,'instant optical response '+difference);
  log('PASS manual expansion at fixed Kp 5, mean green change '+difference.toFixed(2));
  manualInput(8);
  const high=framePixels();
  edit('release',0);
  assert(!r.lights.last&&m.read().release===0,'manual release still interpolating');
  const instant=framePixels();
  r.lights.reset();
  const clean=framePixels();
  // Quantization at the display boundary can flip the low bit in a few
  // channels. A delayed green response changes most of the arc.
  let changed=0,residual=0;
  for(let i=0;i<instant.length;i++){
    changed+=Math.abs(instant[i]-high[i]);
    residual+=Math.abs(instant[i]-clean[i]);
  }
  assert(changed>r.w*r.h&&residual<instant.length*.0001,'same-frame release edit '+residual);
  log('PASS first frame after manual release edit at Kp 8');
  manualInput(5);edit('release',700);
  $('#magHold').click();
  const active=magnet.frame(shot,.2);
  assert(active.t>shot.t&&m.budget.energy<state.energy&&active.windGain!==shot.windGain,'running model on separate shot');
  r.draw(active);
  wallMode.click();
  const frozen=m.seconds,preview=framePixels();
  assert(!magnet.advanced&&panel.hidden&&r.params===shot,'magnetosphere outside Full');
  assert(JSON.stringify(shot)===baseline,'changed Wallpaper parameters after expansion');
  // Reinitializing the half-float history on the same scene can flip the
  // last display bit. Require identical inputs and count that noise explicitly.
  let changedBytes=0,largest=0;
  for(let i=0;i<preview.length;i++){
    const error=Math.abs(preview[i]-reference[i]);
    if(error){changedBytes++;largest=Math.max(largest,error);}
  }
  log('Wallpaper comparison '+changedBytes+'/'+preview.length+' channels, maximum delta '+largest);
  assert(largest<=1&&changedBytes<preview.length*.001,'changed Wallpaper pixels after expansion');
  paused=false;tick(1050);paused=true;cancelAnimationFrame(frame);
  assert(r.params===shot&&m.seconds===frozen,'magnetosphere clock running in Wallpaper');
  log('PASS isolated Wallpaper preview after Full expansion');
  wallMode.click();
  assert(magnet.advanced&&m.seconds===frozen,'restored manual session');
  $('#magOpen').click();await next();
  click('automatic');$('#wind-reset').click();
  magnet.frame(shot,10);
  assert(!m.ready&&storm.disabled,'empty automatic Start');
  $('#wind-generated').click();
  $('#magSouth').click();magnet.frame(shot,12);updateWind();
  assert(m.driver.bz<0&&magnet.generated&&windTarget.coupling!==magnet.generated.coupling,'separate model wind pulse');
  $('#wind-manual').click();$('#magReset').click();$('#magSouth').click();
  for(let i=0;i<80&&m.age===null;i++)magnet.frame(shot,.5);
  assert(m.phase==='onset'&&m.age!==null&&!player.run&&shot.kp===5,'user-enabled onset at fixed Kp');
  let peak=0,maxJump=0,last=magnet.frame(shot,0).substorm.charge;
  for(let i=0;i<1800;i++){
    const s=magnet.frame(shot,1/60).substorm;
    maxJump=Math.max(maxJump,Math.abs(s.charge-last));
    last=s.charge;
    peak=Math.max(peak,s.winding,s.expansion);
  }
  assert(peak>.5&&peak<=1&&maxJump<.04,'bounded event response');
  storm.click();magnet.frame(shot,10);
  assert(m.age===null&&m.blocked,'stop automatic storm');
  click('manual');$('#magReset').click();
  manualInput(0);framePixels();
  assert(storm.disabled&&!r.lights.last,'manual zero reference');
  manualInput(5);$('#wind-generated').click();advanceWind(0);
  const expanded=magnet.frame(shot,1/60);
  storm.click();
  const first=magnet.frame(shot,1/60);
  const jump=Math.max(...['winding','advance'].map(key=>Math.abs(first.substorm[key]-expanded.substorm[key])));
  magnet.frame(shot,12-1/60);updateWind();
  assert(Math.abs(m.age-720)<.001&&m.phase==='expansion'&&!storm.disabled,'timed manual storm');
  const front=magnet.frame(shot,0);
  storm.click();assert(m.read().release===0&&m.held,'manual stop');
  const offset=Math.abs(front.windOffset-magnet.frame(shot,1/60).windOffset);
  log('Start geometry step '+jump.toFixed(5)+', Stop offset step '+offset.toFixed(5)+' km');
  assert(jump<.01&&offset<.01,'discontinuous timed event');
  $('#wind-manual').click();advanceWind(0);
  click('standard');
  assert(!magnet.advanced&&!player.run&&!storm.disabled,'back to Standard');
  click('manual');$('#magReset').click();
  log('PASS magnetosphere controls, clock, automatic onset and stop');
}
function checkDrawer(body){
  const b=body.getBoundingClientRect(),dock=$('footer').getBoundingClientRect();
  assert(document.querySelectorAll('footer details[open]').length===1,'exclusive settings');
  assert(b.height>20&&b.top>=0&&Math.abs(b.left-dock.left)<1&&Math.abs(b.right-dock.right)<1&&
    Math.abs(b.bottom+8-dock.top)<1,'inspector aligned 8 px above the rail');
  assert(body.scrollWidth<=body.clientWidth+1,'drawer overflow '+body.parentElement.id);
}
async function checkSimulator(){
  const r=engine,g=r.g,bytes=r.geometryBytes;
  assert(simulator&&shot.full&&!shot.desktop&&r.terrain,'full simulator startup');
  assert(isLive&&live.getAttribute('aria-checked')==='true','Live at startup');
  if(test==='optics'){
    await checkOptics();
    return;
  }
  if(test==='bench'){
    r.resize(3440,1440);
    for(const enabled of [false,true]){
      setWallpaperPreview(enabled);
      for(const k of [2,5,8])await measure(k);
    }
    return;
  }
  if(test==='live'){
    paused=false;setLive(true);
    await liveReply;
    for(let i=0;i<260&&!windReceived;i++)await delay(50);
    setPaused(true);
    assert(latest&&!warning&&target===latest.kp,'NOAA Kp request');
    assert(windSample&&windReceived,'NOAA solar wind requests');
    log('L1 '+JSON.stringify(windSample));
    shot.kp=target;
  }else{
    manualInput(2);r.draw(shot);
    assert(r.lights.history&&r.lights.last,'low Kp oxygen history');
    assert(lab.mode==='off','manual Kp wind default');
    $('#wind-noaa').click();
    assert(lab.mode==='noaa'&&$('#wind-noaa').getAttribute('aria-pressed')==='true','NOAA wind at fixed Kp');
    manualInput(5);
    $('#wind-manual').click();
    assert(magnet.model.mode==='automatic'&&target===5&&!player.run,'Manual selects wind-driven storms');
    $('#mag-standard').click();
    $('#wind-south').click();
    assert(!magnet.advanced,'explicit button trigger survives a preset');
    const bz=$('#wind-value-bz');
    assert(bz.valueAsNumber===-10&&lab.manual.speed===600,'southward preset');
    bz.value='-12';bz.dispatchEvent(new Event('input'));
    assert(lab.manual.bz===-12&&lab.manual.bt>12,'linked field');
    $('#wind-range-speed').value='650';
    $('#wind-range-speed').dispatchEvent(new Event('input'));
    assert(lab.manual.speed===650&&lab.manual.pressure===SpaceWeather.ramPressure(650,8),'linked pressure');
    $('#wind-south').click();
    shot.substorm=player.sample(shot.pattern,shot.clock);
    if(test==='check')checkWindResponse();
    if(test==='smoke')$('#wind-generated').click();
    if(test==='wide'||test==='views'){
      for(let i=0;i<1200;i++){
        shot.clock+=.5;
        advanceWind(.5);
        shot.substorm=player.sample(shot.pattern,shot.clock);
        assert(!player.run&&!shot.substorm.burst&&!shot.substorm.expansion,'unexpected Full event');
      }
      assert(storm.getAttribute('aria-pressed')==='false'&&$('#windCharge').hidden,'automatic controls in Full');
      log('PASS 600 seconds in Full without automatic storms');
      wallMode.click();
      const entered=shot.clock;
      for(let i=0;i<500&&!player.run;i++){
        shot.clock+=.05;
        advanceWind(.05);
        shot.substorm=player.sample(shot.pattern,shot.clock);
      }
      assert(player.run?.windStarted&&shot.kp===5&&!$('#windCharge').hidden,'Wallpaper wind onset');
      log('PASS Wallpaper onset after '+(shot.clock-entered).toFixed(2)+' seconds, Kp '+shot.kp);
      wallMode.click();
      assert(!player.run&&!lab.inhibited&&storm.getAttribute('aria-pressed')==='false','automatic storm left Wallpaper');
    }
    storm.click();
    const run=player.run;
    assert(run&&target===5,'start a local substorm');
    shot.clock=run.start+StormPlayer.growth+Substorm.sample(shot.pattern,run.onset).rise+11;
    shot.t=shot.clock*driftRate(shot.kp);
    shot.substorm=player.sample(shot.pattern,shot.clock);stormLabel();updateWind();
    for(let i=0;i<180;i++)advanceWind(1/60);
    const phase=shot.substorm;
    r.draw(shot);
    if(test==='check'){checkWindResponse();checkWindAfterglow();}
    assert(r.lights.full&&!r.lights.veil&&!r.lights.blocks,'native full volume');
    const pattern=shot.pattern;
    wallMode.click();r.draw(shot);
    assert(!shot.full&&shot.desktop&&!r.terrain&&r.geometryBytes<bytes,'free terrain');
    assert(shot.kp===5&&shot.pattern===pattern&&player.run===run&&shot.substorm===phase,'preserve storm');
    if(r.h>=900)assert(r.lights.veil?.h===660,'desktop layer');
    const home=shot.focus;
    moveCursor(1,0);trackCursor(.4);assert(shot.focus===home,'sky moved with cursor');
    wallMode.click();r.draw(shot);
    assert(r.terrain&&r.geometryBytes===bytes&&shot.full&&!r.lights.veil,'restore full scene');
    assert(shot.kp===5&&shot.pattern===pattern&&player.run===run,'restore event');
    if(test==='check'){
      restorePose('{"v":1,"az":120,"alt":70}');view();
      wallMode.click();resetPose();wallMode.click();
      assert(shot.focus===base.az&&shot.az===wrap(base.az),'reset during preview');
      const ext=g.getExtension('WEBGL_lose_context');
      if(ext){
        const back=new Promise(resolve=>restored=resolve);
        ext.loseContext();await delay(200);ext.restoreContext();await back;
        assert(shot.desktop&&!engine.terrain&&wallMode.getAttribute('aria-pressed')==='true','safe recovery');
        engine.draw(shot);
        wallMode.click();engine.draw(shot);
        assert(engine.terrain&&shot.full&&shot.pattern===pattern&&player.run===run,'return after recovery');
        $('#message').textContent='';
        log('PASS context recovery');
      }
    }
    assert(engine.g.getError()===engine.g.NO_ERROR,'simulator WebGL');
  }
  await document.fonts.ready;
  const rect=canvas.getBoundingClientRect(),footer=$('footer'),boxes=[];
  const [width,height]=test==='wide'?[3440,1440]:test==='check'?[640,480]:[1280,720];
  assert(Math.abs(rect.left)<1&&Math.abs(rect.top)<1&&Math.abs(rect.right-innerWidth)<1&&
    Math.abs(rect.bottom-innerHeight)<1,'canvas margins');
  assert(Math.abs(engine.g.drawingBufferWidth-width)<=2&&Math.abs(engine.g.drawingBufferHeight-height)<=2,
    'native canvas size');
  assert(footer.scrollWidth<=footer.clientWidth+1&&footer.scrollHeight<=footer.clientHeight+1,'footer overflow');
  const dock=footer.getBoundingClientRect();
  const control=id=>{
    const el=$('#'+id),b=el.getBoundingClientRect();
    assert(b.left>=0&&b.right<=innerWidth&&b.top>=0&&b.bottom<=innerHeight&&b.width>4,'bounds '+id);
    assert(el.contains(document.elementFromPoint(b.left+b.width/2,b.top+b.height/2)),'hit target '+id);
    for(const [name,a] of boxes)
      assert(a.right<=b.left||b.right<=a.left||a.bottom<=b.top||b.bottom<=a.top,name+' overlaps '+id);
    boxes.push([id,b]);
  };
  for(const id of ['live','range','storm','about','quit','weatherSummary','magOpen','viewSummary']){
    control(id);
    const b=boxes.at(-1)[1];
    assert(b.top>=dock.top&&b.bottom<=dock.bottom,'control outside bar '+id);
  }
  $('#viewSummary').click();await next();
  checkDrawer($('#viewDetails .drawer'));
  for(const id of ['wallMode','follow','reset'])control(id);
  const escape=(repeat=false)=>window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',repeat,bubbles:true,cancelable:true}));
  escape();
  assert(!$('#viewDetails').open&&document.activeElement===$('#viewSummary'),'Escape restores focus');
  escape(true);
  if(test==='check'){
    wallMode.click();
    escape(true);
    assert(shot.desktop,'holding Escape changed preview');
    escape();
    assert(shot.full,'Escape exits preview before closing the viewer');
  }
  if(test==='check'){
    $('#about').click();
    const dialog=$('dialog');
    assert(dialog.open&&dialog.getClientRects().length,'help did not open');
    dialog.querySelector('button').click();
    await next();
    assert(!dialog.open,'help did not close');
  }
  $('#weatherSummary').click();
  updateWind();await next();
  checkDrawer($('#weatherDetails .wind-body'));
  assert(footer.getBoundingClientRect().top===dock.top,'moving bottom bar');
  assert($('#wind-value-bz').offsetWidth>48&&$('#wind-value-speed').offsetWidth>48,'primary wind inputs');
  $('#moreWind').click();
  checkDrawer($('#weatherDetails .wind-body'));
  for(const key of Object.keys(WindLab.fields)){
    const input=$('#wind-value-'+key);
    assert(input.getBoundingClientRect().width>48,'numeric width '+key);
  }
  $('#moreWind').click();
  if(test==='check'||test==='views'||test==='wide')await checkMagnetosphere();
  await snapshot(magnet.advanced?magnet.frame(shot,0):shot);
  log('PASS layout '+r.w+'x'+r.h+' native and wallpaper');
  magnet.close();
  $('#weatherDetails').open=false;
}
async function verify(){
  // Smoke and Live exercise real launches. Compare rendering modes on the same sky.
  if(test!=='smoke'&&test!=='live')shot.pattern=Float32Array.of(.41,.68,.3,.56);
  await checkSimulator();
  if(shot.desktop){
    range.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));
    assert(shot.full,'Escape must leave Wallpaper preview before closing');
  }
  // The host accepts a successful Escape only after the entire suite has returned.
  log('PASS simulator '+test);
  range.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));
}
verify().catch(fail);
