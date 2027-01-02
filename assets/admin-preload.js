/* Public asset hints only. This flag never grants workspace access. */
(function(){
  try{
    if(navigator.onLine===false||localStorage.getItem('tm-admin-public-assets-v1')!=='1')return;
    const assets=JSON.parse(document.currentScript?.dataset.assets||'[]');
    for(const asset of assets){
      const url=new URL(asset.url,location.href);
      if(url.origin!==location.origin||!['script','style'].includes(asset.as))continue;
      const link=document.createElement('link');
      link.rel='preload';link.as=asset.as;link.href=url.href;document.head.appendChild(link);
    }
  }catch(_){}
})();
