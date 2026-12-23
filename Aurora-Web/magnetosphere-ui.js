import {Magnetosphere,limits,localDriver,arrivalDriver,timing,geometry,reserveTJ} from './magnetosphere.js';

// Use the existing optical envelope and GPU uniforms. Only the Full viewer
// sees this copy. In particular the extra drift never changes the base clock.
function optics(p,m,v,drift){
  const base=Substorm.sample(p.pattern,0);
  const {onsetEnd,expansionEnd,recoveryEnd,onsetTJ}=timing;
  const {age,phase}=m;
  const load=Math.min(1,v.energy/onsetTJ);
  const arc=age===null?
    ({quiet:base.end,growth:-base.lead+(base.lead-3)*load,onset:.9*base.rise,
      expansion:base.peak-1,recovery:base.fade})[phase]:
    age<onsetEnd?base.rise*age/onsetEnd:
    age<expansionEnd?base.rise+(base.peak-base.rise)*(age-onsetEnd)/(expansionEnd-onsetEnd):
    base.peak+(base.end-base.peak)*(age-expansionEnd)/(recoveryEnd-expansionEnd);
  const s=Substorm.sample(p.pattern,arc-base.age);
  const power=1.35*v.release/(v.release+190);
  const tension=v.tensionAN/(v.tensionAN+2);
  const light=v.flux/(v.flux+12);
  const supply=v.input/(v.input+350);
  for(const key of ['burst','expansion','advance','recovery','echo'])s[key]=Math.min(1,s[key]*power);
  s.winding=Math.min(1,s.winding*power*(.5+tension));
  s.charge*=load;
  s.dip*=load;
  return {...p,substorm:s,t:p.t+drift,
    drive:p.drive*(.8+.4*light),
    windGain:p.windGain*(.62+.64*light+.12*supply),
    windSupply:p.windSupply+.35*supply+.25*load,
    windThermal:p.windThermal+.42*(4-v.kev)/(4+v.kev),
    windWidth:p.windWidth*(.72+.56*m.footprint/(1+m.footprint)),
    windCompression:p.windCompression+.26*tension};
}

// Optical persistence runs in viewing seconds. Stopping the energy release
// does not unwind a bright spiral in a single frame.
export class OpticalTransition {
  stop(){
    this.tail=this.last;
    this.elapsed=0;
  }
  apply(p,dt,automatic){
    const s=p.substorm;
    if(automatic){
      for(const key of ['charge','dip']){
        const previous=this.last?.substorm[key]??0;
        s[key]=previous+(s[key]-previous)*-Math.expm1(-dt/.8);
      }
    }
    if(this.tail){
      this.elapsed+=dt;
      const fade=duration=>{
        const x=Math.min(1,this.elapsed/duration);
        return 1-x*x*(3-2*x);
      };
      const blend=(a,b,weight)=>a+(b-a)*weight;
      const light=fade(4);
      for(const key of ['charge','dip','burst','expansion','advance','recovery','echo','reach'])
        s[key]=blend(s[key],this.tail.substorm[key],light);
      for(const key of ['drive','windGain','windSupply','windThermal','windWidth','windCompression','windOffset'])
        p[key]=blend(p[key],this.tail[key],light);
      s.winding=Math.max(s.winding,this.tail.substorm.winding*fade(18));
      if(this.elapsed>=18)this.tail=null;
    }
    this.last=p;
    return p;
  }
}

const fields={
  energy:['Stored energy','TJ',1,'Excess magnetic energy in both tail lobes.'],
  field:['Lobe field','nT',.01,'Equivalent lobe field. Editing this also changes stored energy.'],
  input:['Input power','GW',1,'Effective power arriving in the model.'],
  release:['Release limit','GW',1,'The thumb sets the limit. The bright portion shows the power being released.'],
  kev:['Electron energy','keV',.1,'Higher energies move the deposition toward lower altitudes.'],
  flux:['Energy flux','mW/m²',.01,'Changes the footprint area at the current precipitating power.'],
  radius:['Bend radius','Rᴇ',.1,'Curvature radius in Earth radii. A tighter bend increases magnetic tension.']
};
// Fixed scales keep a moving value readable over the whole storm. The
// adjacent number boxes still accept the wider experimental ranges.
const travel={energy:1500,input:1000,release:1200,kev:10,flux:50,radius:30};
travel.field=geometry(travel.energy,1).fieldNT;
const fine=key=>key==='energy'||key==='release';
const position=(key,x)=>fine(key)?Math.sqrt(x*travel[key]):x;
// On a long track the first pixel can round to zero. Keep the first visible tenth.
const fromPosition=(key,x)=>fine(key)&&x>0?Math.max(.1,Math.round(x*x/travel[key]*10)/10):x;
const modes=['standard','automatic','manual'];
const phases=['quiet','growth','onset','expansion','recovery'];
const title=s=>s[0].toUpperCase()+s.slice(1);
const buttons=names=>names.map(s=>'<button id="mag-'+s+'">'+title(s)+'</button>').join('');
const fmtValue=(x,d=1)=>Number.isFinite(x)?x.toFixed(d):'—';
const put=(el,value)=>{if(el.textContent!==value)el.textContent=value;};

