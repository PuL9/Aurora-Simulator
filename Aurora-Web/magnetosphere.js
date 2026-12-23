// Reduced tail energy model for Aurora Live. All integration uses physical
// seconds, TJ and GW. Coefficients below are simulation choices, not telemetry.
const earth=6371000,mu0=4*Math.PI*1e-7;
const area=Math.PI*(10*earth)**2,volume=2*area*40*earth;
const onsetTJ=950,leakSeconds=14400,releaseSeconds=900;
const onsetEnd=600,expansionEnd=2100,recoveryEnd=4500;
export const timing={onsetEnd,expansionEnd,recoveryEnd,onsetTJ};
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));

// Transverse-field Akasofu epsilon in SI, with sin²(theta/2) folded into B.
// https://doi.org/10.1186/s40623-019-1048-0
export function epsilonGW(wind){
  if(!wind)return null;
  const {speed,by,bz}=wind;
  if(![speed,by,bz].every(Number.isFinite)||speed<=0)return null;
  const field=(Math.hypot(by,bz)-bz)*.5e-9;
  const watts=4*Math.PI/mu0*(1000*speed)*field**2*(7*earth)**2;
  return Number.isFinite(watts)?watts/1e9:null;
}

export function localDriver(wind){
  const power=epsilonGW(wind);
  return power===null?null:{power,bz:wind.bz};
}

// Use the same propagation window as the viewer. Compute epsilon for each
// arriving plasma/IMF pair before averaging the nonlinear power estimate.
export function arrivalDriver(history,sample,now){
  const recent=t=>Number.isFinite(t)&&t>=now-900000&&t<=now+90000;
  if(!recent(sample?.windMs)||!recent(sample?.magMs)||!recent(sample?.arrival?.magMs))return null;
  const {fields=[],wind=[]}=history;
  let weight=0,power=0,bz=0,j=0;
  for(const p of wind){
    if(!(p.speed>0))continue;
    const age=now-p.ms-1.5e9/(p.vx<0?-p.vx:p.speed);
    if(age<0||age>900000)continue;
    while(j+1<fields.length&&Math.abs(fields[j+1].ms-p.ms)<Math.abs(fields[j].ms-p.ms))j++;
    const b=fields[j];
    if(!b||Math.abs(b.ms-p.ms)>30000)continue;
    const value=epsilonGW({speed:p.speed,by:b.by,bz:b.bz});
    if(value===null)continue;
    const w=Math.exp(-age/300000);
    power+=w*value;bz+=w*b.bz;weight+=w;
  }
  return weight?{power:power/weight,bz:bz/weight}:null;
}

// Equivalent two-lobe geometry. W is the excess over a 10 nT reference.
// Flux is the change through one lobe. Tension is a local force density.
export function geometry(energyTJ,radiusRE){
  const field2=1e-16+2*mu0*Math.max(0,energyTJ)*1e12/volume;
  const field=Math.sqrt(field2);
  return {fieldNT:field*1e9,pressureNPa:field2/(2*mu0)*1e9,
    tensionAN:field2/(mu0*Math.max(1,radiusRE)*earth)*1e18,
    fluxMWb:Math.max(0,field-1e-8)*area/1e6};
}

export function reserveTJ(fieldNT){
  return Math.max(0,fieldNT**2-100)*1e-18*volume/(2*mu0*1e12);
}

const ledger=energy=>({energy,initial:energy,loaded:0,lost:0,spent:0});
const defaults=()=>({energy:950,input:186,release:533,kev:4,radius:15,area:1});
export const limits={energy:[0,6000],input:[0,2500],release:[0,4000],kev:[.2,20],radius:[1,60],area:[.1,5]};
const ramp=x=>{const u=clamp(x,0,1);return u*u*(3-2*u);};

