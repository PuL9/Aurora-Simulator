'use strict';
const $=s=>document.querySelector(s), canvas=$('canvas'), options=new URLSearchParams(location.search);
const test=options.get('test'),wallpaper=options.get('wallpaper')==='1';
const simulator=!wallpaper;
const demo=simulator&&options.get('demo')==='1';
if(simulator){
  document.body.classList.add('simulator','fullscreen');
  protectSliderScroll($('footer'));
  const viewport=window.visualViewport;
  if(viewport){
    const footer=$('footer');
    const accountForKeyboard=()=>{
      const editing=document.activeElement?.matches?.('footer input[type=number]');
      const inset=editing&&viewport.scale===1?Math.max(0,innerHeight-viewport.height-viewport.offsetTop):0;
      footer.style.setProperty('--keyboard',inset+'px');
      footer.classList.toggle('keypad',inset>100);
    };
    viewport.addEventListener('resize',accountForKeyboard);
    viewport.addEventListener('scroll',accountForKeyboard);
    footer.addEventListener('focusin',accountForKeyboard);
    footer.addEventListener('focusout',accountForKeyboard);
  }
  $('footer').addEventListener('click',e=>{
    const details=e.target.closest?.('button.close')?.closest('details');
    if(!details)return;
    details.open=false;
    details.querySelector('summary').focus({preventScroll:true});
  });
  $('#quit').onclick=()=>post('close');
  window.addEventListener('keydown',e=>{
    if(e.key==='Escape'&&!e.repeat&&!$('dialog').open){
      e.preventDefault();
      const drawer=$('footer details[open]');
      if(drawer){
        drawer.open=false;
        drawer.querySelector('summary').focus({preventScroll:true});
      }else if(shot.desktop)setWallpaperPreview(false);
      else post('close');
    }
  });
}
// A touch on a range track can fire input before the browser recognizes a swipe.
// Commit the first value only after a tap or an intentional horizontal drag.
function protectSliderScroll(footer){
  let touch;
  footer.addEventListener('pointerdown',e=>{
    if(e.isPrimary&&e.pointerType==='touch'&&e.target.matches('.drawer input[type=range]')){
      touch={id:e.pointerId,slider:e.target,initial:e.target.value,x:e.clientX,y:e.clientY};
    }
  },true);
  footer.addEventListener('input',e=>{
    if(!touch||e.target!==touch.slider)return;
    e.stopImmediatePropagation();
    touch.value=e.target.value;
    e.target.value=touch.initial;
  },true);
  function commit(e){
    if(touch?.id!==e.pointerId)return;
    const {slider,value}=touch;
    touch=null;
    if(value!==undefined){
      slider.value=value;
      slider.dispatchEvent(new Event('input',{bubbles:true}));
    }
  }
  footer.addEventListener('pointermove',e=>{
    if(touch&&Math.abs(e.clientX-touch.x)>Math.max(6,Math.abs(e.clientY-touch.y)))commit(e);
  });
  footer.addEventListener('pointerup',commit);
  footer.addEventListener('pointercancel',e=>{if(touch?.id===e.pointerId)touch=null;});
}
if(wallpaper)document.body.classList.add('wallpaper');
const log=s=>post('log '+s);
const next=()=>new Promise(requestAnimationFrame);
const base=Object.freeze({v:1,az:305.56,alt:25});
const driftRate=kp=>.235+.118*Math.min(kp,4.5)+.02*Math.max(kp-4.5,0);
// A single sky per launch. It survives pauses, Kp changes and WebGL recovery.
// The terrain noise, star clock and saved view are deliberately independent.
const shot={...base,focus:base.az,kp:0,t:0,clock:0,substorm:null,now:Date.now(),
  full:simulator,desktop:wallpaper,drive:1,quiet:0,pattern:Curtains.newPattern()};
const pose={...base};
let homeAz=base.az;
const range=$('#range'),live=$('#live'),follow=$('#follow'),statusText=$('#status');
const bearing=$('#bearing'),angle=$('#angle'),needle=$('#needle');
let engine,assets,contextLost=false,paused=true,frame=0,previous=0,due=0,frames=0;
let following=false,drag=null,saveTimer=0;
let reducedMotion=false;
let isLive=false,manual=4.5,target=0,hasTarget=false,latest=null,warning='',poll=0;
const fmt=(x,n)=>x.toFixed(n);
const clock=ms=>new Date(ms).toISOString().slice(11,16)+' UTC';

