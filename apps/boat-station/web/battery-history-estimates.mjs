// Estimated bank-current intervals are stored as sampled history rows.
// Reusing a batch ID replaces only its prior estimated rows; measured rows are immutable.
export function estimatedRows(history, batchId, description, intervals) {
  if (!/^[a-zA-Z0-9_-]{1,80}$/.test(batchId) || !description || description.length>240 || !Array.isArray(intervals) || !intervals.length || intervals.length>1000) throw Error('Estimación inválida');
  const base=history.filter(p=>!(p?.estimated&&p?.estimateBatchId===batchId));
  const measured=base.filter(p=>{const value=p?.currentLast??p?.current;return !p?.estimated&&Number.isFinite(Number(p?.time))&&value!==null&&value!==undefined&&value!==''&&Number.isFinite(Number(value))});
  const result=[];let previousEnd=0;
  const measuredAt=(target,direction)=>{let low=0,high=measured.length;while(low<high){const mid=(low+high)>>1;if(Number(measured[mid].time)<target)low=mid+1;else high=mid}let i=direction<0?low-1:low;while(i>=0&&i<measured.length){const p=measured[i],time=Number(p.time),value=Number(p.currentLast??p.current);if(Number.isFinite(time)&&value!==null&&value!==undefined&&value!==''&&Number.isFinite(value))return{time,current:value};i+=direction}return null};
  for(const item of intervals){
    const start=Number(item.start),end=Number(item.end),fallback=Number(item.current);
    if(!Number.isFinite(start)||!Number.isFinite(end)||!Number.isFinite(fallback)||Math.abs(fallback)>500||end<=start||end-start>3600000||start<previousEnd)throw Error('Intervalo inválido');
    if(base.some(p=>Number(p.time)>start&&Number(p.time)<end))throw Error('El intervalo contiene datos registrados');
    const left=measuredAt(start,-1),right=measuredAt(end,1);
    if(!left||!right||right.time<=left.time)throw Error('Se necesitan mediciones reales antes y después del hueco');
    const duration=end-start,count=Math.max(1,Math.ceil(duration/60000)),primitive=u=>u*u*u-.5*u*u*u*u;
    for(let n=0;n<count;n++){
      const a=start+duration*n/count,b=start+duration*(n+1)/count,u0=Math.max(0,Math.min(1,(a-left.time)/(right.time-left.time))),u1=Math.max(0,Math.min(1,(b-left.time)/(right.time-left.time)));
      const delta=right.current-left.current,avg=left.current+delta*(primitive(u1)-primitive(u0))/(u1-u0),ah=avg*(b-a)/3600000,chargeAh=Math.max(0,ah),dischargeAh=Math.max(0,-ah);
      result.push({time:Math.round(b-1),current:avg,currentLast:avg,voltage:null,soc:null,batteries:[],chargeAh,dischargeAh,storedAh:chargeAh*.99-dischargeAh,estimated:true,estimateBatchId:batchId,estimateDescription:description,fieldEstimates:Object.fromEntries(['current','currentLast','chargeAh','dischargeAh','storedAh'].map(field=>[field,{estimated:true,batchId,description}]))});
    }
    previousEnd=end;
  }
  return result;
}
