import {test} from 'node:test';
import assert from 'node:assert/strict';
import {recentNetChargeTimes,clockMinutes,clockText,nextClockTime,projectedSoc} from '../battery-charge-schedule.mjs';

test('promedia tres días completos y descarta días con cortes',()=>{
 const now=new Date(2026,10,28,18).getTime(),samples=[];
 for(let d=1;d<=3;d++)for(let h=0;h<24;h++)samples.push({time:new Date(2026,10,28-d,h).getTime(),current:h>=7+d&&h<=16+d?5:-5});
 assert.deepEqual(recentNetChargeTimes(samples,now),{start:9*60,end:18*60,days:3});
 assert.deepEqual(recentNetChargeTimes(samples.filter(x=>new Date(x.time).getDate()!==27||new Date(x.time).getHours()!==12),now),{start:9*60,end:18*60,days:3});
 assert.equal(recentNetChargeTimes(samples.filter(x=>new Date(x.time).getHours()<6),now),null);
 assert.equal(recentNetChargeTimes(samples.filter(x=>!(new Date(x.time).getDate()===27&&[11,12].includes(new Date(x.time).getHours()))),now).days,2);
});
test('horarios y ubicación proyectada evitan datos ausentes',()=>{
 const now=new Date(2026,10,28,18).getTime();assert.equal(clockMinutes('07:30'),450);assert.equal(clockMinutes('25:00'),null);assert.equal(clockText(450),'07:30');
 assert.equal(new Date(nextClockTime(450,now)).getDate(),29);
 assert.equal(projectedSoc({connected:2,total:2,cap:200,rem:100,current:-10},now+3600000,now),45);
 assert.equal(projectedSoc({connected:1,total:2,cap:200,rem:100,current:-10},now+3600000,now),null);
 assert.equal(projectedSoc({connected:2,total:2,cap:200,rem:1,current:-10},now+3600000,now),null);
});