function restorePose(text){
  const prior=pose.alt;
  let view;
  try {view=JSON.parse(text);} catch {}
  if(view?.v===1&&Number.isFinite(view.az)&&view.az>=0&&view.az<360&&
     Number.isFinite(view.alt)&&view.alt>=-70&&view.alt<=90) {
    pose.az=view.az;pose.alt=view.alt;
  }else Object.assign(pose,base);
  // The host supplies a saved view at startup and when the wallpaper's
  // resting direction changes. Mouse gestures never move the sky.
  shot.focus=homeAz=pose.az;
  if(prior!==pose.alt)alignTilt(!following);
}
function savePose(now=false){
  clearTimeout(saveTimer);
  const save=()=>post('save '+JSON.stringify(pose));
  if(now)save();else saveTimer=setTimeout(save,160);
}
function directions(){
  if(wallpaper)return;
  const deg=wrap(shot.az);
  const compass=['N','NE','E','SE','S','SW','W','NW'][Math.round(deg/45)%8];
  const heading=fmt(Math.round(deg*10)%3600/10,1)+'° '+compass;
  const elevation=(shot.alt>0?'+':'')+fmt(shot.alt,1)+'°';
  if(bearing.textContent!==heading)bearing.textContent=heading;
  if(angle.textContent!==elevation)angle.textContent=elevation;
  needle.style.transform='rotate('+deg+'deg)';
}
// Independent gesture history prevents vertical mouse movement from
// changing the horizontal anchor, including after a pause or reversal.
const deadZone=1/3,restMs=450;
class FollowAxis {
  constructor(centre,radius,omega){
    this.radius=radius;this.omega=omega;
    this.reset(centre);
    this.snap(centre);
  }
  reset(centre=this.centre){
    this.centre=this.angle=this.aim=centre;
    this.start=this.peak=this.last=.5;
    this.time=-Infinity;
  }
  snap(angle){
    this.value=angle;this.velocity=0;
  }
  move(x,now){
    x=clamp(x,0,1);
    if(x===this.last)return;
    const direction=Math.sign(this.peak-this.start);
    if(now-this.time>=restMs){
      this.start=this.peak=this.last;
      this.angle=this.aim;
    }else if(direction*(this.peak-x)>deadZone){
      this.start=this.peak;
      this.angle=this.aim;
    }
    this.last=x;this.time=now;
    if((this.peak-this.start)*(x-this.peak)<0)return;
    const delta=x-this.start,travel=Math.abs(delta)-deadZone;
    if(travel<=1e-10)return;
    this.peak=x;
    // Ease into the turn just outside the dead zone and out near the edge.
    const room=(delta>0?1-this.start:this.start)-deadZone;
    const f=clamp(travel/Math.max(.5-deadZone,room),0,1);
    const limit=this.centre+Math.sign(delta)*this.radius;
    this.aim=this.angle+(limit-this.angle)*f*f*(3-2*f);
  }
  step(dt){
    if(this.value===this.aim&&this.velocity===0)return false;
    // Exact critically damped solution, retaining momentum on reversals.
    const w=this.omega,d=this.value-this.aim,k=this.velocity+w*d,decay=Math.exp(-w*dt);
    this.value=this.aim+(d+k*dt)*decay;
    this.velocity=(this.velocity-w*k*dt)*decay;
    if(Math.abs(this.value-this.aim)<.001&&Math.abs(this.velocity)<.01)this.snap(this.aim);
    return true;
  }
}
// Pan is relative to the saved azimuth. Tilt is an absolute elevation.
const pan=new FollowAxis(0,8,1.65),tilt=new FollowAxis(base.alt,2.5,1.45);
// Blend the two ranges without resetting the pointer anchors or camera velocity.
const reduction=new FollowAxis(0,1,4);
function setReducedMotion(enabled){
  if(enabled===reducedMotion)return;
  reducedMotion=enabled;
  reduction.aim=Number(enabled);
  if(!following||(pan.value===0&&tilt.value===tilt.centre))reduction.snap(reduction.aim);
}
function alignTilt(snap){
  const floor=shot.desktop||following?base.alt:-70;
  const level=clamp(pose.alt,floor,90);
  const centre=following?clamp(level,floor+tilt.radius,90-tilt.radius):level;
  tilt.reset(centre);
  if(snap)tilt.snap(level);
  else if(tilt.value<floor)tilt.snap(floor);
}
function view(){
  let yaw=clamp(pan.value,-pan.radius,pan.radius),alt=tilt.value;
  if(following&&reduction.value>0){
    // Map the square of independent gestures to a disk with a radius of 1°.
    // x² + y² - x²y² <= 1, including simultaneous motion toward a corner.
    const x=yaw/pan.radius,y=clamp((alt-tilt.centre)/tilt.radius,-1,1);
    const weight=clamp(reduction.value,0,1);
    yaw+=weight*(x*Math.sqrt(1-y*y*.5)-yaw);
    alt+=weight*(tilt.centre+y*Math.sqrt(1-x*x*.5)-alt);
  }
  shot.az=wrap(pose.az+yaw);
  shot.alt=clamp(alt,shot.desktop||following?base.alt:-70,90);
  shot.restAlt=pose.alt;
  directions();
}
function setFollow(active){
  following=active;
  drag=null;pan.reset();alignTilt(false);
  if(wallpaper)tilt.snap(tilt.centre); // Start still when the pointer is in the dead zone.
  follow.setAttribute('aria-pressed',active);
  canvas.classList.toggle('follow',active);
  view();
}
function resetPose(){
  Object.assign(pose,base);shot.focus=homeAz=pose.az;
  pan.snap(0);tilt.snap(base.alt);
  setFollow(false);savePose(true);
}
function resetCursor(){pan.reset();tilt.reset();}
function moveCursor(x,y,now=performance.now()){
  pan.move(x,now);
  if(Number.isFinite(y))tilt.move(1-y,now);
}
function trackCursor(dt){
  const yawChanged=pan.step(dt),heightChanged=tilt.step(dt);
  if(reduction.step(dt)||yawChanged||heightChanged)view();
}
function setAngles(az,alt){
  pose.az=wrap(az);pose.alt=clamp(alt,-70,90);
  alignTilt(true);view();savePose();
}
function stopDrag(e){
  if(drag&&drag.id===e.pointerId){
    drag=null;savePose(true);
  }
}
canvas.addEventListener('pointerdown',e=>{
  if(shot.desktop||e.button!==0||following||drag)return;
  canvas.setPointerCapture(e.pointerId);
  drag={x:e.clientX,y:e.clientY,id:e.pointerId,...pose};
});
canvas.addEventListener('pointermove',e=>{
  if(wallpaper)return;
  if(following){
    const rect=canvas.getBoundingClientRect();
    moveCursor((e.clientX-rect.left)/Math.max(1,rect.width-1),
               (e.clientY-rect.top)/Math.max(1,rect.height-1));
  }else if(drag&&drag.id===e.pointerId){
    setAngles(drag.az-(e.clientX-drag.x)*126/canvas.clientWidth,
      drag.alt+(e.clientY-drag.y)*64/canvas.clientHeight);
  }
});
if(simulator)document.body.addEventListener('pointerleave',()=>{if(following)resetCursor();});
for(const event of ['lostpointercapture','pointerup','pointercancel'])canvas.addEventListener(event,stopDrag);
window.addEventListener('keydown',e=>{
  if(wallpaper||!engine||e.altKey||e.ctrlKey||e.metaKey||e.target===range||$('dialog').open||
     e.target?.closest?.('footer'))return;
  const da=Number(e.key==='ArrowRight')-Number(e.key==='ArrowLeft');
  const de=Number(e.key==='ArrowUp')-Number(e.key==='ArrowDown');
  if((da||de)&&!shot.desktop){
    e.preventDefault();
    if(following)setFollow(false);
    const step=e.shiftKey?10:2;
    setAngles(pose.az+da*step,pose.alt+de*step);
  }
  if(e.key==='Home'){e.preventDefault();resetPose();}
});
follow.onclick=()=>setFollow(!following);
$('#reset').onclick=resetPose;
$('#about').onclick=()=>$('dialog').showModal();
for(let k=0;k<=9;k++){
  const tick=document.createElement('span');
  tick.style.left=k/9*100+'%';tick.textContent=k;
  $('.scale').appendChild(tick);
}

