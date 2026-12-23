'use strict';

// NOAA SWPC RTSW primary streams, one-minute observations at L1.
// https://www.spaceweather.gov/products/solar-wind
// The forecast office can change the active spacecraft independently per stream.
const SpaceWeather=(()=>{
  const minute=60000, maxAge=15*minute, skew=90000;
  const neutral=Object.freeze({coupling:0,compression:0,twist:0});
  const ramPressure=(speed,density)=>1.6726e-6*density*speed*speed;
  const valid=(x,min,max)=>Number.isFinite(x)&&x>=min&&x<=max?x:null;
  const fresh=(ms,now)=>Number.isFinite(ms)&&ms<=now+skew&&ms>=now-maxAge;

  function read(text,now,decode,previous=[]){
    let rows;
    try{rows=JSON.parse(text);}catch{}
    const stream=new Map();
    // Preserve overlapping history if one feed returns a shorter prefix.
    // A revision for the same timestamp always replaces its older value.
    for(const row of previous){
      if(row.ms>=now-190*minute&&row.ms<=now+skew)stream.set(row.ms,row);
    }
    for(const row of Array.isArray(rows)?rows:[]){
      if(row?.active!==true||row.overall_quality!==0||typeof row.time_tag!=='string')continue;
      const tag=/^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(\.\d{1,9})?(?:Z|\+00:00)?$/.exec(row.time_tag);
      if(!tag)continue;
      const ms=Date.parse(tag[1]+(tag[2]||'')+'Z');
      if(!Number.isFinite(ms)||ms>now+skew||ms<now-190*minute||
         !new Date(ms).toISOString().startsWith(tag[1]))continue;
      const values=decode(row);
      if(values)stream.set(ms,{ms,source:typeof row.source==='string'?row.source:null,...values});
    }
    return Array.from(stream.values()).sort((a,b)=>a.ms-b.ms);
  }

  function field(row){
    const bz=valid(row.bz_gsm,-500,500),by=valid(row.by_gsm,-500,500),bt=valid(row.bt,0,500);
    if(bz===null&&by===null&&bt===null)return null;
    return {bz,by,bt};
  }

  function plasma(row){
    const speed=valid(row.proton_speed,150,4000);
    const density=valid(row.proton_density,0,5000);
    const temperature=valid(row.proton_temperature,0,1e8);
    if(speed===null&&density===null)return null;
    // Proton-only dynamic pressure in nPa from cm^-3 and km/s.
    const pressure=speed!==null&&density!==null?ramPressure(speed,density):null;
    return {speed,density,temperature,pressure,vx:valid(row.proton_vx_gse,-4000,-150)};
  }

  // Newell et al. (2007), https://doi.org/10.1029/2006JA012015 .
  // Transverse IMF in GSM differs from the total field strength reported as Bt.
  // The visual response is normalized at 400 km/s, 5 nT southward.
  function magneticResponse({by,bz},speed){
    const transverse=Math.hypot(by,bz);
    const halfAngle=transverse?(1-bz/transverse)*.5:0; // sin²(clock angle / 2)
    const rate=(speed/400*halfAngle)**(4/3)*(transverse/5)**(2/3);
    return {coupling:rate/(1+rate),twist:by/(5+transverse)};
  }

  // Approximate radial travel from L1. Each parcel has its own delay.
  // https://www.spaceweather.gov/products/aurora-30-minute-forecast
  // Average the last 15 minutes of arrivals, favoring recent conditions.
  // This is a visual driver, not a forecast of a local substorm.
  function propagate(mag,wind,now){
    let j=0,latest=null,magMs=null,pressureMs=null;
    let coupling=0,twist=0,compression=0,magWeight=0,pressureWeight=0;
    for(const p of wind){
      if(p.speed===null)continue;
      const radial=p.vx===null?p.speed:-p.vx;
      const transit=1.5e9/radial; // milliseconds
      const ms=p.ms+transit;
      if(ms>now||now-ms>maxAge)continue;
      const weight=Math.exp((ms-now)/(5*minute));
      // Pair within half the sample cadence. Never attach a current IMF to old plasma.
      while(j+1<mag.length&&Math.abs(mag[j+1].ms-p.ms)<Math.abs(mag[j].ms-p.ms))j++;
      const b=mag[j];
      const matched=b&&Math.abs(p.ms-b.ms)<=30000&&b.by!==null&&b.bz!==null;
      if(matched){
        const response=magneticResponse(b,p.speed);
        coupling+=weight*response.coupling;
        twist+=weight*response.twist;
        magWeight+=weight;
        magMs=Math.max(magMs??-Infinity,ms);
      }
      if(p.pressure!==null){
        // Map a quiet reference pressure of 2 nPa to zero modulation.
        compression+=weight*(p.pressure-2)/(p.pressure+2);
        pressureWeight+=weight;
        pressureMs=Math.max(pressureMs??-Infinity,ms);
      }
      if((matched||p.pressure!==null)&&(!latest||ms>latest.ms)){
        latest={ms,sourceMs:p.ms,delayMinutes:transit/minute};
      }
    }
    if(!latest)return null;
    return {...latest,magMs,pressureMs,coupling:magWeight?coupling/magWeight:null,
      twist:magWeight?twist/magWeight:null,compression:pressureWeight?compression/pressureWeight:null};
  }

  // A missing or out-of-order reply from one instrument must not displace
  // fresh readings from that instrument. Each stream expires independently.
  function latest(magJSON,plasmaJSON,now=Date.now(),cache={}){
    if(!Number.isFinite(now))return null;
    const fields=cache.fields=read(magJSON,now,field,cache.fields);
    const wind=cache.wind=read(plasmaJSON,now,plasma,cache.wind);
    const recent=rows=>fresh(rows.at(-1)?.ms,now)?rows.at(-1):null;
    const b=recent(fields),p=recent(wind);
    if(!b&&!p)return null;
    const arrival=p?propagate(b?fields:[],wind,now):null;
    return {ms:Math.max(b?.ms??-Infinity,p?.ms??-Infinity),
      magMs:b?.ms??null,windMs:p?.ms??null,magSource:b?.source??null,windSource:p?.source??null,
      bz:b?.bz??null,by:b?.by??null,bt:b?.bt??null,
      speed:p?.speed??null,density:p?.density??null,temperature:p?.temperature??null,
      pressure:p?.pressure??null,arrival,driverMs:arrival?.ms??null,delayMinutes:arrival?.delayMinutes??null};
  }

  function drivers(sample,now=Date.now()){
    const a=sample?.arrival;
    if(!a||!Number.isFinite(now)||!fresh(sample.windMs,now))return neutral;
    const arrived=ms=>fresh(ms,now)&&ms<=now;
    const mag=fresh(sample.magMs,now)&&arrived(a.magMs);
    return {coupling:mag?a.coupling:0,twist:mag?a.twist:0,compression:arrived(a.pressureMs)?a.compression:0};
  }

  return Object.freeze({latest,drivers,magneticResponse,ramPressure});
})();
if(typeof module!=='undefined'&&module.exports)module.exports=SpaceWeather;
