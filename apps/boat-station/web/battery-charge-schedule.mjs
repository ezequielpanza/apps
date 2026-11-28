const stamp=d=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
const minuteOfDay=d=>d.getHours()*60+d.getMinutes();
export function recentNetChargeTimes(history,now=Date.now()){
  const today=new Date(now),dates=[];
  for(let i=1;i<=3;i++){const d=new Date(today.getFullYear(),today.getMonth(),today.getDate()-i);dates.push(stamp(d))}
  const groups=new Map(dates.map(d=>[d,[]]));
  for(const sample of Array.isArray(history)?history:[]){const t=Number(sample?.time),v=sample?.current;if(!Number.isFinite(t)||v===null||v===undefined||!Number.isFinite(Number(v)))continue;const d=new Date(t),list=groups.get(stamp(d));if(list)list.push({time:t,current:Number(v),minutes:minuteOfDay(d)})}
  const valid=[];
  for(const list of groups.values()){
    list.sort((a,b)=>a.time-b.time);if(list.length<4||list[0].minutes>180||list.at(-1).minutes<1260)continue;
    if(list.some((p,i)=>i>0&&p.time-list[i-1].time>2*60*60*1000))continue;
    const positive=list.filter(p=>p.current>.15);if(positive.length<2||positive.at(-1).time-positive[0].time<10*60000)continue;
    valid.push({start:positive[0].minutes,end:positive.at(-1).minutes});
  }
  return valid.length?{start:Math.round(valid.reduce((a,x)=>a+x.start,0)/valid.length),end:Math.round(valid.reduce((a,x)=>a+x.end,0)/valid.length),days:valid.length}:null;
}
export function clockMinutes(value){if(typeof value!=='string'||!/^([01]\d|2[0-3]):[0-5]\d$/.test(value))return null;return Number(value.slice(0,2))*60+Number(value.slice(3))}
export function clockText(minutes){if(!Number.isFinite(minutes)||minutes<0||minutes>=1440)return '';return `${String(Math.floor(minutes/60)).padStart(2,'0')}:${String(Math.round(minutes)%60).padStart(2,'0')}`}
export function nextClockTime(minutes,now=Date.now()){if(!Number.isInteger(minutes)||minutes<0||minutes>=1440)return null;const date=new Date(now);date.setHours(Math.floor(minutes/60),minutes%60,0,0);if(date.getTime()<=now)date.setDate(date.getDate()+1);return date.getTime()}
export function projectedSoc(stats,time,now=Date.now()){if(!stats||stats.connected<stats.total||!Number.isFinite(stats.cap)||stats.cap<=0||!Number.isFinite(stats.rem)||!Number.isFinite(stats.current)||!Number.isFinite(time)||time<now)return null;const projected=stats.rem+stats.current*(time-now)/3600000;if(projected<0||projected>stats.cap)return null;return projected/stats.cap*100}
