(function(root,factory){
  const api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  else root.TMAdminRoster=api;
})(typeof window==='undefined'?globalThis:window,function(){
  'use strict';
  const enrolled=row=>!!row&&row.active!==false&&!/قيد التسجيل|انتظار|لم يتم قبول|pending|رفض|rejected/i.test(String(row.approvalStatus||row.status||'').trim());
  const key=row=>String(row?.studentCode||row?.code||row?.id||'');
  const millis=value=>typeof value?.toMillis==='function'?value.toMillis():typeof value==='number'?value:
    typeof value?.seconds==='number'?value.seconds*1000:typeof value?._seconds==='number'?value._seconds*1000:Date.parse(value||'')||0;
  const version=row=>millis(row?.updatedAt);
  const academicFields=['attendance','grades','homeworks','recitations','examAttempts'];
  // Roster/search snapshots are projections, never authoritative academic records.
  function mergeStudentRecord(previous={},incoming={}){
    const merged={...previous,...incoming};
    for(const field of academicFields)if(Array.isArray(previous[field]))merged[field]=previous[field];
    if(previous.gradeRecordsLoaded===true){merged.gradeRecordsLoaded=true;merged.gradeRecordsError=previous.gradeRecordsError===true;}
    return merged;
  }
  function reconcileAcademic(previous=[],incoming=[],atStart=[]){
    if(JSON.stringify(previous)===JSON.stringify(atStart))return incoming;
    const id=row=>String(row.id||row.docId||JSON.stringify(row));
    const initial=new Map(atStart.map(row=>[id(row),JSON.stringify(row)])),current=new Map(previous.map(row=>[id(row),row]));
    // Preserve changes made while the read was in flight, including removals.
    const result=new Map(incoming.filter(row=>!initial.has(id(row))||current.has(id(row))).map(row=>[id(row),row]));
    for(const [key,row] of current)if(initial.get(key)!==JSON.stringify(row))result.set(key,row);
    return [...result.values()];
  }
  function createRoster(){
    const pages=new Map(),search=new Map(),removed=new Set(),liveRows=new Map(),blockedVersions=new Map();
    let owner='',generation=0;
    function clear(){pages.clear();search.clear();removed.clear();liveRows.clear();blockedVersions.clear();generation++;}
    function session(uid){uid=String(uid||'');if(uid!==owner){clear();owner=uid;}}
    function bounded(map,id,row,max){map.delete(id);map.set(id,row);while(map.size>max)map.delete(map.keys().next().value);}
    function remember(rows,ticket=generation){
      if(ticket!==generation)return;
      for(const row of rows||[]){const id=key(row);if(!id||removed.has(id)||!enrolled(row))continue;
        const old=liveRows.get(id)||pages.get(id);
        // A late page must never roll back a live or locally confirmed edit.
        bounded(pages,id,old?{...row,...old,...(version(row)>version(old)?row:{})}:row,500);
      }
    }
    function mergeLive(rows,previous=[]){
      const live=new Map(),prior=new Map(previous.map(row=>[key(row),row]));
      for(const row of rows||[]){const id=key(row);
        if(id&&!enrolled(row)){block(id,version(row));continue;}
        if(blockedVersions.has(id)){
          if(!version(row)||version(row)<=blockedVersions.get(id))continue;
          blockedVersions.delete(id);removed.delete(id);
        }
        if(!id||removed.has(id))continue;
        const old=pages.get(id)||liveRows.get(id);
        live.set(id,old&&version(old)>version(row)?{...prior.get(id),...row,...old}:{...prior.get(id),...old,...row});
        if(old)bounded(pages,id,live.get(id),500);
        search.delete(id);
      }
      liveRows.clear();for(const [id,row] of live)liveRows.set(id,row);
      for(const [id,row] of pages)if(!live.has(id)&&!removed.has(id))live.set(id,row);
      return [...live.values()];
    }
    function block(id,v=Infinity){if(!id)return;generation++;pages.delete(id);liveRows.delete(id);search.delete(id);removed.add(id);blockedVersions.set(id,Math.max(blockedVersions.get(id)||0,v));}
    function invalidate(id){block(String(id||''));}
    function upsert(row){const id=key(row);if(!id)return;if(!enrolled(row)){block(id,version(row));return;}generation++;removed.delete(id);blockedVersions.delete(id);search.delete(id);
      const confirmed={...row,updatedAt:Date.now()};bounded(pages,id,confirmed,500);if(liveRows.has(id))liveRows.set(id,confirmed);}
    function rememberSearch(rows){search.clear();for(const row of rows||[]){const id=key(row);if(id&&!removed.has(id)&&enrolled(row))bounded(search,id,row,100);}}
    function verified(rows,missing,ticket){
      if(ticket!==generation)return false;
      for(const id of missing||[])invalidate(id);
      for(const row of rows||[])if(!enrolled(row))block(key(row),version(row));
      remember(rows);return true;
    }
    return {remember,mergeLive,clear,session,invalidate,upsert,rememberSearch,verified,mergeStudentRecord,reconcileAcademic,academicFields,view:()=>mergeLive([...liveRows.values()]),
      retainedIds:()=>[...pages.keys()].filter(id=>!liveRows.has(id)),
      searchRow:id=>search.get(String(id)),ticket:()=>generation,hasRemoved:id=>removed.has(String(id))};
  }
  function latestRequest(){let generation=0;return {next:()=>++generation,isCurrent:id=>id===generation};}
  function createRouteRegistry(sections,aliases={}){
    const ids=new Set(sections.map(([id])=>id));
    function canonical(raw){return Object.prototype.hasOwnProperty.call(aliases,raw)?aliases[raw]:raw;}
    function resolve(url){
      const parsed=new URL(url,'http://localhost'),raw=parsed.searchParams.get('section')||parsed.hash.slice(1);
      const id=canonical(raw);
      return ids.has(id)?id:'overview';
    }
    return {canonical,resolve,has:id=>ids.has(canonical(id))};
  }
  function routeSection(url,sections,aliases={}){return createRouteRegistry(sections,aliases).resolve(url);}
  // Coalesce overlapping collection reads while allowing independent sections to load.
  function createRequestPool(){
    const pending=new Map();let generation=0;
    function invalidate(){generation++;pending.clear();}
    function loadMany(keys,loader){
      const names=[...new Set(keys)],requests=names.map(key=>{
        if(pending.has(key))return pending.get(key);
        let result;try{result=loader([key]);}catch(error){result=Promise.reject(error);}
        const request=Promise.resolve(result).finally(()=>{
          if(pending.get(key)===request)pending.delete(key);
        });
        pending.set(key,request);return request;
      });
      return Promise.all(requests).then(parts=>Object.fromEntries(names.map((key,index)=>[key,parts[index]?.[key]])));
    }
    return {loadMany,invalidate,ticket:()=>generation,isCurrent:ticket=>ticket===generation};
  }
  return {enrolled,key,createRoster,latestRequest,routeSection,createRouteRegistry,createRequestPool,mergeStudentRecord,reconcileAcademic,academicFields};
});
