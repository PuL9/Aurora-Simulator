'use strict';

// Simulator experiments use conditions at Earth. Only the NOAA path has a
// propagation delay. All times below are compressed seconds of visible play.
class WindLab {
  static fields={
    bz:['Bz','nT',-35,35,.1,2],
    by:['By','nT',-35,35,.1,2],
    bt:['Total field · Bt','nT',0,60,.1,2],
    speed:['Speed','km/s',250,1200,1,0],
    density:['Density','cm⁻³',.1,100,.1,2],
    pressure:['Pressure','nPa',0,0,.01,2],
    temperature:['Temperature','K',1000,2000000,1000,0]
  };

  // The paired presets differ in field orientation alone.
  static preset(name){
    const s=name==='reset'?{speed:400,bz:2,by:1,bt:5,density:5,temperature:100000}:
      {speed:600,bz:name==='south'?-10:10,by:2,bt:12,density:8,temperature:180000};
    return {...s,pressure:SpaceWeather.ramPressure(s.speed,s.density)};
  }

  static bounds(key,s){
    if(key==='pressure')return [.1,100].map(n=>SpaceWeather.ramPressure(s.speed,n));
    if(key==='bt')return [Math.hypot(s.by,s.bz),60];
    return WindLab.fields[key].slice(2,4);
  }

  static edit(s,key,value){
    if(!Object.hasOwn(WindLab.fields,key)||!Number.isFinite(value))return s;
    const [low,high]=WindLab.bounds(key,s);
    const next={...s,[key]:Math.max(low,Math.min(high,value))};
    // Pdyn is a second way of editing density, with speed held fixed.
    if(key==='pressure')next.density=next.pressure/SpaceWeather.ramPressure(next.speed,1);
    next.pressure=SpaceWeather.ramPressure(next.speed,next.density);
    next.bt=Math.max(next.bt,Math.hypot(next.by,next.bz));
    return next;
  }

  static response(s){
    const {coupling,twist}=SpaceWeather.magneticResponse(s,s.speed);
    // Proton pressure and magnetic pressure, both in nPa. The bounded
    // thermal fraction is a visual control for diffuse structure only.
    // https://omniweb.gsfc.nasa.gov/ftpbrowser/bow_derivation.html
    const thermal=1.380649e-8*s.density*s.temperature;
    const magnetic=3.978874e-4*s.bt*s.bt;
    const softness=thermal/Math.max(1e-12,thermal+magnetic);
    const compression=(s.pressure-2)/(s.pressure+2);
    // Loading is a visual model, not a quantitative onset predictor.
    // Northward fields and pressure pulses alone cannot launch a test.
    const south=Math.min(1,Math.max(0,-s.bz/3));
    const loading=Math.max(0,(coupling-.35)/.41)*south*(1+.09*compression);
    return {coupling,twist,compression,softness,loading};
  }

  // Estimate how much of the old luminous footprint a manual edit
  // invalidates. A small nudge should never erase the whole afterglow.
  static lightChange(previous,current){
    if(!previous)return 1;
    const a=WindLab.response(previous),b=WindLab.response(current);
    return Math.min(1,5*Math.max(Math.abs(a.coupling-b.coupling),Math.abs(a.twist-b.twist),
      Math.abs(a.compression-b.compression),Math.abs(a.softness-b.softness)));
  }

  static generate(kp,clock,run,seed){
    // A compression front precedes the sustained southward field. Give
    // each requested event a different profile, independent of telemetry.
    const f=kp/9,phase=seed*2*Math.PI;
    const age=run?Math.max(0,clock-run.start):0;
    const end=run?run.end+StormPlayer.growth:1;
    const ramp=(a,b)=>{const x=Math.max(0,Math.min(1,(age-a)/(b-a)));return x*x*(3-2*x);};
    const front=ramp(0,5)*(1-ramp(8,33));
    const pulse=ramp(0,10)*(1-ramp(end*.34,end*.98));
    const strength=(.85+.25*seed)*pulse;
    const speed=335+135*f+strength*(65+380*f)+front*42;
    const density=3+3*f+front*(5+10*f)+strength*(1+4*f);
    const bz=1.5-(4.5+22*f)*strength+1.1*pulse*Math.sin(phase+age*.17);
    const by=1.2+(2+9*f)*strength*Math.cos(phase+age*.082);
    const bt=Math.hypot(bz,by,3+2*f+front*5+strength*2);
    const temperature=52000+f*68000+front*160000+strength*(44000+390000*f);
    return {speed,density,bz,by,bt,temperature,pressure:SpaceWeather.ramPressure(speed,density)};
  }

  constructor(){
    this.mode='noaa';
    this.selected=false;
    this.manual=WindLab.preset('reset');
    this.energy=0;
    this.inhibited=false;
    this.cooldown=0;
    this.seed=0;
  }

  select(mode){
    if(this.mode===mode)return;
    this.mode=mode;
    this.energy=0;
    // Returning to an unchanged southward field cannot undo an explicit stop.
  }

  sample(kp,clock,run){
    if(this.mode==='manual')return this.manual;
    if(this.mode==='generated')return WindLab.generate(kp,clock,run,this.seed);
    return null;
  }

  // The reservoir leaks when the southward drive weakens. The exact
  // exponential update gives the same timing at different frame rates.
  charge(dt,input,kp,busy){
    if(this.mode!=='manual'||kp<=0){
      this.energy=0;
      return false;
    }
    if(input<.25)this.inhibited=false;
    if(busy||this.inhibited){this.energy=0;return false;}
    if(this.cooldown>0){this.cooldown=Math.max(0,this.cooldown-dt);return false;}
    const level=Math.min(1.9,1.65*input);
    this.energy+=(level-this.energy)*-Math.expm1(-dt/10);
    if(this.energy<1)return false;
    this.energy=0;
    return true;
  }
}