const triggerNames={standard:'Button only',automatic:'Wind-driven',manual:'Direct'};
const triggerTips={
  standard:'Start storms with the button. The wind still shapes the arc.',
  automatic:'Store energy from the wind. Southward Bz can trigger a storm.',
  manual:'Control the energy budget and phase directly in Magnetosphere.'
};
function panelLink(prefix,link){
  return `<button class="panel-link" id="${prefix}-link">${link}
    <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8h10m-5-5 5 5-5 5"/></svg>
  </button>`;
}
const triggerGroup=`
  <div class="bar">
    <h2>Magnetosphere</h2>
    <div class="segments" role="group" aria-label="Storm trigger">
      ${modes.map(mode=>`<button id="mag-${mode}" title="${triggerTips[mode]}">${triggerNames[mode]}</button>`).join('')}
    </div>
    ${panelLink('mag','Solar wind')}
    <button class="close" aria-label="Close magnetosphere">×</button>
  </div>`;
const driverPanel=`
  <div class="result">
  <div class="response-note"><div>
    <b id="responseTitle" role="status"></b>
    <p id="responseHint"></p></div>
    <button id="responseAction" hidden></button>
  </div>
  <div id="windBudget" hidden>
    <div class="energy-label"><span title="Additional magnetic energy in the two lobes of the magnetotail">Stored energy <small id="windThreshold"></small></span><b id="windStored"></b></div>
    <progress id="windStoredBar" max="${timing.onsetTJ}" aria-label="Stored energy toward onset"></progress>
    <div class="energy-label">
      <div><div id="chargeTime"></div><small id="modelTime"></small></div>
      <div class="segments clock-rate" role="group" aria-label="Model time speed">
        ${[1,10,60].map(rate=>`<button id="trigger-x${rate}">${rate}×</button>`).join('')}
      </div>
    </div>
  </div>

    ${panelLink('trigger','Energy')}
  </div>
  <div class="science">
  <div class="response-readings">
    <span id="fieldAtEarth"><span id="fieldDirection">Bz at Earth</span><b id="driverBz">—</b></span>
    <span title="Power estimated from the wind speed, By and Bz before saturation"><span>Coupling ε</span><b id="driverEpsilon">—</b></span>
  </div>
  <div class="mag-flow" id="windPower">
    <span title="Coupling after saturation. Input = ε / (1 + ε / 2500 GW)">Input<b id="driverInput"></b></span>
    <span title="10% of input dissipates immediately. The rest of the losses come from tail leakage.">Losses<b id="driverLoss"></b></span>
    <span title="Power released during the storm">Release<b id="driverRelease"></b></span>
    <span title="Input minus losses and release">Net<b id="driverNet"></b></span>
  </div>
  </div>`;

