'use strict';
// An optical event in the preview, not an estimate of a local substorm.
// Time is seconds of visible animation. Kp controls the available light in
// the shader, never the event clock or the position within an event.
const Substorm=(()=>{
  function ramp(a,b,x){
    const f=Math.max(0,Math.min(1,(x-a)/(b-a)));
    return f*f*(3-2*f);
  }

  // Generate independent choices per event without keeping a mutable RNG.
  // A seek, resize or context restore can reconstruct any phase directly.
  function choice(pattern,index,channel){
    let v=Math.imul(index,0x9e3779b1)^Math.imul(channel+1,0x85ebca6b);
    v^=Math.floor(pattern[channel%4]*0x1000000);
    v=Math.imul(v^(v>>>16),0x7feb352d);
    v=Math.imul(v^(v>>>15),0x846ca68b);
    return ((v^(v>>>16))>>>0)/4294967296;
  }

  function sample(pattern,seconds){
    const first=20+14*pattern[2];
    const period=128+42*pattern[3];
    const interval=period+30;
    // Change event parameters during the dark gap. With jitter included,
    // the switch is >=0.695 periods after onset and >=0.155 before the next.
    const index=Math.floor((seconds-first)/interval+.23);
    const pick=i=>choice(pattern,index,i);
    const offset=index===0?0:(pick(0)-.5)*.15*interval;
    const age=seconds-(first+interval*index+offset);
    // Separate gradual brightening from the breakup. Shift all later
    // landmarks equally to preserve the original recovery durations.
    const rise=16+9*pick(3);
    const delay=rise-1;
    const peak=delay+17+11*pick(1);
    const end=delay+period*(.55+.12*pick(2));
    const fade=peak+.49*(end-peak);
    const charge=ramp(-.15*period,-3,age)*(1-ramp(.4*rise,rise+4,age));
    const dip=ramp(-5,-.5,age)*(1-ramp(0,.65*rise,age));
    const burst=ramp(0,rise,age)**1.4*(1-ramp(delay+3,delay+11,age));
    const expansion=ramp(.75*rise,delay+9+4*pick(4),age)*(1-ramp(peak,fade,age));
    const recovery=ramp(peak-3,fade,age)*(1-ramp(fade,end,age));
    const advance=ramp(.8*rise,peak,age)*(1-ramp(peak,end-4,age));
    const amplitude=.79+.52*pick(10);
    // Carry the original event's geometry through a manual release.
    const winding=expansion*ramp(.06,.84,advance)*(.34+.58*ramp(.8,1.27,amplitude));
    const echoAge=age-peak-3-5*pick(5);
    const echo=pick(6)<.42?ramp(0,2,echoAge)*(1-ramp(3,11,echoAge)):0;
    const origin=(pick(7)-.5)*148;
    const direction=pick(8)<.7?-1:1;
    const reach=Math.min(580,Math.max(age-.76*rise,0)*(18+11*pick(9)));
    return {age,rise,peak,end,interval,lead:.15*period,fade,charge,dip,burst,expansion,recovery,advance,winding,echo,origin,direction,reach,amplitude};
  }
  // Seconds of active animation since startup, including the next event's jitter.
  function firstCycle(pattern){
    const {age,rise,peak,end,interval}=sample(pattern,0);
    const start=-age,estimate=start+interval;
    const next=estimate-sample(pattern,estimate).age;
    return {start,bright:start+rise,expanded:start+peak,end:start+end,next};
  }
  return {sample,firstCycle};
})();