// NOAA reports time-shifted L1 data. Experiments supply conditions at
// Earth, so editing a field does not require waiting through a transit.
const windHistory={};
const lab=simulator?new WindLab():null;
let magnet=null;
const windPanel=simulator?new WindPanel(lab,mode=>chooseWind(mode,true),()=>updateWind(),()=>{
  if(isLive&&hasTarget){lab.selected=true;manual=target;setLive(false);}
}):null;
let windSample=null,windReceived=false,nextWindRequest=0;
let windTarget=SpaceWeather.drivers(null),weatherCheck=0,nextWindFrame=0;
let coupling=0,compression=0,twist=0,quietCoupling=0;
// The lightweight renderer has its own storm policy. The optional Full
// magnetosphere never enables automatic events in this player.
let autoStorms=false;
if(simulator){
  $('#weatherDetails').ontoggle=()=>{if($('#weatherDetails').open)updateWind();};
  Object.assign(shot,{windGain:1,windWidth:1,windOffset:0,windInput:null,
    windSupply:0,windThermal:0,windCompression:0,windShear:0});
}

function syncStormPolicy(){
  const automaticWind=autoStorms&&lab.mode==='manual';
  if(!automaticWind){
    lab.energy=0;
    lab.cooldown=0;
    if(player.run?.windStarted)requestStorm(false,true);
  }
  player.setDriven(!autoStorms||automaticWind||lab.mode==='generated',shot.pattern,shot.clock,shot.kp>0);
}