// Explain the actual gates in the same order as the storm controller.
// A missing Kp and a measured zero have different remedies from a weak driver.
function responseState(m,driver,pulseActive,queued=false){
  const result=(headline,detail,action,button)=>({headline,detail,action,button});
  const auto=m.mode==='automatic',direct=m.mode==='manual';
  if(!target){
    const reason=hasTarget?'Kp is zero':'Kp unavailable';
    const manualWind=lab.mode==='manual';
    return result(reason+(auto?' · onset blocked':manualWind?' · no visible wind response':''),
      auto?'Stored energy can change. Set Kp above zero to allow a storm.':
      manualWind?'Choose a positive Kp to see your wind settings in the sky.':
      'Set a positive Kp to try a storm with the current wind source.',
      'kp','Use manual Kp 5');
  }
  if(queued)return result('Storm in progress','Your wind applies now. Wind-driven takes over when this storm ends.');
  if(!auto&&!direct&&player.run)return result('Storm in progress',
    'Select Manual to use your own wind. The current storm will continue.');
  if(direct)return result(m.held?'Direct control · budget held':'Direct control · running',
    'Magnetosphere controls power and phase. Select Manual to switch to wind-driven storms.');
  if(auto&&m.age!==null)return result(title(m.phase)+' · storm in progress',
    'Stop storm ends this release. To rearm the wind trigger, Bz must reach zero or turn north.');
  if(lab.mode==='off')return result('Solar wind is off',
    'Kp controls the sky. Choose a wind source to experiment with Bz.','manual','Set wind manually');
  if(!driver&&isLive&&(!latest||NOAA.stale(latest.ms)))return result('Live Kp is outdated',
    'The last Kp is still displayed. Set Kp manually or wait for fresh data to use NOAA wind.',
    'kp','Use manual Kp 5');
  if(!driver)return result('No wind estimate at Earth',
    'The model needs paired field and plasma readings from L1. Missing input counts as zero.',
    'manual','Set wind manually');
  if(!auto)return result('Storms start by button',
    lab.mode==='generated'?'Start storm creates a fresh wind profile at this Kp.':
    lab.mode==='noaa'?'The sky uses earlier measurements arriving at Earth. Manual lets you try your own wind.':
    'Wind changes the arc. Reconnect it to let it trigger storms.',
    lab.mode==='manual'?'auto':null,'Reconnect wind');
  if(m.blocked)return result('Stopped · waiting to rearm',
    'Let Bz reach 0 nT or turn north, then turn south again.',
    lab.mode==='manual'?'zero':null,'Set Bz to 0 nT');
  if(m.next>m.seconds)return result('Recovery interval',
    'The wind can still add energy. Automatic onset resumes after the interval.');
  if(lab.mode==='generated'&&!pulseActive)return result('Ready for a wind pulse',
    'Generate a new wind profile at this Kp. A short pulse may not reach the energy threshold.',
    'generate','Generate wind');
  if(driver.bz>=0)return result('Waiting for southward Bz',
    lab.mode==='manual'?'Move Bz below zero to supply energy.':
    'The field at Earth must turn south for automatic onset.',
    lab.mode==='manual'?'south':null,'Set Bz to −22 nT');
  if(m.ready)return result('Ready for onset','The model will start the storm on its next step.');
  if(!Number.isFinite(m.steadyChargeSeconds))return result('Input too weak for onset',
    'Try a more negative Bz or faster wind to overcome losses.',
    lab.mode==='manual'?'south':null,'Set Bz to −22 nT');
  return result('Building energy',target<=3?'The storm will start automatically. It may be faint at low Kp.':
    'The storm will start automatically if this wind holds.');
}
function duration(seconds){
  const t=Math.max(1,Math.round(seconds));
  return t<60?t+' s':Math.floor(t/60)+' min '+t%60+' s';
}
function chargeEstimate(m){
  if(m.age!==null||!target||m.blocked)return null;
  if(m.next>m.seconds)return {seconds:(m.next-m.seconds)/m.rate,event:'to rearm'};
  if(!(m.driver?.bz<0)||lab.mode!=='manual')return null;
  const seconds=m.steadyChargeSeconds;
  if(!Number.isFinite(seconds)||!seconds)return null;
  return {seconds,event:'to onset if steady'};
}

