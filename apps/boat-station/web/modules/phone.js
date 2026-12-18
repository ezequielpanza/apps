export function createPhoneModule(requestRender){
  const state={data:null};
  const num=(v,d=1)=>Number.isFinite(Number(v))?Number(v).toFixed(d):'—';
  const esc=s=>String(s??'').replace(/[&<>"']/g,m=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#039;'}[m]));
  function normalized(){const d=state.data||{};return{battery:Number.isFinite(Number(d.battery))?Number(d.battery):Number.isFinite(Number(d.level))?Number(d.level):null,charging:d.charging===undefined||d.charging===null?null:!!d.charging,temp:Number.isFinite(Number(d.batteryTemp))?Number(d.batteryTemp):Number.isFinite(Number(d.temperatureC))?Number(d.temperatureC):null,network:d.network||'—',model:d.model||[d.manufacturer,d.deviceModel].filter(Boolean).join(' ')||'—',android:d.android||'—',voltage:Number.isFinite(Number(d.voltageV))?Number(d.voltageV):null}}
  function summary(){const d=normalized();return d.battery===null?'Sin datos':`${Math.round(d.battery)}% · ${d.charging?'Cargando':'Batería'}`}
  function page(){const d=normalized();return `<div class="metric-grid three"><div class="metric"><div class="value">${d.battery===null?'—':Math.round(d.battery)+'%'}</div><div class="label">Batería</div></div><div class="metric"><div class="value">${d.temp===null?'—':num(d.temp)+' °C'}</div><div class="label">Temperatura</div></div><div class="metric"><div class="value">${d.charging===null?'—':d.charging?'Sí':'No'}</div><div class="label">Cargando</div></div></div><div class="metric-grid phone-details-grid"><div class="metric"><div class="value phone-detail-value">${esc(d.network)}</div><div class="label">Red</div></div><div class="metric"><div class="value phone-detail-value">${d.voltage===null?'—':num(d.voltage,2)+' V'}</div><div class="label">Voltaje</div></div><div class="metric"><div class="value phone-detail-value">${esc(d.model)}</div><div class="label">Dispositivo</div></div><div class="metric"><div class="value phone-detail-value">${esc(d.android)}</div><div class="label">Android</div></div></div>`}
  function update(data){state.data=data||{};requestRender('phone')}
  return{id:'phone',name:'Estado del teléfono',pages:1,summary,page,update,state};
}