function chooseWind(mode,fromPanel=false){
  const prior=lab.mode;
  lab.selected=true;
  lab.select(mode);
  syncStormPolicy();
  if(fromPanel&&shot.full&&mode==='manual')magnet?.selectManualWind();
  updateWind();
  if(fromPanel&&shot.full)magnet?.refresh();
  if(mode==='noaa'&&prior!==mode)pollNOAA();
}

function updateWind(now=Date.now()){
  weatherCheck=now+5000;
  const valid=isLive?latest&&!NOAA.stale(latest.ms,now):simulator&&manual>0;
  if(!simulator){
    windTarget=SpaceWeather.drivers(valid?windSample:null,now);
    return;
  }
  const mode=lab.mode;
  const switched=shot.full&&magnet?.syncWindTrigger();
  const local=lab.sample(target,shot.clock,player.run);
  const shown=shot.full&&magnet?.advanced?magnet.wind(local,valid?windSample:null,now):local;
  let message='';
  if(local){
    windTarget=WindLab.response(local);
    const fixed=mode==='manual';
    const hint=!fixed?'Start storm creates a new wind profile for this Kp, independent of NOAA and manual inputs.':
      autoStorms?'Changes apply immediately. Sustained southward Bz can trigger a substorm in Wallpaper.':
      'At Earth now. Compare the same wind speed with northward or southward Bz.';
    windPanel.display(shown,fixed?'At Earth · instant':'Based on Kp',hint,
      fixed?'Manual':'Generated','Simulated conditions at Earth',isLive,target);
    if(!fixed)message=magnet?.advanced?magnet.label:player.run?'Generated · '+player.phase(shot.substorm):'Ready to generate';
  }else if(mode==='off'){
    windTarget=SpaceWeather.drivers(null);
    windPanel.display(null,'Wind disabled',magnet?.advanced?'The tail receives no solar wind input. Manual input power is independent.':
      autoStorms?'The natural cycle and Start storm still work at the selected Kp.':
      'Use Start storm for a local substorm at the selected Kp.',
      'Kp only','Wind influence disabled',isLive,target);
    message='Kp only';
  }else{
    const s=windSample;
    const mag=s&&!NOAA.stale(s.magMs,now),plasma=s&&!NOAA.stale(s.windMs,now);
    windTarget=SpaceWeather.drivers(valid?s:null,now);
    const values={...(mag?{bt:s.bt,by:s.by,bz:s.bz}:{}),
      ...(plasma?{speed:s.speed,density:s.density,temperature:s.temperature,pressure:s.pressure}:{})};
    const stamp=mag||plasma?clock(s.ms):windReceived?'Offline':'Waiting';
    const tip='Magnetic field '+(mag?clock(s.magMs):'unavailable')+' · Plasma '+(plasma?clock(s.windMs):'unavailable');
    windPanel.display(values,'NOAA · L1 measurements','The scene uses earlier measurements estimated to be arriving at Earth now. These readings do not predict local visibility.',
      stamp,tip,isLive,target);
    message=!valid?'Waiting for a valid Kp':plasma&&s.arrival&&!NOAA.stale(s.driverMs,now)?
      'Estimated transit to Earth · '+Math.round(s.delayMinutes)+' min':'No recent arrivals · Kp only';
  }
  nextWindFrame=shot.clock+.2;
  windStatus(message);
  if(shot.full&&magnet){
    if(switched){magnet.refresh();stormControls();}
    magnet.updateResponse(shown,valid?windSample:null,now);
  }
}

