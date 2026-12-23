'use strict';

// https://services.swpc.noaa.gov/json/planetary_k_index_1m.json
const NOAA=(()=>{
  const MAX_AGE_MS=15*60*1000;
  const CLOCK_SKEW_MS=90*1000;

  // SWPC omits the UTC suffix. Reject impossible dates that Date.parse rolls over.
  function parseUTC(tag){
    if(typeof tag!=='string') return NaN;
    const parts=/^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(\.\d{1,9})?(?:Z|\+00:00)?$/.exec(tag);
    if(!parts) return NaN;
    const ms=Date.parse(parts[1]+(parts[2]||'')+'Z');
    return Number.isFinite(ms) && new Date(ms).toISOString().startsWith(parts[1]) ? ms : NaN;
  }

  function stale(ms,now=Date.now()){
    return !Number.isFinite(ms) || !Number.isFinite(now) ||
      now-ms>MAX_AGE_MS || ms-now>CLOCK_SKEW_MS;
  }

  function latest(text,now=Date.now()){
    if(typeof text!=='string'||!Number.isFinite(now)) return null;
    let rows;
    try { rows=JSON.parse(text); } catch { return null; }
    if(!Array.isArray(rows)) return null;

    let best=null;
    for(const row of rows){
      // Never coerce missing data to Kp 0 or fall back to the integer kp_index.
      const kp=row?.estimated_kp;
      if(!Number.isFinite(kp)||kp<0||kp>9) continue;
      const ms=parseUTC(row.time_tag);
      if(!Number.isFinite(ms)||ms-now>CLOCK_SKEW_MS) continue;
      if(!best||ms>=best.ms) best={ms,kp,stale:stale(ms,now)};
    }
    return best;
  }

  return Object.freeze({latest,stale});
})();

if(typeof module!=='undefined'&&module.exports) module.exports=NOAA;