export class Magnetosphere {
  constructor(){
    this.manual=defaults();
    this.rate=60;
    this.mode='standard';
  }
  get mode(){return this._mode;}
  set mode(value){
    if(this._mode===value)return;
    this._mode=value;
    this.reset();
  }
  reset(){
    const fixed=this.mode==='manual';
    this.budget=ledger(fixed?this.manual.energy:0);
    this.phase=fixed?'expansion':'quiet';
    this.held=fixed;
    this.age=null;
    this.blocked=false;
    this.driver=null;
    this.seconds=0;
    this.next=0;
  }
  resetInputs(){
    this.manual=defaults();
    this.reset();
  }
  edit(key,value){
    if(!Number.isFinite(value)||!Object.hasOwn(this.manual,key))return;
    this.manual[key]=clamp(value,...limits[key]);
    // Changing the reserve defines a new initial condition.
    if(key==='energy')this.budget=ledger(this.manual.energy);
  }
  select(phase){
    this.phase=phase;
    this.age=null;
    this.held=true;
  }
  get ready(){
    if(this.mode==='automatic')return this.budget.energy>=onsetTJ;
    return this.mode==='manual'&&this.budget.energy>0&&this.manual.release>0;
  }
  start(){
    if(!this.ready)return false;
    this.age=0;
    this.phase='onset';
    this.blocked=false;
    this.held=false;
    return true;
  }
  stop(){
    this.age=null;
    this.phase='quiet';
    this.held=this.mode==='manual';
    this.blocked=this.mode==='automatic';
  }
  // Input feeds both prompt dissipation and the tail. The effective input
  // saturates smoothly so extreme IMF experiments cannot diverge.
  get input(){
    if(this.mode==='manual')return this.manual.input;
    const raw=this.driver?.power??0;
    return raw/(1+raw/2500);
  }
  get unloading(){
    if(this.age===null)return 0;
    return ramp(this.age/onsetEnd)*(1-ramp((this.age-expansionEnd)/(recoveryEnd-expansionEnd)));
  }
  get requested(){
    if(this.phase==='quiet'||this.phase==='growth')return 0;
    return this.manual.release*(this.age===null?1:this.unloading);
  }
  get release(){
    const stored=this.budget.energy*1000/releaseSeconds;
    if(this.mode==='manual')return Math.min(this.requested,.9*this.input+stored);
    return this.unloading*stored;
  }
  get leakage(){return 1/leakSeconds+this.input/6e6;}
  // Seconds of viewing time for a constant driver, outside a recovery interval.
  // This is the inverse of advance(dt,0,0), not a forecast from the L1 data.
  get steadyChargeSeconds(){
    const {energy}=this.budget;
    if(energy>=onsetTJ)return 0;
    const limit=.0009*this.input/this.leakage;
    if(limit<=onsetTJ)return Infinity;
    return Math.log1p((onsetTJ-energy)/(limit-onsetTJ))/this.leakage/this.rate;
  }
  get footprint(){return this.mode==='manual'?this.manual.area:1;}
  read(){
    const {energy}=this.budget,input=this.input,release=this.release;
    const loss=.1*input+energy*1000*this.leakage;
    // Five percent of dissipated power feeds this effective footprint.
    // GW / million km² numerically equals mW/m².
    const electronGW=.05*(release+loss);
    const fixed=this.mode==='manual';
    const flux=electronGW/this.footprint;
    const kev=fixed?this.manual.kev:1+7*flux/(flux+24);
    const radius=fixed?this.manual.radius:30-20*energy/(950+energy);
    return {energy,input,release,loss,net:input-release-loss,electronGW,flux,kev,radius,
      phase:this.phase,...geometry(energy,radius)};
  }
  // Integrate a fixed draw (GW) plus a fraction of the remaining energy
  // per second. Split dissipation into leakage and release in the ledger.
  advance(dt,draw,k){
    const b=this.budget,w=b.energy,p=this.input,leak=this.leakage;
    const decay=k+leak,source=(.9*p-draw)/1000;
    const delta=(source/decay-w)*-Math.expm1(-decay*dt);
    const drained=Math.max(0,source*dt-delta);
    b.loaded+=p*dt/1000;
    b.lost+=.1*p*dt/1000+drained*leak/decay;
    b.spent+=drained*k/decay+draw*dt/1000;
    b.energy=Math.max(0,w+delta);
  }
  integrate(dt){
    if(this.mode!=='manual')return this.advance(dt,0,this.unloading/releaseSeconds);
    const request=this.requested,available=.9*this.input;
    if(request<=available)return this.advance(dt,request,0);
    // Once the tail can no longer supply the requested power, its excess
    // decays on the same time scale as Automatic. Split exactly at the
    // crossing so the display and the integrated balance use the same cap.
    const deficit=(request-available)/1000;
    const boundary=deficit*releaseSeconds;
    const excess=this.budget.energy-boundary;
    if(excess>0){
      const leak=this.leakage;
      const crossing=Math.log1p(excess*leak/(boundary*leak+deficit))/leak;
      if(crossing>=dt)return this.advance(dt,request,0);
      this.advance(crossing,request,0);
      dt-=crossing;
    }
    this.advance(dt,available,1/releaseSeconds);
  }
  step(dt,driver,kp,allowRearm=true){
    if(this.mode==='standard')return;
    const auto=this.mode==='automatic';
    driver=Number.isFinite(driver?.power)&&driver.power>=0&&Number.isFinite(driver.bz)?driver:null;
    this.driver=driver;
    if(auto&&allowRearm&&driver&&driver.bz>=0)this.blocked=false;
    if(this.held||!(dt>0)||!Number.isFinite(dt))return;
    // Split at physical seconds, independent of the animation frame rate.
    let remaining=Math.min(60,dt)*clamp(this.rate,1,120);
    while(remaining>1e-8){
      const d=Math.min(remaining,1-(this.seconds%1));
      if(auto&&this.age===null){
        const loading=driver?.bz<0&&this.input>0&&this.seconds>=this.next;
        this.phase=loading&&!this.blocked?'growth':'quiet';
        if(loading&&!this.blocked&&kp>0&&this.ready)this.start();
      }
      this.integrate(d);
      this.seconds+=d;
      remaining-=d;
      if(this.age!==null){
        this.age+=d;
        this.phase=this.age<onsetEnd?'onset':this.age<expansionEnd?'expansion':'recovery';
        if(this.age>=recoveryEnd){
          this.age=null;
          this.phase='quiet';
          this.next=this.seconds+900;
          if(!auto)this.held=true;
        }
      }
    }
    if(!auto)this.manual.energy=this.budget.energy;
  }
}