function windStatus(message){
  if(lab.mode==='manual'){
    const pct=Math.min(99,Math.floor(lab.energy*100));
    message=player.run?(player.run.windStarted?'Wind triggered · ':'')+player.phase(shot.substorm):
      player.tail?'Previous arc fading':
      !autoStorms?'Wind changes apply immediately':
      lab.inhibited?'Stopped · Weaken the wind to rearm':
      lab.cooldown>0?'Recovering · '+Math.ceil(lab.cooldown)+' s':
      windTarget.loading*1.65>1?'Energy building · '+pct+'%':
      lab.energy>.01?'Below threshold · '+pct+'%':'Quiet · Try South to build energy';
  }
  if(!target&&lab.mode!=='noaa')message='Set Kp above 0 with the bottom slider';
  windPanel.status(message,autoStorms?(player.run?.windStarted?1:lab.energy):null);
}
function receiveWind(data){
  if(simulator&&lab.mode!=='noaa'){nextWindRequest=0;return;}
  const [mag,wind]=data.slice(5).split('\n');
  windReceived=true;
  const sample=windSample=SpaceWeather.latest(mag,wind,Date.now(),windHistory);
  updateWind();
  log('canvas wind '+(sample?'L1 '+clock(sample.ms)+' delay='+(sample.delayMinutes?.toFixed(1)??'none'):'unavailable'));
}
function advanceWind(dt){
  const editing=simulator&&lab.mode==='manual';
  const generated=simulator&&lab.mode==='generated';
  const redraw=simulator&&shot.clock>=nextWindFrame;
  if(shot.now>=weatherCheck||(redraw&&generated))updateWind(shot.now);
  else if(redraw&&editing){windStatus();nextWindFrame=shot.clock+.2;}
  if(simulator){
    const busy=!autoStorms||!!(player.run||player.tail);
    if(lab.charge(dt,windTarget.loading,target,busy))requestStorm(true,true);
    shot.windInput=editing?lab.manual:null;
  }
  // Manual edits describe conditions at Earth on this frame. Drive the
  // shape and the steady precipitation directly, independently of onset.
  if(editing){
    ({coupling,compression,twist}=windTarget);
    shot.windGain=.74+.87*coupling+.3*compression;
    shot.windWidth=.72+.86*windTarget.softness;
    shot.windOffset=0;
    shot.windSupply=(.12+.8*coupling)*(1+.55*compression);
    shot.windThermal=windTarget.softness-.35;
    shot.windCompression=compression;
    shot.windShear=.22*twist;
  }else{
    const f=-Math.expm1(-dt/(generated?1.4:12));
    coupling+=(windTarget.coupling-coupling)*f;
    compression+=(windTarget.compression-compression)*f;
    twist+=(windTarget.twist-twist)*f;
    if(simulator){
      const blend=-Math.expm1(-dt/1.4);
      const gain=generated ? .85+.40*windTarget.coupling+.16*windTarget.compression : 1;
      shot.windGain+=(gain-shot.windGain)*blend;
      shot.windWidth+=((generated?1+.14*(windTarget.softness-.5):1)-shot.windWidth)*blend;
      shot.windOffset+=((generated?45*windTarget.twist:0)-shot.windOffset)*blend;
      shot.windSupply*=1-blend;
      shot.windThermal*=1-blend;
      shot.windCompression*=1-blend;
      shot.windShear*=1-blend;
    }
  }
  shot.drive=1+.065*coupling+.035*compression;
  shot.t+=dt*driftRate(shot.kp)*(1+.10*coupling+.035*twist);
  // Never carry experimental energy into the quiet NOAA sky. Preserve
  // a gradual fade on source changes and a dark manual zero reference.
  if(simulator){
    const measured=isLive&&lab.mode==='noaa'?windTarget.coupling:0;
    quietCoupling=editing?0:quietCoupling+(measured-quietCoupling)*-Math.expm1(-dt/12);
  }else quietCoupling=coupling;
  shot.quiet=isLive&&quietCoupling>1e-5&&shot.kp<.5?(1-2*shot.kp)*quietCoupling:0;
}

