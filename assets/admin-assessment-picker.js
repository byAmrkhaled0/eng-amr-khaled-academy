(function(root){
  'use strict';
  const stateOf=row=>row.deleted===true||row.deletedAt||row.status==='deleted'?'deleted':row.archived===true||row.active===false?'archived':'active';
  const lessonOf=row=>String(row.lessonTitle||row.lecture||row.lesson||row.unit||'');
  let saved={state:'active',query:'',grade:'',group:'',lesson:'',limit:20};
  function filterRows(rows,filters){
    const query=String(filters.query||'').trim().toLocaleLowerCase('ar');
    return rows.filter(row=>(!query||[row.title,row.grade,row.group,lessonOf(row)].join(' ').toLocaleLowerCase('ar').includes(query))&&
      (!filters.state||stateOf(row)===filters.state)&&(!filters.grade||row.grade===filters.grade)&&
      (!filters.group||row.group===filters.group)&&(!filters.lesson||lessonOf(row)===filters.lesson));
  }
  function mount(select,rows){
    if(!select||select.dataset.pickerMounted)return;
    const document=select.ownerDocument;
    select.dataset.pickerMounted='true';
    const shell=document.createElement('div');shell.className='admin-assessment-picker';shell.dir='rtl';
    const title=document.createElement('strong');title.textContent='اختيار ملف الواجب';
    const controls=document.createElement('div');controls.className='assessment-picker-filters';
    const search=document.createElement('input');search.type='search';search.placeholder='ابحث بعنوان الواجب أو الدرس';search.setAttribute('aria-label','البحث في الواجبات');controls.append(search);
    function dropdown(label,values){
      const el=document.createElement('select');el.setAttribute('aria-label',label);
      for(const [value,name] of values){const opt=document.createElement('option');opt.value=value;opt.textContent=name;el.append(opt);}
      controls.append(el);return el;
    }
    const status=dropdown('حالة الواجب',[['active','نشط'],['archived','مؤرشف'],['deleted','محذوف'],['','كل الحالات']]);
    const values=(key,label)=>[['',label],...[...new Set(rows.map(key).filter(Boolean).map(String))].sort().map(v=>[v,v])];
    const grade=dropdown('الصف',values(r=>r.grade,'كل الصفوف')),group=dropdown('المجموعة',values(r=>r.group,'كل المجموعات'));
    const lesson=dropdown('الدرس',values(lessonOf,'كل الدروس'));
    const list=document.createElement('div');list.className='assessment-picker-list';
    const more=document.createElement('button');more.type='button';more.className='btn ghost';more.textContent='عرض المزيد';
    const count=document.createElement('small');count.setAttribute('role','status');
    const selection=document.createElement('p');selection.className='assessment-picker-selection';selection.setAttribute('role','status');
    shell.append(title,controls,selection,count,list,more);
    const label=select.closest('label');(label||select).insertAdjacentElement('afterend',shell);if(label)label.hidden=true;else select.hidden=true;
    search.value=saved.query;status.value=saved.state;grade.value=saved.grade;group.value=saved.group;lesson.value=saved.lesson;
    let limit=saved.limit;
    function render(){
      saved={query:search.value,state:status.value,grade:grade.value,group:group.value,lesson:lesson.value,limit};
      const filtered=filterRows(rows.slice().reverse(),saved);
      // Filtering must never change the file being reviewed or trigger a remote read.
      const selected=rows.find(row=>String(row.id)===String(select.value));
      selection.textContent=selected?'الواجب المحدد: '+(selected.title||selected.id)+(filtered.includes(selected)?'':' · خارج نتائج البحث الحالية'):'اختر واجبًا لعرض التسليمات.';
      list.replaceChildren();
      for(const row of filtered.slice(0,limit)){
        const item=document.createElement('button');item.type='button';item.className='assessment-picker-item';
        item.setAttribute('aria-pressed',String(String(select.value)===String(row.id)));
        const name=document.createElement('b');name.textContent=row.title||row.id;
        const meta=document.createElement('small');meta.textContent=[row.grade,row.group,lessonOf(row),row.dueDate?'التسليم: '+String(row.dueDate).slice(0,10):'',Number.isFinite(Number(row.totalScore))&&row.totalScore!=null?'الدرجة: '+row.totalScore:'',({active:'نشط',archived:'مؤرشف',deleted:'محذوف'})[stateOf(row)]].filter(Boolean).join(' · ');
        item.append(name,meta);item.onclick=()=>{select.value=String(row.id);select.dispatchEvent(new document.defaultView.Event('change',{bubbles:true}));render();};list.append(item);
      }
      count.textContent=filtered.length+' واجب مطابق'+(filtered.length?' · المعروض '+Math.min(limit,filtered.length):'');more.hidden=limit>=filtered.length;
    }
    controls.addEventListener('input',()=>{limit=20;render();});
    more.onclick=()=>{limit+=20;render();};select.addEventListener('change',render);select.addEventListener('tm-picker-refresh',render);render();
  }
  const api={stateOf,filterRows,mount};
  if(typeof module==='object'&&module.exports)module.exports=api;else root.TMAdminAssessmentPicker=api;
})(typeof window==='undefined'?globalThis:window);
