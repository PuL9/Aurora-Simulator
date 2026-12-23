'use strict';

// A request schedules one local event. Only its phase changes. The renderer
// still uses the viewer's Kp, drift, sky pattern and oxygen history.
class StormPlayer {
  static channels=['charge','dip','burst','expansion','recovery','advance','echo'];
  static growth=11;
  static release=4;

  constructor(driven=false){
    this.offset=0;
    this.run=null;
    this.tail=null;
    this.unwind=null;
    this.driven=driven;
  }

  setDriven(active,pattern,clock,visible){
    if(this.driven===active)return;
    // Fade an existing natural flash when entering an experiment. Hold
    // between events so that a quiet test cannot launch a random storm.
    if(active&&!this.run){
      this.release(this.sample(pattern,clock),clock,visible);
      // Move to the quiet gap now, even if we leave before the tail ends.
      const current=Substorm.sample(pattern,clock+this.offset);
      this.offset+=current.end-current.age;
    }
    this.driven=active;
  }

  release(s,clock,visible){
    // Freeze the phase before fading it. Advancing even one of these channels
    // during release can turn a cancelled buildup into another flash.
    if(!visible)this.tail=this.unwind=null;
    else if(!this.tail){
      // A barely charged arc should not hold up the new cycle for four seconds.
      const level=Math.max(...StormPlayer.channels.map(key=>s[key]));
      const duration=StormPlayer.release*Math.min(1,2*level);
      if(level>1e-9)this.tail={from:s,start:clock,end:clock+duration};
      // Light can fade quickly when stopped. Leave the field geometry time
      // to relax even if the next cycle starts during this release.
      if(s.winding>0&&!this.unwind)this.unwind={value:s.winding,start:clock};
    }
  }

  toggle(pattern,clock,visible=true){
    this.release(this.sample(pattern,clock),clock,visible);
    const start=this.tail?.end??clock;
    if(this.run){
      // Return to the quiet gap after this event, never to a hidden peak.
      this.offset=this.run.onset+this.run.end-start;
      this.run=null;
      return;
    }

    // A pending arc can start now. If already active or past, use the next
    // event instead. Sample at its estimated onset to include its own jitter.
    // During a restart the frozen tail belongs to an older event. Locate
    // the next arc on the resumed timeline, independent of the click delay.
    const t=start+this.offset;
    const cursor=Substorm.sample(pattern,t);
    const estimate=t-cursor.age+(cursor.age<=-cursor.lead?0:cursor.interval);
    const next=Substorm.sample(pattern,estimate);
    const onset=estimate-next.age;
    this.run={start,onset,lead:next.lead,end:next.end};
    this.offset=onset-start-StormPlayer.growth;
  }

  sample(pattern,clock){
    const s=this.event(pattern,clock);
    if(this.unwind){
      const x=(clock-this.unwind.start)/18;
      if(x>=1)this.unwind=null;
      else s.winding=Math.max(s.winding,this.unwind.value*(1-x*x*(3-2*x)));
    }
    return s;
  }

  event(pattern,clock){
    if(this.tail){
      const {from,start,end}=this.tail;
      if(clock<end){
        const x=(clock-start)/(end-start);
        const gain=1-x*x*(3-2*x);
        const s={...from};
        for(const key of StormPlayer.channels)s[key]*=gain;
        s.winding=0;
        return s;
      }
      this.tail=null;
    }
    let t=clock+this.offset;
    if(this.run){
      const {start,onset,lead,end}=this.run;
      const elapsed=clock-start;
      // Compress only the lead-in. From onset through recovery and into
      // the next natural cycle, the event clock runs at normal speed.
      if(elapsed<StormPlayer.growth)t=onset-lead*(1-elapsed/StormPlayer.growth);
      if(t>=onset+end)this.run=null;
    }
    const s=Substorm.sample(pattern,t);
    if(this.driven&&!this.run){
      this.offset=t-clock+s.end-s.age;
      return Substorm.sample(pattern,clock+this.offset);
    }
    return s;
  }

  phase(s){
    if(!this.run)return '';
    if(this.tail)return 'Previous arc fading';
    if(s.age<0)return 'Arc brightening';
    if(s.age<s.rise)return 'Onset';
    if(s.age<s.peak)return 'Arc expanding';
    return s.echo>0?'Secondary burst':'Recovery';
  }
}