function source(){
  // Keep the readout and the sky on the same target while waiting for NOAA.
  // An expired record can predate a newer manual selection.
  const fresh=latest&&!NOAA.stale(latest.ms);
  if(!isLive||fresh){
    target=isLive?latest.kp:manual;
    hasTarget=true;
  }
  const kp=target;
  range.value=String(kp);
  range.classList.toggle('unknown',!hasTarget);
  range.style.setProperty('--level',kp/9*100+'%');
  live.setAttribute('aria-checked',isLive);
  const number=hasTarget?fmt(kp,isLive||!Number.isInteger(kp*10)?2:1):'—';
  $('#value').textContent=number;
  range.setAttribute('aria-valuetext',hasTarget?'Kp '+number:'No data');
  const time=latest?clock(latest.ms):'';
  const unavailable=warning&&isLive;
  statusText.classList.toggle('warning',!!unavailable);
  statusText.title=!isLive?'':fresh?'NOAA · '+new Date(latest.ms).toISOString().slice(0,10)+' '+time:
    hasTarget?'Using the last selected Kp until a fresh NOAA reading arrives':'No NOAA data';
  statusText.textContent=!isLive?'Manual':!fresh?(warning||'Loading NOAA…'):
    unavailable?warning+' · '+time.slice(0,5):'NOAA '+time;
  updateWind();
  stormControls();
}
function receiveData(text){
  if(!isLive)return;
  const record=NOAA.latest(text);
  if(!record)warning='Offline';
  else if(record.stale)warning='Stale';
  else if(!latest||record.ms>=latest.ms){
    latest=record;warning='';
  }
  if(latest&&NOAA.stale(latest.ms))warning='Stale';
  source();
  log('noaa '+(warning||'ok')+' '+(latest?latest.kp+' '+new Date(latest.ms).toISOString():'no value')+
    ' target Kp='+(hasTarget?target:'unknown'));
}
function pollNOAA(){
  clearTimeout(poll);
  const readWind=simulator?lab.mode==='noaa':isLive;
  if((!isLive&&!readWind)||paused||contextLost)return;
  if(latest&&NOAA.stale(latest.ms)){warning='Stale';source();}
  if(isLive)post('kp');
  const now=Date.now();
  if(readWind&&(now>=nextWindRequest||now<nextWindRequest-120000)){
    nextWindRequest=now+120000;
    post('wind');
  }
  poll=setTimeout(pollNOAA,60000);
}
function setLive(on){
  isLive=on;warning='';clearTimeout(poll);
  if(simulator&&!lab.selected){lab.select(on?'noaa':'off');syncStormPolicy();}
  if(on&&latest&&NOAA.stale(latest.ms))warning='Stale';
  source();
  if(on||simulator)pollNOAA();
}
function applyActivity(text){
  let value;
  try{value=JSON.parse(text);}catch{return;}
  if(!value||typeof value.live!=='boolean'||!Number.isFinite(value.kp)||
     value.kp<0||value.kp>9||!Number.isInteger(value.kp*10))return;
  if(value.reduced_motion!==undefined&&typeof value.reduced_motion!=='boolean')return;
  setReducedMotion(value.reduced_motion===true);
  if(value.live===isLive&&(isLive||manual===value.kp))return;
  manual=value.kp;
  setLive(value.live);
  log('canvas activity '+(isLive?'live':manual));
}
// Manual substorms change only the event sent to the curtains.
const storm=$('#storm'),stage=$('#stage'),player=new StormPlayer(simulator);
function stormControls(){
  if(!simulator)return;
  if(shot.full&&magnet?.advanced){magnet.controls();return;}
  const active=!!player.run;
  storm.setAttribute('aria-pressed',active);
  storm.textContent=active?'Stop storm':'Start storm';
  storm.disabled=!active&&target===0;
  storm.title=active?'End the substorm gradually':'Start a local substorm at the current Kp';
  stormLabel();
}
function stormLabel(){
  const prefix=player.run?.windStarted?'Wind · ':'';
  const text=target===0?(hasTarget?'Set Kp above 0':'Waiting for Kp')
    :prefix+player.phase(shot.substorm);
  if(stage.textContent!==text)stage.textContent=text;
}
function requestStorm(start,windStarted=false){
  if(!simulator||start===!!player.run||(start&&target<=0))return;
  if(start&&windStarted&&(!autoStorms||lab.mode!=='manual'))return;
  player.toggle(shot.pattern,shot.clock,shot.kp>0);
  if(start){
    player.run.windStarted=windStarted;
    lab.seed=((lab.seed||shot.pattern[2])+.61803398875)%1;
    lab.cooldown=0;
  }
  if(lab.mode==='manual'&&!windStarted)lab.inhibited=!start&&windTarget.loading>=.25;
  lab.energy=0;
  shot.substorm=player.sample(shot.pattern,shot.clock);
  stormControls();updateWind();
}
storm.onclick=()=>{
  if(shot.full&&magnet?.advanced)magnet.toggleStorm();
  else requestStorm(!player.run);
};
live.onclick=()=>setLive(!isLive);
range.addEventListener('input',()=>{manual=range.valueAsNumber;setLive(false);});

