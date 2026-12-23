'use strict';

// This panel is created only by Aurora Live. Model state lives outside the
// controls so an upstream reply cannot overwrite a local experiment.
class WindPanel {
  constructor(lab,onMode,onChange,onHold){
    this.lab=lab;
    this.rows={};
    this.buttons={};
    this.editingBz=false;
    const tips={
      bz:'Negative Bz points south. A sustained southward field can supply energy for a storm.',
      by:'East–west field. Reverse its sign to change the tilt of the arc.',
      bt:'Total field. Its lower limit follows By and Bz. A stronger field narrows the simulated folds.',
      speed:'Faster flow increases dynamic pressure and magnetic coupling.',
      density:'More protons raise dynamic pressure and change the width of the folds.',
      pressure:'Dynamic pressure. Changing this field adjusts proton density at the current speed.',
      temperature:'Proton temperature. More thermal pressure broadens the simulated folds.'
    };
    for(const mode of ['noaa','manual','generated','off']){
      const button=this.buttons[mode]=$('#wind-'+mode);
      button.onclick=()=>onMode(mode);
    }
    $('#moreWind').onclick=()=>{
      const expanded=$('#windRows').classList.toggle('expanded');
      $('#moreWind').setAttribute('aria-expanded',expanded);
      $('#moreWind').textContent=expanded?'Fewer inputs':'All 7 inputs';
    };
    for(const name of ['north','south','reset']){
      $('#wind-'+name).onclick=()=>{
        lab.manual=WindLab.preset(name);
        onChange();
      };
    }
    $('#holdKp').onclick=onHold;
    for(const [key,[label,unit,,,step]] of Object.entries(WindLab.fields)){
      const row=document.createElement('div');
      row.className='wind-field';
      row.id='row-'+key;
      row.title=tips[key];
      const add=tag=>row.appendChild(document.createElement(tag));
      const text=add('label'),slider=add('input'),number=add('input');
      text.textContent=label;
      text.htmlFor=number.id='wind-value-'+key;
      slider.id='wind-range-'+key;
      slider.type='range';number.type='number';
      number.step='any';slider.step=step;
      for(const input of [slider,number])input.setAttribute('aria-label',label+' in '+unit);
      if(key==='bz'||key==='by')slider.classList.add('signed');
      const edit=value=>{
        if(!Number.isFinite(value)||value===lab.manual[key])return;
        lab.manual=WindLab.edit(lab.manual,key,value);
        onChange();
      };
      slider.oninput=()=>edit(slider.valueAsNumber);
      // Apply valid numbers while typing. Leave incomplete signs, exponents
      // and out-of-range prefixes alone until the field is committed.
      number.oninput=()=>{
        if(key==='bz'&&document.activeElement===number)this.editingBz=true;
        const value=number.valueAsNumber;
        const [lo,hi]=WindLab.bounds(key,lab.manual);
        if(value>=lo&&value<=hi)edit(value);
      };
      number.onchange=()=>{edit(number.valueAsNumber);this.setValue(key,lab.manual);};
      number.onblur=()=>{
        const commit=key==='bz'&&this.editingBz;
        if(commit)this.editingBz=false;
        if(lab.mode==='manual'){
          this.setValue(key,lab.manual);
          if(commit)onChange();
        }
      };
      number.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();number.blur();}};
      add('span').textContent=unit;
      if(key==='bz'||key==='by'){
        const sign=add('button');
        sign.className='sign';
        sign.textContent='±';
        sign.setAttribute('aria-label','Reverse '+label);
        // Keep a typed magnitude and its sign in the same edit, even on touch.
        sign.onpointerdown=sign.onmousedown=e=>{
          if(document.activeElement===number)e.preventDefault();
        };
        sign.onclick=()=>{
          if(lab.mode!=='manual')return;
          edit(-lab.manual[key]);
          this.setValue(key,lab.manual);
        };
      }
      if(key==='bz'){
        const axis=add('div');
        axis.className='axis';
        axis.innerHTML='<span>South</span><span>0</span><span>North</span>';
      }else if(key==='speed'){
        const axis=add('div');
        axis.className='axis';
        axis.innerHTML='<span>250</span><span>1,200 km/s</span>';
      }
      $('#windRows').appendChild(row);
      this.rows[key]={slider,number};
    }
  }

  setValue(key,s,keepFocus=false){
    const {slider,number}=this.rows[key];
    const value=s?.[key],valid=Number.isFinite(value);
    const [min,max]=this.lab.mode==='manual'?WindLab.bounds(key,s):
      key==='pressure'?[0,SpaceWeather.ramPressure(s?.speed||400,100)]:WindLab.fields[key].slice(2,4);
    const digits=WindLab.fields[key][5];
    slider.min=min;slider.max=max;
    slider.value=valid?value:min;
    const x=Math.min(100,Math.max(0,100*(value-min)/(max-min)));
    slider.style.setProperty('--level',(valid?x:0)+'%');
    if(min<0){
      slider.style.setProperty('--start',Math.min(50,valid?x:50)+'%');
      slider.style.setProperty('--end',Math.max(50,valid?x:50)+'%');
    }
    const fixed=valid?value.toFixed(digits):'';
    if(!(keepFocus&&document.activeElement===number)&&number.value!==fixed)number.value=fixed;
    number.placeholder='—';
    number.title=this.lab.mode==='manual'?'Range '+min.toFixed(digits)+' to '+max.toFixed(digits):'';
  }

  display(s,caption,hint,stamp,tooltip,live,kp){
    const mode=this.lab.mode,manual=mode==='manual';
    const changed=mode!==this.shown;
    if(changed){
      this.shown=mode;
      for(const [name,button] of Object.entries(this.buttons))button.setAttribute('aria-pressed',name===mode);
      $('#windRows').hidden=mode==='off';
      $('#moreWind').hidden=mode==='off';
      $('#windPresets').hidden=$('#wind-reset').hidden=!manual;
      for(const {slider,number} of Object.values(this.rows)){
        slider.disabled=number.readOnly=!manual;
        number.tabIndex=manual?0:-1;
      }
    }
    $('#holdKp').hidden=!live||!kp||mode==='off';
    $('#windCaption').textContent=caption;
    $('#weatherTime').textContent=stamp;
    $('#weatherTime').hidden=mode!=='noaa';
    $('#weatherTime').title=tooltip;
    const measured=Number.isFinite(s?.speed)||Number.isFinite(s?.bz);
    $('#windReading').hidden=!measured;
    $('#windSource').hidden=measured;
    $('#windSource').textContent=stamp;
    $('#windOrigin').textContent=measured?(mode==='noaa'?'L1':mode==='generated'?'Sim':stamp):'';
    $('#weatherSpeed').textContent=Number.isFinite(s?.speed)?s.speed.toFixed(0):'—';
    $('#weatherBz').textContent=Number.isFinite(s?.bz)?s.bz.toFixed(2):'—';
    $('#windHint').textContent=hint;
    if(mode!=='off'&&(manual||changed||$('#weatherDetails').open)){
      for(const key of Object.keys(this.rows))this.setValue(key,s,manual);
    }
  }

  status(text,charge){
    const label=$('#weatherEffect');
    if(label.textContent!==text)label.textContent=text;
    const transit=$('#windTransit');
    transit.hidden=this.lab.mode!=='noaa'||$('#windModel').hidden;
    if(!transit.hidden)transit.textContent=text;
    const meter=$('#windCharge');
    meter.hidden=this.lab.mode!=='manual'||charge===null;
    if(!meter.hidden)meter.value=charge;
  }
}
