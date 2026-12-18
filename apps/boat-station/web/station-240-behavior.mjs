export function shouldEnablePullRefresh(isNativeApp){return !isNativeApp}
export function autoApprovedClientIds(clients){return new Set((Array.isArray(clients)?clients:[]).map(client=>String(client?.id||'')).filter(Boolean))}
export function stationCloudStatusFor(lastCloud,lastSnapshot,hasClient,now=Date.now()){
  const cloudFresh=lastCloud>0&&now-lastCloud<=45000,snapshotFresh=lastSnapshot>0&&now-lastSnapshot<=45000;
  return cloudFresh&&hasClient&&snapshotFresh?'green':cloudFresh?'yellow':'red';
}
export function snapshotAckIsFresh(record,requestedSampleTime,now=Date.now()){
  const updatedAt=Number(record?.updatedAt)||0,remoteSnapshot=record?.snapshot?.telemetry||record?.snapshot||{},remoteSampleTime=Number(remoteSnapshot.time)||0,age=now-updatedAt;
  return remoteSampleTime>0&&remoteSampleTime>=requestedSampleTime&&updatedAt>0&&age>=-60000&&age<=45000;
}

export function isDownwardVerticalSwipe(dx,dy,directionLock=12){
  if(Math.abs(dx)<directionLock&&Math.abs(dy)<directionLock)return null;
  return Math.abs(dx)<Math.abs(dy)*1.15&&dy>0;
}
export function registerPullRefreshListeners(isNativeApp,document,listeners){
  if(!shouldEnablePullRefresh(isNativeApp))return false;
  document.addEventListener('touchstart',listeners.start,{capture:true,passive:true});
  document.addEventListener('touchmove',listeners.move,{capture:true,passive:false});
  document.addEventListener('touchend',listeners.end,{capture:true,passive:true});
  document.addEventListener('touchcancel',listeners.cancel,{capture:true,passive:true});
  return true;
}
export async function syncStationClientCycle({pollConnectedClients,hasLiveClient,publishOnce,cancelPublish,consumeCommands}){
  await pollConnectedClients();
  if(hasLiveClient())await publishOnce();else cancelPublish();
  await consumeCommands();
}