// Only the fullscreen simulator can switch renderers. The desktop stays
// in its own mode and never reads the viewer preference or loads terrain.
const wallMode=$('#wallMode');
let priorFollow=false;
function setWallpaperPreview(enabled,restoring=false){
  if(!simulator||(!engine&&!restoring)||contextLost||enabled===shot.desktop)return;
  if(enabled){
    priorFollow=following;
    shot.focus=pose.az;
  }else shot.focus=homeAz;
  shot.desktop=enabled;shot.full=!enabled;
  autoStorms=enabled&&!restoring;
  syncStormPolicy();
  magnet?.desktop(enabled);
  stormControls();
  updateWind();
  drag=null;
  if(!restoring)engine.setTerrain(enabled?null:assets.terrain);
  setFollow(enabled||priorFollow);
  pan.snap(0);tilt.snap(tilt.centre);view();
  wallMode.setAttribute('aria-pressed',enabled);
  $('#viewSummary strong').textContent=enabled?'Wallpaper':'View';
  $('#viewSummary').setAttribute('aria-label',enabled?'Wallpaper preview':'View');
  if(!restoring)log('canvas mode '+(enabled?'wallpaper':'full')+' geometry='+engine.geometryBytes);
}
wallMode.onclick=()=>setWallpaperPreview(!shot.desktop);

