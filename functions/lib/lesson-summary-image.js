'use strict';
const MAX_BYTES=3*1024*1024;
const MAX_DIMENSION=6000,MAX_PIXELS=16_000_000;
const TYPES={'image/png':'png','image/jpeg':'jpg','image/webp':'webp'};
function imageType(bytes){
  if(bytes.length>=8&&bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))return 'image/png';
  if(bytes.length>=4&&bytes[0]===255&&bytes[1]===216&&bytes[2]===255)return 'image/jpeg';
  if(bytes.length>=12&&bytes.toString('ascii',0,4)==='RIFF'&&bytes.toString('ascii',8,12)==='WEBP')return 'image/webp';
  return '';
}
async function decodeImage(base64,type){
  if(!TYPES[type]||typeof base64!=='string'||base64.length>Math.ceil(MAX_BYTES/3)*4||!/^[A-Za-z0-9+/]+={0,2}$/.test(base64))throw Error('نوع الصورة أو حجمها غير صالح.');
  const bytes=Buffer.from(base64,'base64');
  if(!bytes.length||bytes.length>MAX_BYTES||imageType(bytes)!==type||bytes.toString('base64')!==base64)throw Error('محتوى الصورة لا يطابق نوعها.');
  // Decode the complete image with libvips. Header-only files, truncated
  // streams, decompression bombs and animated images are rejected.
  try{
    const sharp=require('sharp'),image=sharp(bytes,{failOn:'warning',limitInputPixels:MAX_PIXELS,animated:true});
    const meta=await image.metadata(),format={ 'image/png':'png','image/jpeg':'jpeg','image/webp':'webp' }[type];
    if(meta.format!==format||!meta.width||!meta.height||meta.width>MAX_DIMENSION||meta.height>MAX_DIMENSION||
      meta.width*meta.height>MAX_PIXELS||(meta.pages||1)!==1)throw Error();
    await image.raw().toBuffer();
    return {bytes,extension:TYPES[type],width:meta.width,height:meta.height};
  }catch(_){throw Error('الصورة تالفة أو أبعادها غير مسموحة. الحد 6000 بكسل و16 مليون بكسل.');}
}
function ownPath(path,collection,id){
  const parts=String(path||'').split('/');
  return ['lectures','materials'].includes(collection)&&/^[A-Za-z0-9_-]{3,120}$/.test(id)&&
    parts.length===4&&parts[0]==='lesson-summaries'&&parts[1]===collection&&parts[2]===id&&
    /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\.(png|jpg|webp)$/.test(parts[3]);
}
function isLesson(collection,data){
  return collection==='lectures'||(collection==='materials'&&
    (['theory','practical'].includes(data?.lectureCategory)||['theory','practical'].includes(data?.materialType)||
      ['class-link','theory-lecture','practical-lecture'].includes(data?.resourceType)));
}
function isSummaryTarget(collection,data){
  return !!data&&isLesson(collection,data);
}
// Only called after authorization and path validation in the callable.
async function readPrivateImage(file){
  const [metadata]=await file.getMetadata();
  const type=String(metadata.contentType||''),size=Number(metadata.size);
  if(!TYPES[type]||!Number.isSafeInteger(size)||size<1||size>MAX_BYTES)throw Error('invalid-image-metadata');
  const [bytes]=await file.download({start:0,end:MAX_BYTES});
  if(bytes.length!==size||imageType(bytes)!==type)throw Error('invalid-image-content');
  return 'data:'+type+';base64,'+bytes.toString('base64');
}
module.exports={MAX_BYTES,decodeImage,imageType,ownPath,isLesson,isSummaryTarget,readPrivateImage};
