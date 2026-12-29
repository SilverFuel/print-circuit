// A printer target, an AMS profile and a measured mean answer different questions.
// Never use an average or the middle of a profile as the requested setpoint.
(() => {
  'use strict';
  const recent=new Map();
  const fiveMinutes=300000, staleAfter=90000;
  const finite=Number.isFinite;
  function feed(d){
    const selected=[];
    for(const unit of d.units||[]){
      for(const slot of unit.slots||[])if(slot.active)selected.push({unit:unit.name,...slot});
    }
    const slot=selected[0];
    return selected.length===1&&!slot.empty&&slot.material?slot:null;
  }

  function summarize(d,sample){
    const slot=feed(d);
    const {current,target}=d.nozzle||{};
    const material=slot?.material||'';
    const min=slot?.nozzleMin, max=slot?.nozzleMax;
    const hasRange=finite(min)&&finite(max)&&min>0&&max>min&&max<=500;
    const age=sample?0:d.nozzleAge;
    const fresh=finite(current)&&(sample||finite(d.nozzleAt)&&finite(age)&&age>=0&&age<=staleAfter);
    const result={current,target,material,age,hasRange,min,max,fresh,label:'',tone:'neutral',symbol:'',average:null,count:0};
    const running=d.state==='printing';
    if(!fresh)result.label=finite(current)?'Last reading':'No reading';
    else if(!running)result.label=d.state==='paused'?'Paused':target===0?'Heat off':'';
    else if(target===0)result.label='Heat off';
    else if(hasRange||finite(target)&&target>0){
      // The 3 degree display tolerance is only for comparing with a setpoint.
      const below=current<(hasRange?min:target-3),above=current>(hasRange?max:target+3);
      result.tone=below?'low':above?'high':'match';
      result.symbol=below?'↓':above?'↑':'✓';
      result.label=(below?'Below ':above?'Above ':hasRange?'In ':'Near ')+(hasRange?'range':'target');
    }
    if(sample){
      if(running&&slot&&fresh&&finite(d.sampleMean))result.average=d.sampleMean;
      return result;
    }

    // The board can render repeatedly between reports. Each distinct printer
    // reading counts at most once, even when only a fan or the bed has changed.
    if(!running||!slot||!fresh||target===0){recent.delete(d.id);return result;}
    const key=JSON.stringify([d.job,d.tool,slot.unit,slot.number,slot.tag,material,slot.color,min,max,target]);
    const at=d.nozzleAt,now=at+age;
    let run=recent.get(d.id);
    if(!run||key!==run.key||at<run.last||at-run.last>staleAfter||
        (finite(d.percent)&&d.percent<run.progress)){
      run={key,last:null,points:[]};
      recent.set(d.id,run);
    }
    run.progress=d.percent;
    if(at!==run.last)run.points.push({at,current});
    run.last=at;
    run.points=run.points.filter(p=>now-p.at<=fiveMinutes).slice(-120);
    result.count=run.points.length;
    if(result.count>=2)result.average=run.points.reduce((sum,p)=>sum+p.current,0)/result.count;
    return result;
  }
  function observe(devices,sample=false){
    const readings=new Map();
    for(const d of devices){
      if(!d.hidden&&d.connection==='live'&&d.nozzle)readings.set(d.id,summarize(d,sample));
    }
    for(const id of recent.keys())if(sample||!readings.has(id))recent.delete(id);
    return readings;
  }
  window.CircuitHeat=Object.freeze({observe});
})();