function resize(){
  if(!engine||contextLost)return;
  const rect=canvas.getBoundingClientRect();
  if(rect.width<1||rect.height<1)return;
  const w=Math.max(1,Math.round(rect.width*devicePixelRatio));
  engine.resize(w,Math.max(1,Math.round(rect.height*devicePixelRatio)));
}
// While the window moves through many sizes per second, let CSS rescale the
// existing frame. Rebuild the HDR and MSAA buffers once the edges settle.
let resizeTimer=0,trimTimer=0;
function scheduleResize(){
  clearTimeout(resizeTimer);
  if(!paused)resizeTimer=setTimeout(()=>{if(!paused)resize();},105);
}
function advanceKp(dt){
  if(target===shot.kp)return;
  if(simulator&&!isLive){shot.kp=target;return;}
  // A single tray selection can jump across the entire slider. Bound the
  // speed of long moves, keeping the short response for small adjustments.
  const step=(target-shot.kp)*(1-Math.exp(-dt*(isLive?1.25:12)));
  shot.kp+=clamp(step,-6*dt,6*dt);
  if(Math.abs(shot.kp-target)<.0001)shot.kp=target;
}
function tick(ms){
  if(paused||contextLost||failed)return;
  frame=requestAnimationFrame(tick);
  if(ms<due-.5)return;
  // At 175 Hz the preview averages 60 fps. Don't make up missed frames after a stall.
  due=Math.max(due,ms-12)+1000/60;
  const dt=previous?clamp((ms-previous)/1000,0,shot.full ? .5 : .08):0;
  previous=ms;
  trackCursor(dt);
  advanceKp(dt);
  shot.now=Date.now(); shot.clock+=dt;
  advanceWind(dt);
  const playing=!!player.run;
  shot.substorm=simulator?player.sample(shot.pattern,shot.clock):null;
  if(playing){
    if(player.run)stormLabel();
    else{
      if(autoStorms&&lab.mode==='manual')lab.cooldown=15;
      stormControls();updateWind();
    }
  }
  engine.draw(shot.full&&magnet?.advanced?magnet.frame(shot,dt):shot);frames++;
}
function scheduleTrim(){
  if(trimTimer||contextLost||!engine?.sky)return;
  trimTimer=setTimeout(()=>{
    trimTimer=0;
    if(paused&&!contextLost&&engine){
      engine.trimPaused();
      log('canvas released idle buffers');
    }
  },30000);
}
function setPaused(value){
  // A hidden launch or context restore can allocate a frame while already paused.
  if(value)scheduleTrim();
  else {clearTimeout(trimTimer);trimTimer=0;}
  if(paused===value)return;
  paused=value;
  previous=due=0;
  clearTimeout(poll);
  cancelAnimationFrame(frame);
  if(paused)log('canvas stop frames='+frames+' t='+shot.t.toFixed(3));
  if(!paused&&!contextLost&&engine){
    pollNOAA();resize();frame=requestAnimationFrame(tick);
    log('canvas run frames='+frames+' t='+shot.t.toFixed(3));
  }
}
let hiddenByHost=false;
function visibility(){if(!test&&engine&&!contextLost)setPaused((!wallpaper&&document.hidden)||hiddenByHost);}
document.addEventListener('visibilitychange',visibility);
let restored,initialState,seenData;
const initial=new Promise(resolve=>initialState=resolve);
const liveReply=new Promise(resolve=>seenData=resolve);
host.addEventListener('message',({data})=>{
  if(typeof data!=='string')return;
  if(data.startsWith('wind ')){receiveWind(data);return;}
  if(wallpaper&&data.startsWith('activity ')){
    if(engine||contextLost)applyActivity(data.slice(9));
    return;
  }
  if(wallpaper&&following&&data.startsWith('cursor ')){
    if(data==='cursor leave'){resetCursor();return;}
    const [x,y]=data.slice(7).split(' ').map(Number);
    if(Number.isFinite(x))moveCursor(x,y);
    return;
  }
  if(data.startsWith('view ')){restorePose(data.slice(5));view();}
  if(data==='resume'||data==='pause'){
    hiddenByHost=data==='pause';
    initialState();
    if(engine)visibility();
  }else if(data.startsWith('noaa ')||data==='offline'){
    receiveData(data==='offline'?'':data.slice(5));seenData();
  }else if(data==='savefailed'){
    $('#message').textContent='Could not save the view';
    setTimeout(()=>{if(!contextLost)$('#message').textContent='';},3500);
  }
});
canvas.addEventListener('webglcontextlost',e=>{
  e.preventDefault();contextLost=true;
  setPaused(true);engine=null;
  $('#message').textContent='Restoring the scene…';
  log('canvas context lost');
});
canvas.addEventListener('webglcontextrestored',()=>{
  contextLost=false;
  // Do not repeatedly request the same large buffers after a GPU reset.
  const safeMode=shot.full;
  if(safeMode)setWallpaperPreview(true,true);
  engine=new Renderer(canvas,shot.desktop?{stars:assets.stars,windLab:simulator}:assets,log);
  resize();$('#message').textContent='';
  if(safeMode){
    $('#message').textContent='Graphics restored in Wallpaper mode. Turn Wallpaper off for full detail.';
    setTimeout(()=>{if(!contextLost&&!failed)$('#message').textContent='';},8000);
  }
  log('canvas context restored');
  if(test)restored?.();else visibility();
});
async function load(path){
  const response=await fetch(path,{cache:'no-store'});
  if(!response.ok)throw Error('Could not load '+path);
  return response.arrayBuffer();
}
async function start(){
  // Only ordinary browsers need a local asset bundle and a replacement for WebView2.
  if(!host.postMessage)await new Promise((resolve,reject)=>{
    const script=document.createElement('script');
    script.src='browser.js';
    script.onload=()=>host.postMessage?resolve():reject(Error('Rebuild Aurora Live to update browser.js.'));
    script.onerror=()=>reject(Error('Could not load browser.js. Rebuild Aurora Live.'));
    document.head.appendChild(script);
  });
  post('ready');
  const read=host.loadAsset??load;
  const [stars,terrain]=await Promise.all([read('stars.bin'),wallpaper?null:read('terrain.bin'),initial]);
  assets={stars,terrain,windLab:simulator};
  if(simulator){
    const module=await import(host.panelUrl??'./magnetosphere-ui.js');
    magnet=await module.createPanel();
  }
  engine=new Renderer(canvas,assets,log);
  resize();
  $('main').inert=$('footer').inert=wallpaper;
  $('#message').textContent='';
  if(demo){
    chooseWind('manual');
    $('#wind-south').click();
    manual=5;setLive(false);shot.kp=target;
    if(pose.alt<25){pose.alt=27.5;alignTilt(true);view();}
    $('#weatherDetails').open=true;
  }else if(simulator)setLive(true);
  if(test){
    const script=document.createElement('script');
    script.src='verify.js';document.head.appendChild(script);
  }else{
    new ResizeObserver(scheduleResize).observe($('main'));
    if(wallpaper){
      const timing=Substorm.firstCycle(shot.pattern);
      log('canvas first cycle (s) '+Object.entries(timing).map(([k,t])=>k+'='+t.toFixed(1)).join(' '));
      setFollow(options.get('follow')==='1');
      const value=options.get('kp');
      if(value!=='live')manual=clamp(Number(value),0,9);
      setLive(value==='live');
      shot.kp=target;
      engine.draw(shot);
      if(engine.g.getError()!==engine.g.NO_ERROR)throw Error('WebGL wallpaper');
      post('wallpaper-ready '+engine.w+' '+engine.h+' '+(following?1:0)+' '+(isLive?'live':shot.kp));
    }
    visibility();
  }
}
start().catch(fail);