export async function createPanel(){
  const css=document.createElement('link');
  css.rel='stylesheet';
  css.href='./magnetosphere.css';
  await new Promise((resolve,reject)=>{
    css.onload=resolve;
    css.onerror=()=>reject(Error('Could not load magnetosphere controls'));
    document.head.appendChild(css);
  });
  const panel=document.createElement('details');
  panel.id='magDetails';
  panel.name='settings';
  panel.innerHTML=`
    <summary id="magOpen" aria-label="Magnetosphere" title="Energy, storm trigger and direct controls">
      <svg class="energy-ring station-icon" viewBox="0 0 36 36" aria-hidden="true">
        <circle cx="18" cy="18" r="15"/>
        <circle id="ringLevel" cx="18" cy="18" r="15" pathLength="100"/>
        <path d="M10 19h4l3-8 3 14 3-8h3"/>
      </svg>
      <span class="legend"><strong>Energy</strong><small id="magBrief">Button only</small></span>
    </summary>
    <div class="drawer wind-body mag-body">
      ${triggerGroup}
      <div id="magIntro">
        <div><h3>Button only</h3><p>Start a local storm at this Kp. The wind still shapes the light.</p></div>
        <div><h3>Wind-driven</h3><p>The wind builds energy and triggers storms. Manual wind selects this for you.</p></div>
        <div><h3>Direct</h3><p>Set phase, energy and particle properties yourself.</p></div>
      </div>
      <p id="magQueued" hidden>Your wind is active. Wind-driven takes over when this storm ends.</p>
      <div id="magBudget" hidden>
        <div class="mag-balance">
          <div class="mag-head"><span>Stored energy <b id="magEnergy"></b></span><span id="magPhase"></span></div>
          <div class="mag-flow">
            <span title="Wind-driven input includes saturation. Direct uses the selected power.">Input<b id="magInput"></b></span>
            <span title="10% of input plus leakage from the tail">Losses<b id="magLoss"></b></span>
            <span>Release<b id="magRelease"></b></span><span>Net<b id="magNet"></b></span>
          </div>
          <div id="magDriven">
            <div class="mag-head"><span>Solar wind coupling ε</span><b id="magEpsilon"></b></div>
            <progress id="magFill" aria-label="Energy to automatic onset" max="${timing.onsetTJ}"></progress>
          </div>
          <div class="mag-actions">
            <span>Time</span>
            <div class="segments" role="group" aria-label="Model time speed">
              <button id="mag-x1">1×</button><button id="mag-x10">10×</button><button id="mag-x60">60×</button>
            </div>
            <button id="magHold"></button>
            <button id="magSouth" title="Set manual wind to 600 km/s and Bz −10 nT">Use South</button>
            <button id="magReset">Reset</button>
          </div>
          <p id="magState"></p>
        </div>
        <div id="magDirect">
          <div class="segments" role="group" aria-label="Substorm phase">${buttons(phases)}</div>
          <div id="magFields"></div>
        </div>
        <div class="mag-estimates">
          <div class="mag-readings">
            <span>Magnetic pressure<b id="mag-pressure"></b></span>
            <span>Added lobe flux<b id="mag-added"></b></span>
            <span>Magnetic tension<b id="mag-tension"></b></span>
            <span>Electron power<b id="mag-power"></b></span>
            <span>Footprint<b id="mag-area"></b></span>
            <span>Energy flux<b id="mag-flux"></b></span>
            <span>Lobe field<b id="mag-field"></b></span>
            <span>Electron energy<b id="mag-kev"></b></span>
          </div>
          <small>Model estimates · Full simulator only</small>
        </div>
      </div>
    </div>`;
  panel.className='station';
  $('.settings').insertBefore(panel,$('.storm-control'));
  $('#windModel').innerHTML=driverPanel;
  return new Panel(panel);
}

class Panel {
  constructor(panel){
    this.panel=panel;
    this.model=new Magnetosphere();
    this.sessions={standard:this.model};
    this.manualShortcut=false;
    this.weather=$('#weatherDetails');
    this.transition=new OpticalTransition();
    this.drift=0;
    this.seed=shot.pattern[2];
    this.pulse=null;
    this.driver=null;
    this.refreshAt=0;
    this.rows={};
    this.drag=null;
    const finish=e=>{
      if(this.drag&&(!e.pointerId||e.pointerId===this.drag.id))this.drag=null;
    };
    window.addEventListener('pointerup',finish,true);
    window.addEventListener('pointercancel',finish,true);
    window.addEventListener('blur',finish);
    for(const [key,[name,unit,step,tip]] of Object.entries(fields)){
      const row=document.createElement('div');
      row.className='wind-field';row.title=tip;
      row.innerHTML=`<label for="mag-value-${key}">${name}</label>
        <input type="range" id="mag-range-${key}" step="${step}">
        <input type="number" id="mag-value-${key}" step="any"><span>${unit}</span>`;
      $('#magFields').appendChild(row);
      const slider=$('#mag-range-'+key),number=$('#mag-value-'+key);
      for(const el of [slider,number])el.setAttribute('aria-label',name+' in '+unit);
      slider.min=key==='field'?10:key==='flux'?0:limits[key][0];
      slider.max=travel[key];
      if(fine(key))slider.step='any';
      slider.onpointerdown=e=>{
        if(e.button===0)this.drag={id:e.pointerId,slider,moving:false};
      };
      slider.onpointermove=e=>{
        if(this.drag?.id===e.pointerId)this.drag.moving=true;
      };
      slider.onlostpointercapture=finish;
      this.rows[key]={slider,number};
      const edit=x=>{
        if(!Number.isFinite(x))return;
        const prior=this.value(key);
        if(x===prior){
          // A drag past the available flux can leave the native thumb
          // beyond the physical limit even when the model did not change.
          this.displayField(key,this.model.read());
          return;
        }
        const jump=Math.abs(x-prior)>.06*(travel[key]-slider.min);
        if(key==='field')this.model.edit('energy',reserveTJ(x));
        else if(key==='flux'){
          if(x>0)this.model.edit('area',this.model.read().electronGW/x);
        }else this.model.edit(key,x);
        // A drag may skip many pixels between input events. Only a
        // discrete jump can invalidate the existing oxygen footprint.
        if(jump&&!this.drag?.moving)engine?.lights.reset();
        if(this.drag)this.drag.moving=true;
        this.refresh();
      };
      slider.oninput=()=>{
        const x=fromPosition(key,slider.valueAsNumber);
        const value=Math.max(+number.min,Math.min(+number.max,x));
        edit(value);
      };
      slider.onkeydown=e=>{
        const direction={ArrowLeft:-1,ArrowDown:-1,ArrowRight:1,ArrowUp:1}[e.key];
        if(!direction)return;
        const current=this.value(key);
        if(!fine(key)&&current<=travel[key])return;
        e.preventDefault();
        const max=current>travel[key]?+number.max:Math.min(+number.max,travel[key]);
        edit(Math.max(+number.min,Math.min(max,current+direction*step)));
      };
      number.oninput=()=>{
        if(number.validity.valid)edit(number.valueAsNumber);
      };
      number.onchange=()=>{
        if(number.validity.rangeOverflow||number.validity.rangeUnderflow)
          edit(Math.max(+number.min,Math.min(+number.max,number.valueAsNumber)));
      };
      number.onblur=()=>this.displayField(key,this.model.read(),true);
      number.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();number.blur();}};
    }
    this.bindTrigger();
    $('#responseAction').onclick=()=>this.act();
    for(const phase of phases)$('#mag-'+phase).onclick=()=>{
      this.pulse=null;this.model.select(phase);this.jump();
    };
    $('#magHold').onclick=()=>{this.model.held=!this.model.held;this.refresh();};
    $('#magSouth').onclick=()=>{
      if(lab.mode==='generated'){this.generate();updateWind();}
      else{chooseWind('manual');$('#wind-south').click();}
      this.refresh();
    };
    $('#magReset').onclick=()=>{
      if(this.model.mode==='manual')this.model.resetInputs();else this.model.reset();
      this.pulse=null;
      this.jump();
    };
    panel.ontoggle=()=>{
      if(!panel.open)this.drag=null;
      if(!panel.hidden)this.refresh();
    };
    $('#stormEnergy').max=timing.onsetTJ;
    put($('#windThreshold'),'· model threshold '+timing.onsetTJ+' TJ');
    this.refresh();
  }
  bindTrigger(){
    const buttons=modes.map(mode=>$('#mag-'+mode));
    buttons.forEach((button,i)=>{
      button.onclick=()=>this.choose(modes[i]);
      button.onkeydown=e=>{
        const offset={ArrowLeft:-1,ArrowRight:1}[e.key];
        if(!offset)return;
        e.preventDefault();
        // Let the user inspect the options without changing an experiment.
        buttons[(i+offset+buttons.length)%buttons.length].focus();
      };
    });
    $('#trigger-link').onclick=()=>this.open(this.panel);
    $('#mag-link').onclick=()=>this.open(this.weather);
    for(const prefix of ['mag','trigger'])for(const rate of [1,10,60])$('#'+prefix+'-x'+rate).onclick=()=>{
      this.model.rate=rate;
      this.refresh();
    };
  }
  open(panel){
    panel.open=true;
    // A cross-panel link can receive input before the deferred toggle event.
    if(panel===this.weather)updateWind();
    else this.refresh();
    panel.querySelector('summary').focus({preventScroll:true});
    panel.querySelector('.drawer').scrollTop=0;
  }
  setMode(mode){
    // Keep independent experiments intact when comparing trigger modes.
    const next=this.sessions[mode]??=new Magnetosphere();
    next.mode=mode;
    this.model=next;
    this.pulse=null;
    this.drag=null;
    this.drift=0;
    this.refreshAt=0;
  }
  // Only the user's Manual source selection requests this shortcut. Edits,
  // presets, the demo and telemetry never override an explicit trigger.
  selectManualWind(){
    if(this.model.mode!=='automatic')this.manualShortcut=true;
  }
  get queued(){return this.manualShortcut&&!!player.run&&lab.mode==='manual';}
  // Negative numbers can pass through zero while typing. Apply the wind
  // immediately, but wait for the committed sign before clearing Stop.
  get allowRearm(){return lab.mode!=='manual'||!windPanel.editingBz;}
  syncWindTrigger(){
    if(!this.manualShortcut)return false;
    const manualWind=lab.mode==='manual';
    const next=manualWind?'automatic':'standard';
    if(!manualWind)this.manualShortcut=false;
    // The button player keeps its event and Stop command until it finishes.
    if(player.run||next===this.model.mode)return false;
    this.setMode(next);
    this.transition=new OpticalTransition();
    if(player.tail&&shot.substorm){
      this.transition.last={...shot};
      this.transition.stop();
    }
    return true;
  }
  updateResponse(local,sample,now){
    if(!this.weather.open)return;
    if(this.model.mode!=='automatic')
      this.previewDriver=local?localDriver(local):lab.mode==='noaa'?arrivalDriver(windHistory,sample,now):null;
    this.showResponse(this.model.read());
  }
  act(){
    switch(this.action){
      case 'auto':this.choose('automatic');break;
      case 'kp':
        lab.selected=true;
        manual=5;
        setLive(false);
        range.focus({preventScroll:true});
        return;
      case 'manual':
        $('#wind-manual').click();
        $('#wind-manual').focus({preventScroll:true});
        return;
      case 'south':
      case 'zero':
        lab.manual=WindLab.edit(lab.manual,'bz',this.action==='zero'?0:-22);
        updateWind();
        $('#wind-range-bz').focus({preventScroll:true});
        return;
      case 'generate':
        this.generate();updateWind();
        break;
    }
    $('#trigger-link').focus({preventScroll:true});
  }
  showResponse(v){
    const m=this.model,auto=m.mode==='automatic';
    if(lab.mode==='manual')put($('#windCaption'),this.queued?'Wind-driven next':
      auto?'At Earth · Wind-driven':m.mode==='manual'?'At Earth · Direct':'At Earth · Button only');
    const driver=auto?m.driver:this.previewDriver;
    const bz=driver?.bz,direction=bz<0?'Southward':bz>0?'Northward':'';
    put($('#fieldDirection'),lab.mode==='noaa'?'Bz at Earth':direction?direction+' Bz':'Bz at Earth');
    put($('#driverBz'),driver?fmtValue(bz,2)+' nT':'—');
    put($('#driverEpsilon'),driver?fmtValue(driver.power)+' GW':'—');
    $('#windBudget').hidden=$('#windPower').hidden=!auto;
    if(auto){
      put($('#driverInput'),driver?fmtValue(v.input)+' GW':'—');
      put($('#driverLoss'),fmtValue(v.loss)+' GW');
      put($('#driverRelease'),fmtValue(v.release)+' GW');
      put($('#driverNet'),(v.net>0?'+':'')+fmtValue(v.net)+' GW');
      put($('#windStored'),fmtValue(v.energy)+' TJ');
      $('#windStoredBar').value=v.energy;
      const timer=chargeEstimate(m);
      put($('#chargeTime'),timer?'≈ '+duration(timer.seconds)+' '+timer.event:'Model speed');
      put($('#modelTime'),timer?duration(timer.seconds*m.rate)+' in model time':'Charging and storm phases');
      for(const rate of [1,10,60]){
        const button=$('#trigger-x'+rate);
        if(button.getAttribute('aria-pressed')!==String(m.rate===rate))button.setAttribute('aria-pressed',m.rate===rate);
      }
    }
    const pulseActive=this.pulse&&m.seconds/60<this.pulse.start+this.pulse.end;
    const state=responseState(m,driver,pulseActive,this.queued);
    put($('#responseTitle'),state.headline);
    put($('#responseHint'),state.detail);
    const action=$('#responseAction');
    this.action=state.action;
    action.hidden=!state.action;
    if(state.action)put(action,state.button);
  }

  get advanced(){return this.model.mode!=='standard'&&!this.panel.hidden;}
  get label(){return title(this.model.mode)+' · '+title(this.model.phase);}
  close(){
    if(!this.panel.open)return false;
    this.panel.open=false;$('#magOpen').focus();return true;
  }
  desktop(enabled){
    this.drag=null;
    this.panel.hidden=enabled;
    $('#windModel').hidden=enabled;
    $('#stormEnergy').hidden=true;
    if(enabled)this.panel.open=false;
    else if(player.run)this.setMode('standard');
    if(!enabled)this.refresh();
  }
  choose(mode){
    if(!shot.full)return;
    this.manualShortcut=false;
    if(mode===this.model.mode){updateWind();this.refresh();return;}
    if(player.run)requestStorm(false,true);
    if(mode==='automatic')lab.selected=true;
    this.setMode(mode);
    this.jump();
  }
  jump(){
    this.transition=new OpticalTransition();
    engine?.lights.reset();
    updateWind();
    this.refresh();
    stormControls();
  }
  generate(){
    this.seed=(this.seed+.61803398875)%1;
    this.pulse={start:this.model.seconds/60,end:timing.recoveryEnd/60-StormPlayer.growth};
  }
  wind(local,sample,now){
    // A generated pulse belongs to the model clock. Never apply it to the
    // shared wind target or the tail can remain visible in the preview.
    this.generated=null;
    if(lab.mode!=='generated')this.pulse=null;
    if(this.pulse){
      local=WindLab.generate(target,this.model.seconds/60,this.pulse,this.seed);
      this.generated=WindLab.response(local);
    }
    if(this.model.mode==='automatic'){
      this.driver=local?localDriver(local):lab.mode==='noaa'?arrivalDriver(windHistory,sample,now):null;
      this.model.step(0,this.driver,shot.kp,this.allowRearm);
    }else this.driver=null;
    return local;
  }
  toggleStorm(){
    const m=this.model;
    if(m.age!==null){m.stop();this.pulse=null;}
    else if(target<=0||!m.start())return;
    else if(lab.mode==='generated')this.generate();
    // A timed start can replace an already fully expanded manual state.
    this.transition.stop();
    this.refresh();
    updateWind();
  }
  controls(){
    const m=this.model,active=m.age!==null;
    const disabled=!active&&(target<=0||!m.ready);
    if(storm.disabled!==disabled)storm.disabled=disabled;
    if(storm.getAttribute('aria-pressed')!==String(active))storm.setAttribute('aria-pressed',active);
    const auto=m.mode==='automatic';
    const timer=auto?chargeEstimate(m):null;
    const charging=auto&&target>0&&!m.blocked&&m.seconds>=m.next&&m.driver?.bz<0&&Number.isFinite(m.steadyChargeSeconds);
    const waiting=charging?'Charging':'Waiting';
    put(storm,active?'Stop storm':auto&&disabled?waiting:'Start storm');
    const hint=active?'Stop the timed release':target<=0?'Select a positive Kp first':
      disabled&&m.mode==='automatic'?'Load the tail to '+timing.onsetTJ+' TJ first':
      disabled?'Set positive stored energy and a release limit':
      'Run a timed substorm using the stored energy';
    if(storm.title!==hint)storm.title=hint;
    const meter=$('#stormEnergy');
    meter.hidden=!auto;
    if(auto)meter.value=m.budget.energy;
    const status=active?title(m.phase):
      !target?(hasTarget?'Set Kp above 0':'Waiting for Kp'):
      !auto?title(m.phase)+(m.held?' · Held':''):
      m.blocked?'Rearm at Bz ≥ 0':
      m.seconds<m.next?'Recovery interval':
      lab.mode==='off'?'Wind off':!m.driver?'No wind at Earth':
      m.driver.bz>=0?'Needs Bz < 0':
      !Number.isFinite(m.steadyChargeSeconds)?'Low input':
      m.ready?'Ready for onset':timer?'≈ '+duration(timer.seconds)+' · '+m.rate+'×':'Charging';
    put(stage,status);
  }
  frame(p,dt){
    const m=this.model;
    // Do not integrate away a value underneath the moving pointer.
    m.step(this.drag&&m.mode==='manual'?0:dt,this.driver,target,this.allowRearm);
    const v=m.read();
    this.drift+=dt*driftRate(p.kp)*1.3*v.release/(v.release+360);
    if(p.clock>=this.refreshAt||this.lastPhase!==m.phase){
      this.refreshAt=p.clock+.2;
      this.refresh(v);
    }
    if(this.generated){
      const {coupling,compression,softness,twist}=this.generated;
      p={...p,windGain:.85+.4*coupling+.16*compression,windWidth:1+.14*(softness-.5),
        windOffset:45*twist,drive:1+.065*coupling+.035*compression};
    }
    return this.transition.apply(optics(p,m,v,this.drift),dt,m.mode==='automatic');
  }

  value(key,v=this.model.read()){
    return key==='field'?v.fieldNT:key==='flux'?v.flux:this.model.manual[key];
  }

  displayField(key,v,force=false){
    const {number,slider}=this.rows[key];
    const focused=!force&&document.activeElement===number;
    const [lo,hi]=key==='field'?[10,geometry(limits.energy[1],1).fieldNT]:
      key==='flux'?[v.electronGW/limits.area[1],v.electronGW/limits.area[0]]:limits[key];
    const value=this.value(key,v);
    if(+number.min!==lo||!number.min)number.min=lo;
    if(+number.max!==hi||!number.max)number.max=hi;
    number.disabled=hi===lo;
    slider.disabled=hi===lo||lo>travel[key];
    const digits=key==='field'||key==='flux'?2:1;
    const shown=fmtValue(value,digits);
    if(!focused&&number.value!==shown)number.value=shown;
    const mapped=Math.min(travel[key],position(key,value));
    if(this.drag?.slider!==slider||+slider.value<lo||+slider.value>hi){
      if(+slider.value!==mapped)slider.value=mapped;
    }
    const level=x=>100*(x-slider.min)/(slider.max-slider.min)+'%';
    slider.style.setProperty('--level',level(slider.valueAsNumber));
    if(key==='release')slider.style.setProperty('--actual',level(Math.min(travel[key],position(key,v.release))));
    slider.setAttribute('aria-valuetext',shown+' '+fields[key][1]);
    number.title='Range '+fmtValue(lo,digits)+' to '+fmtValue(hi,digits)+' '+fields[key][1];
  }

  refresh(v=this.model.read()){
    const m=this.model,manual=m.mode==='manual';
    this.lastPhase=m.phase;
    const press=(suffix,on)=>{
      const button=$('#mag-'+suffix);
      if(button.getAttribute('aria-pressed')!==String(on))button.setAttribute('aria-pressed',on);
    };
    if(this.shownMode!==m.mode){
      this.shownMode=m.mode;
      this.panel.dataset.mode=m.mode;
      for(const mode of modes)press(mode,mode===m.mode);
      $('#magIntro').hidden=this.advanced;
      $('#magBudget').hidden=!this.advanced;
      $('#magDirect').hidden=$('#magHold').hidden=!manual;
      $('#magDriven').hidden=$('#magSouth').hidden=manual;
    }
    if(!this.advanced){
      $('#stormEnergy').hidden=true;
      $('#magIntro').hidden=this.queued;
      $('#magQueued').hidden=!this.queued;
      put($('#magBrief'),this.queued?'Wind next':'Button only');
      return;
    }
    $('#magQueued').hidden=true;
    this.controls();
    put($('#magBrief'),(manual?'Direct ':'Model ')+fmtValue(v.energy,0)+' TJ');
    $('#ringLevel').style.strokeDashoffset=100*(1-Math.min(1,v.energy/timing.onsetTJ));
    if(this.weather.open)this.showResponse(v);
    if(!this.panel.open)return;
    const show=(name,x,unit,d=1)=>put($('#mag'+name),fmtValue(x,d)+' '+unit);
    show('Energy',v.energy,'TJ');
    put($('#magPhase'),title(v.phase)+(m.held?' · Held':' · '+m.rate+'×'));
    if(!manual&&!m.driver)put($('#magInput'),'—');
    else show('Input',v.input,'GW');
    show('Release',v.release,'GW');show('Loss',v.loss,'GW');
    put($('#magNet'),(v.net>0?'+':'')+fmtValue(v.net)+' GW');
    for(const rate of [1,10,60])press('x'+rate,m.rate===rate);
    let hint;
    if(manual){
      for(const phase of phases)press(phase,m.phase===phase);
      for(const key of Object.keys(fields))this.displayField(key,v);
      put($('#magHold'),m.held?'Run budget':'Hold budget');
      hint=m.held?'Energy and phase held. The sky keeps moving.':'The budget follows input, losses and release.';
      if(m.phase==='quiet'||m.phase==='growth')hint+=' Release starts at onset.';
      else if(m.requested>v.release)hint+=' Available power limits the release.';
    }else{
      const generated=lab.mode==='generated';
      put($('#magSouth'),generated?'Generate wind':'Use South');
      $('#magSouth').title=generated?'Create one wind pulse at the current Kp':'Set manual wind to 600 km/s and Bz −10 nT';
      put($('#magEpsilon'),m.driver?fmtValue(m.driver.power)+' GW':'—');
      $('#magFill').value=v.energy;
      const state=responseState(m,m.driver,this.pulse&&m.seconds/60<this.pulse.start+this.pulse.end);
      const eta=chargeEstimate(m);
      hint=state.headline+'. '+(eta?'≈ '+duration(eta.seconds)+' '+eta.event+'.':state.detail);
    }
    put($('#magState'),target>0?hint:'Set Kp above zero to see a substorm.');
    show('-pressure',v.pressureNPa,'nPa',3);show('-added',v.fluxMWb,'MWb');
    show('-tension',v.tensionAN,'aN/m³',2);show('-power',v.electronGW,'GW');
    show('-area',m.footprint,'×10⁶ km²',2);show('-flux',v.flux,'mW/m²',2);
    show('-field',v.fieldNT,'nT',2);show('-kev',v.kev,'keV');
  }
}
