'use strict';
const $=id=>document.getElementById(id);
const app=document.querySelector('.app');
const mobileEditor=matchMedia('(max-width:799px)');
function syncAvailableHeight(){
 const vv=window.visualViewport;
 if(!vv||Math.abs(vv.scale-1)>.02||vv.height<180){app.style.removeProperty('--available-height');return;}
 app.style.setProperty('--available-height',Math.floor(vv.height)+'px');
}
window.visualViewport?.addEventListener('resize',syncAvailableHeight,{passive:true});
window.addEventListener('resize',syncAvailableHeight,{passive:true});
syncAvailableHeight();
const canvas=$('canvas'), stage=$('stage'), frame=$('frame'), view=$('viewport'), display=canvas.getContext('2d');
const layer=(w=1,h=1)=>Object.assign(document.createElement('canvas'),{width:w,height:h});
let work=layer(), original=null, paintLayer=null, restoreLayer=null, mask=null, maskImage=null, name='image', zoom=1, panX=0,panY=0, showOriginal=false, showMask=false, fitScale=1, collapsed=mobileEditor.matches;
let past=[],future=[], version=0, photoRequest=0, renderQueued=false, filterPreview=null, mode='liquify', tool='push', noticeTimer=0;
let size=34, strength=45, softness=64, opacity=48, ink='#b6819d', paintBlend='source-over', activeBlend='source-over', wide=100,tall=100, filter=null, intensity=65, filterGroup='looks', stamp='', stampSize=24;
let stretchMode='whole image', bandAxis='height', bandLo=.33, bandHi=.67, bandAmount=120, bandDrag=null;
const bandOverlay=document.createElement('div');
bandOverlay.className='stretch-band';
bandOverlay.hidden=true;
const bandEdges=['start','end'].map(edge=>{
 const b=document.createElement('button');b.type='button';b.className='stretch-edge';b.dataset.edge=edge;
 b.setAttribute('role','slider');b.setAttribute('aria-valuemin','0');b.setAttribute('aria-valuemax','100');
 b.onkeydown=e=>{
  const delta={ArrowDown:1,ArrowRight:1,ArrowUp:-1,ArrowLeft:-1}[e.key];
  if(delta===undefined)return;e.preventDefault();
  moveBand(edge,(edge==='start'?bandLo:bandHi)+delta*(e.shiftKey?.05:.01));
 };
 bandOverlay.append(b);return b;
});
frame.append(bandOverlay);
let favorites=loadLocal('image-editor:favorites',[]), saved=loadLocal('image-editor:filters',[]);
const LIMIT=1600, HISTORY_BYTES=92000000;
const modeNames=['liquify','transform','paint','filters','stamp'];
const subtools={liquify:['push','slim','expand','twirl','restore','protect','unprotect'],paint:['soft','solid','tint','shadow','highlight','liner','erase','eyedropper']};
const filterGroups={
 looks:['brighten','soft dark','depth','de-yellow','soft portrait','cool portrait','dark cinema'],
 'b&w':['bw film','bw soft','bw cold','bw warm'],
 camera:['polaroid','pocket cam','soft blur','old tv','flash']
};
const filterNames=Object.values(filterGroups).flat();
const filterStrength={brighten:75,'soft dark':65,depth:65,'de-yellow':70,'soft portrait':65,'cool portrait':60,'dark cinema':65,'bw film':100,'bw soft':100,'bw cold':100,'bw warm':100,polaroid:75,'pocket cam':80,'soft blur':60,'old tv':70,flash:65};
const icons={liquify:'M3 9c4-5 7 5 11 0s6-3 7-2M3 15c4-5 7 5 11 0s6-3 7-2',transform:'M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6m5 1 8-8m-4 0h4v4',paint:'M13 14 21 5l-2-2-9 8m4 3c0 3-2 6-10 6 3-2 0-5 4-7 2-1 4-1 6 1Z',filters:'M4 5h16M4 12h16M4 19h16M8 3v4m8 3v4M10 17v4',stamp:'M5 17h14v4H5zm2 0v-3h3l-1-6a3 3 0 1 1 6 0l-1 6h3v3'};
const ctx=c=>c.getContext('2d',{willReadFrequently:true});
const clamp=(v,min,max)=>Math.max(min,Math.min(max,v));
function loadLocal(key, fallback){try{let v=JSON.parse(localStorage.getItem(key));return Array.isArray(v)?v:fallback}catch(_){return fallback}}
function saveLocal(key,value){try{localStorage.setItem(key,JSON.stringify(value));return true}catch(_){return false}}
function copyCanvas(src,w=src.width,h=src.height){const c=layer(w,h);ctx(c).drawImage(src,0,0,w,h);return c}
function notify(text,stay=false){clearTimeout(noticeTimer);$('notice').hidden=!text;$('notice').textContent=text;if(text&&!stay)noticeTimer=setTimeout(()=>notify(''),3800)}
function snapshot(){
 const w=work.width,h=work.height;
 return {pixels:ctx(work).getImageData(0,0,w,h),paint:paintLayer?ctx(paintLayer).getImageData(0,0,w,h):null,mask:mask?mask.slice():null,restore:restoreLayer,blend:activeBlend};
}
function bytes(state){return state.pixels.data.byteLength+(state.paint?.data.byteLength||0)+(state.mask?.byteLength||0)}
function remember(before){if(!before)return;past.push(before);future=[];let total=past.reduce((s,x)=>s+bytes(x),0);while(past.length>1&&(past.length>12||total>HISTORY_BYTES))total-=bytes(past.shift());refresh()}
function restoreSnap(s){
 const changed=work.width!==s.pixels.width||work.height!==s.pixels.height;
 work=layer(s.pixels.width,s.pixels.height);ctx(work).putImageData(s.pixels,0,0);paintLayer=s.paint?layer(work.width,work.height):null;
 if(s.paint)ctx(paintLayer).putImageData(s.paint,0,0);
 mask=s.mask?.slice()||null;maskImage=null;restoreLayer=s.restore;activeBlend=s.blend;filterPreview=null;showOriginal=false;
 if(changed)resetView();version++;render();refresh();if(mode==='filters')controls();
}
function undo(){if(!past.length)return;future.push(snapshot());restoreSnap(past.pop())}
function redo(){if(!future.length)return;past.push(snapshot());restoreSnap(future.pop())}
function flattenPaint(){if(!paintLayer)return;const d=ctx(work);d.save();d.globalCompositeOperation=activeBlend;d.drawImage(paintLayer,0,0);d.restore();paintLayer=null}
function composition(){const c=copyCanvas(work);if(paintLayer){let d=ctx(c);d.globalCompositeOperation=activeBlend;d.drawImage(paintLayer,0,0)}return c}
function refresh(){
 const has=!!original;
 app.classList.toggle('has-image',has);$('focusView').hidden=!has;
 for(const id of ['export','before','zoomOut','zoomIn','fit'])$(id).disabled=!has;
 $('undo').disabled=!past.length;$('redo').disabled=!future.length;
 $('before').setAttribute('aria-pressed',String(showOriginal));$('beforeLabel').hidden=!showOriginal;
 $('empty').hidden=has;view.hidden=!has;
 const base=showOriginal?original:work;
 $('dimensions').textContent=has?base.width+' × '+base.height:'local editing';
 $('fit').textContent=zoom===1?'fit':Math.round(zoom*100)+'%';
 $('canvas').style.cursor=['liquify','paint'].includes(mode)&&!showOriginal?'crosshair':'grab';
}
function resetView(){zoom=1;panX=panY=0}
function position(){
 if(!original)return;
 const pad=app.classList.contains('focus-layout')?4:stage.clientWidth<600?7:12,w=canvas.width,h=canvas.height;
 fitScale=Math.min(Math.max(1,stage.clientWidth-2*pad)/w,Math.max(1,stage.clientHeight-2*pad)/h);
 const fw=w*fitScale,fh=h*fitScale;
 const maxX=Math.max(0,(fw*zoom-stage.clientWidth)/2)+pad, maxY=Math.max(0,(fh*zoom-stage.clientHeight)/2)+pad;
 if(zoom===1){panX=panY=0}else{panX=clamp(panX,-maxX,maxX);panY=clamp(panY,-maxY,maxY)}
 frame.style.width=fw+'px';frame.style.height=fh+'px';frame.style.transform='translate('+panX+'px,'+panY+'px) scale('+zoom+')';
 $('fit').textContent=zoom===1?'fit':Math.round(zoom*100)+'%';
 syncBand();
}
function render(){
 if(!original)return;
 const source=showOriginal?original:(filterPreview?.frame||work);
 if(canvas.width!==source.width||canvas.height!==source.height){canvas.width=source.width;canvas.height=source.height}
 display.clearRect(0,0,canvas.width,canvas.height);display.drawImage(source,0,0);
 if(!showOriginal&&!filterPreview&&paintLayer){display.save();display.globalCompositeOperation=activeBlend;display.drawImage(paintLayer,0,0);display.restore()}
 if(!showOriginal&&showMask&&mask){
  if(!maskImage){
   maskImage=layer(work.width,work.height);let d=ctx(maskImage),im=d.createImageData(work.width,work.height);
   for(let j=0;j<mask.length;j++){let i=j*4;im.data[i]=205;im.data[i+1]=133;im.data[i+2]=240;im.data[i+3]=mask[j]*.55}
   d.putImageData(im,0,0);
  }
  display.drawImage(maskImage,0,0);
 }
 position();
}
function redraw(){if(renderQueued)return;renderQueued=true;requestAnimationFrame(()=>{renderQueued=false;render()})}
new ResizeObserver(position).observe(stage);
$('focusView').onclick=()=>{
 const enabled=app.classList.toggle('focus-layout');
 $('focusView').setAttribute('aria-pressed',String(enabled));
 const label=enabled?'exit focus view':'focus view';
 $('focusView').setAttribute('aria-label',label);$('focusView').title=label;
 $('cursor').hidden=true;position();
};
function decode(source){return new Promise((resolve,reject)=>{let im=new Image();im.onload=()=>resolve(im);im.onerror=()=>reject(Error('decode'));im.src=source})}
function dataURL(file){return new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(reader.error);reader.readAsDataURL(file)})}
function install(im,label){
 if(!im.naturalWidth||!im.naturalHeight)throw Error('empty');
 const scale=Math.min(1,LIMIT/Math.max(im.naturalWidth,im.naturalHeight));
 work=layer(Math.max(1,Math.round(im.naturalWidth*scale)),Math.max(1,Math.round(im.naturalHeight*scale)));ctx(work).drawImage(im,0,0,work.width,work.height);
 original=copyCanvas(work);restoreLayer=original;paintLayer=mask=maskImage=null;name=label.replace(/\.[^.]+$/,'')||'image';
 past=[];future=[];resetBand();clearPreview();filter=null;intensity=65;showOriginal=showMask=false;activeBlend='source-over';version++;resetView();refresh();render();controls();
 notify(scale<1?'Opened for testing at '+work.width+' × '+work.height+'.':'');
}
async function openFile(file){
 if(!file)return;const id=++photoRequest;
 const objectURL=URL.createObjectURL(file);notify('Opening image…',true);
 try{
  let im;try{im=await decode(objectURL)}catch(_){im=await decode(await dataURL(file))}
  if(id!==photoRequest)return;install(im,file.name);
 }catch(_){if(id===photoRequest)notify('This photo could not be opened. Try a JPEG, PNG or WebP.',true)}
 finally{URL.revokeObjectURL(objectURL)}
}
for(const id of ['file','firstFile'])$(id).addEventListener('change',e=>{const file=e.target.files?.[0];e.target.value='';openFile(file)});
$('sample').onclick=async()=>{const id=++photoRequest;try{const im=await decode('./sample.svg');if(id===photoRequest)install(im,'window-light')}catch(_){notify('Sample could not open.')}};
for(const ev of ['dragenter','dragover'])stage.addEventListener(ev,e=>{e.preventDefault();stage.classList.add('drop')});
stage.addEventListener('dragleave',()=>stage.classList.remove('drop'));stage.addEventListener('drop',e=>{e.preventDefault();stage.classList.remove('drop');openFile(e.dataTransfer?.files?.[0])});
function imagePosition(x,y){const r=canvas.getBoundingClientRect();return [(x-r.left)*canvas.width/r.width,(y-r.top)*canvas.height/r.height]}
function brushRadius(){return Math.max(3,Math.min(work.width,work.height)*(.012+size*.00142))}
function drawCursor(x,y){if(!original||showOriginal||!['liquify','paint'].includes(mode))return;let [cx,cy]=imagePosition(x,y),c=$('cursor');c.hidden=false;c.style.left=(100*cx/work.width)+'%';c.style.top=(100*cy/work.height)+'%';c.style.width=c.style.height=Math.max(2,brushRadius()*2*fitScale)+'px'}
function warp(x,y,dx,dy){
 const r=brushRadius(), w=work.width,h=work.height, dc=ctx(work), protect=tool==='protect'||tool==='unprotect';
 const x0=clamp(Math.floor(x-r),0,w), y0=clamp(Math.floor(y-r),0,h),x1=clamp(Math.ceil(x+r+1),0,w),y1=clamp(Math.ceil(y+r+1),0,h),rw=x1-x0,rh=y1-y0;
 if(rw<1||rh<1)return;
 if(protect){
  if(!mask)mask=new Uint8ClampedArray(w*h);
  const target=tool==='protect'?255:0;
  for(let py=y0;py<y1;py++)for(let px=x0;px<x1;px++){const u=Math.hypot(px-x,py-y)/r;if(u<1){const i=py*w+px,f=1-Math.pow(u,1.3+softness*.02);mask[i]+= (target-mask[i])*f}}
  maskImage=null;showMask=true;return;
 }
 const pad=Math.ceil(Math.max(3,Math.abs(dx)*2,Math.abs(dy)*2,r*.18)),lx=Math.max(0,x0-pad),ly=Math.max(0,y0-pad),sw=Math.min(w,x1+pad)-lx,sh=Math.min(h,y1+pad)-ly;
 const src=dc.getImageData(lx,ly,sw,sh).data,out=dc.createImageData(rw,rh);
 const ref=tool==='restore'?ctx(restoreLayer).getImageData(x0,y0,rw,rh).data:null;
 const pressure=strength/100, exp=1.05+softness*.031;
 for(let j=0;j<rh;j++)for(let i=0;i<rw;i++){
  const px=x0+i,py=y0+j,a=px-x,b=py-y,u=Math.hypot(a,b)/r,index=(j*rw+i)*4,s=( (py-ly)*sw+px-lx)*4;let f=u<1?Math.pow(1-u,exp)*pressure*(1-(mask?.[py*w+px]||0)/255):0;
  if(f<.001){for(let c=0;c<4;c++)out.data[index+c]=src[s+c];continue}
  if(ref){for(let c=0;c<4;c++)out.data[index+c]=src[s+c]+(ref[index+c]-src[s+c])*f;continue}
  let sx=px,sy=py;
  if(tool==='push'){sx-=dx*f*1.6;sy-=dy*f*1.6}
  else if(tool==='slim'||tool==='expand'){const sign=tool==='slim'?1:-1;sx+=a*f*.32*sign;sy+=b*f*.32*sign}
  else if(tool==='twirl'){const angle=f*.38,co=Math.cos(angle),si=Math.sin(angle);sx=x+a*co-b*si;sy=y+a*si+b*co}
  sx=clamp(sx-lx,0,sw-1);sy=clamp(sy-ly,0,sh-1);
  const ix=Math.floor(sx),iy=Math.floor(sy),i2=Math.min(sw-1,ix+1),j2=Math.min(sh-1,iy+1),fx=sx-ix,fy=sy-iy,A=(iy*sw+ix)*4,B=(iy*sw+i2)*4,C=(j2*sw+ix)*4,D=(j2*sw+i2)*4;
  for(let k=0;k<4;k++)out.data[index+k]=(src[A+k]*(1-fx)+src[B+k]*fx)*(1-fy)+(src[C+k]*(1-fx)+src[D+k]*fx)*fy;
 }
 dc.putImageData(out,x0,y0);
}
function getBlend(){return ({tint:'color',shadow:'multiply',highlight:'screen'})[tool]||paintBlend}
function paint(x,y){
 if(tool==='eyedropper'){let d=display.getImageData(clamp(x|0,0,work.width-1),clamp(y|0,0,work.height-1),1,1).data;ink='#'+[...d.slice(0,3)].map(v=>v.toString(16).padStart(2,'0')).join('');controls();return}
 if(!paintLayer)return;const d=ctx(paintLayer),r=brushRadius()*(tool==='liner'?.14:1);
 d.save();d.globalCompositeOperation=tool==='erase'?'destination-out':'source-over';d.globalAlpha=opacity/100*(tool==='solid'||tool==='liner'?.6:.35);
 if(tool==='solid'||tool==='liner')d.fillStyle=ink;
 else{const g=d.createRadialGradient(x,y,0,x,y,r);g.addColorStop(0,ink);g.addColorStop(clamp(1-softness/100,.01,.98),ink);g.addColorStop(1,ink+'00');d.fillStyle=g}
 d.beginPath();d.arc(x,y,r,0,Math.PI*2);d.fill();d.restore();
}
const pointers=new Map();let stroke=null,pinch=null,pan=null;
function changeZoom(next,x=stage.clientWidth/2,y=stage.clientHeight/2){
 const n=clamp(next,1,6),ratio=n/zoom;
 panX=(panX-(x-stage.clientWidth/2))*ratio+(x-stage.clientWidth/2);
 panY=(panY-(y-stage.clientHeight/2))*ratio+(y-stage.clientHeight/2);zoom=n;position();
}
function pMetrics(){const [a,b]=[...pointers.values()];return [Math.hypot(a.x-b.x,a.y-b.y),(a.x+b.x)/2,(a.y+b.y)/2]}
function canDraw(){return !showOriginal&&['liquify','paint'].includes(mode)}
function beginChange(){
 if(stroke.started)return;stroke.started=true;
 if(mode==='paint'&&tool==='eyedropper')return;
 if(mode==='paint'&&tool==='erase'&&!paintLayer)return;
 stroke.before=snapshot();
 if(mode==='liquify'&&!['protect','unprotect'].includes(tool))flattenPaint();
 if(mode==='paint'&&tool!=='erase'){
  const blend=getBlend();if(paintLayer&&activeBlend!==blend)flattenPaint();
  if(!paintLayer)paintLayer=layer(work.width,work.height);activeBlend=blend;
 }
}
function drawStep(sx,sy,tap=false){
 if(!stroke)return;
 const [x,y]=imagePosition(sx,sy),[px,py]=stroke.last||[x,y],dx=x-px,dy=y-py,dist=Math.hypot(dx,dy);
 if(!tap&&!stroke.started&&dist<2/Math.max(.1,zoom*fitScale))return;
 beginChange();
 const n=tool==='eyedropper'?1:clamp(Math.ceil(dist/Math.max(3,brushRadius()*.26)),1,8);
 if(mode==='paint')for(let i=1;i<=n;i++)paint(px+dx*i/n,py+dy*i/n);
 else if(tool!=='push'||dist>0)for(let i=1;i<=n;i++)warp(px+dx*i/n,py+dy*i/n,dx/n,dy/n);
 stroke.last=[x,y];version++;redraw();
}
view.addEventListener('pointerdown',e=>{
 if(!original||(e.pointerType==='mouse'&&e.button!==0))return;e.preventDefault();
 pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});view.setPointerCapture(e.pointerId);
 if(pointers.size>=2){
  if(stroke?.before)restoreSnap(stroke.before);stroke=null;pan=null;bandDrag=null;$('cursor').hidden=true;
  const [dist,x,y]=pMetrics();pinch={dist,x,y};return;
 }
 const edge=e.target.closest?.('.stretch-edge');
 if(edge&&!bandOverlay.hidden){
  edge.focus({preventScroll:true});
  bandDrag={id:e.pointerId,edge:edge.dataset.edge,offset:bandFraction(e)-(edge.dataset.edge==='start'?bandLo:bandHi)};
  return;
 }
 if(canDraw()&&e.target===canvas){
  if(tool==='eyedropper'){const [x,y]=imagePosition(e.clientX,e.clientY);paint(x,y);return}
  stroke={id:e.pointerId,last:imagePosition(e.clientX,e.clientY),started:false,before:null};
  drawCursor(e.clientX,e.clientY);
 }else pan={id:e.pointerId,x:e.clientX,y:e.clientY};
});
view.addEventListener('pointermove',e=>{
 if(!pointers.has(e.pointerId)){if(e.pointerType==='mouse'&&e.target===canvas)drawCursor(e.clientX,e.clientY);return}
 pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});
 if(pinch&&pointers.size>=2){
  const [dist,x,y]=pMetrics(),r=stage.getBoundingClientRect();
  if(pinch.dist>2){panX+=x-pinch.x;panY+=y-pinch.y;changeZoom(zoom*dist/pinch.dist,x-r.left,y-r.top)}pinch={dist,x,y};return;
 }
 if(bandDrag?.id===e.pointerId){moveBand(bandDrag.edge,bandFraction(e)-bandDrag.offset);return}
 if(stroke?.id===e.pointerId){drawStep(e.clientX,e.clientY);drawCursor(e.clientX,e.clientY)}
 if(pan?.id===e.pointerId){panX+=e.clientX-pan.x;panY+=e.clientY-pan.y;pan.x=e.clientX;pan.y=e.clientY;position()}
});
function endPointer(e){
 pointers.delete(e.pointerId);
 if(bandDrag?.id===e.pointerId)bandDrag=null;
 if(pinch){if(pointers.size<2)pinch=null;return}
 if(stroke?.id===e.pointerId){
  if(!stroke.started&&e.type==='pointerup'&&tool!=='push')drawStep(e.clientX,e.clientY,true);
  remember(stroke.before);stroke=null;
 }
 if(pan?.id===e.pointerId)pan=null;
 if(e.pointerType!=='mouse')$('cursor').hidden=true;
}
for(const ev of ['pointerup','pointercancel','lostpointercapture'])view.addEventListener(ev,endPointer);
view.addEventListener('pointerleave',()=>{$('cursor').hidden=true});
view.addEventListener('wheel',e=>{if(!original||!e.ctrlKey)return;e.preventDefault();const r=stage.getBoundingClientRect();changeZoom(zoom*Math.exp(-e.deltaY*.012),e.clientX-r.left,e.clientY-r.top)},{passive:false});
function resetBand(){bandLo=.33;bandHi=.67;bandAmount=120;bandDrag=null}
function bandFraction(e){const [x,y]=imagePosition(e.clientX,e.clientY);return bandAxis==='height'?y/canvas.height:x/canvas.width}
function moveBand(edge,value){
 if(edge==='start')bandLo=clamp(value,0,bandHi-.07);
 else bandHi=clamp(value,bandLo+.07,1);
 syncBand();
}
function syncBand(){
 bandOverlay.hidden=!original||showOriginal||mode!=='transform'||stretchMode!=='selected area';
 if(bandOverlay.hidden)return;
 const vertical=bandAxis==='height';
 bandOverlay.dataset.axis=bandAxis;
 bandOverlay.style.setProperty('--band-start',bandLo*100+'%');
 bandOverlay.style.setProperty('--band-end',bandHi*100+'%');
 bandOverlay.style.setProperty('--handle-scale',1/zoom);
 bandEdges.forEach((b,i)=>{
  b.setAttribute('aria-label',(vertical?['top','bottom']:['left','right'])[i]+' selection edge');
  b.setAttribute('aria-orientation',vertical?'vertical':'horizontal');
  b.setAttribute('aria-valuenow',String(Math.round((i?bandHi:bandLo)*100)));
 });
}
function applyBand(){
 if(!original||bandAmount===100)return;
 const vertical=bandAxis==='height',ow=work.width,oh=work.height,len=vertical?oh:ow;
 const a=clamp(Math.round(bandLo*len),0,len-1),b=clamp(Math.round(bandHi*len),a+1,len);
 const span=b-a,next=Math.max(1,Math.round(span*bandAmount/100)),newLen=len-span+next;
 if(span===next)return;
 const w=vertical?ow:newLen,h=vertical?newLen:oh;
 if(w>2400||h>2400||w*h>3600000){notify('Try a smaller stretch amount.');return}
 clearPreview();
 const old=snapshot();
 function stretch(src){
  const dst=layer(w,h),d=ctx(dst);
  const strip=(from,size,to,out)=>{
   if(!size)return;
   if(vertical)d.drawImage(src,0,from,ow,size,0,to,ow,out);
   else d.drawImage(src,from,0,size,oh,to,0,out,oh);
  };
  strip(0,a,0,a);strip(a,span,a,next);strip(b,len-b,a+next,len-b);
  return dst;
 }
 work=stretch(work);restoreLayer=stretch(restoreLayer);
 if(paintLayer)paintLayer=stretch(paintLayer);
 if(mask){
  const previous=mask,updated=new Uint8ClampedArray(w*h),source=i=>i<a?i:i<a+next?a+Math.floor((i-a)*span/next):i+span-next;
  for(let y=0;y<h;y++)for(let x=0;x<w;x++)updated[y*w+x]=vertical?previous[source(y)*ow+x]:previous[y*ow+source(x)];
  mask=updated;maskImage=null;
 }
 bandLo=a/newLen;bandHi=(a+next)/newLen;bandAmount=100;showOriginal=false;
 resetView();version++;remember(old);render();controls();
}
function transform(){
 if(!original||wide===100&&tall===100)return;
 clearPreview();
 const w=Math.max(1,Math.round(work.width*wide/100)),h=Math.max(1,Math.round(work.height*tall/100));
 if(w>2400||h>2400||w*h>3600000){notify('This stretch is too large for the test. Try smaller values.');return}
 const old=snapshot();flattenPaint();
 if(mask){
  const oldMask=mask,ow=work.width,oh=work.height,m=new Uint8ClampedArray(w*h);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++)m[y*w+x]=oldMask[Math.min(oh-1,Math.floor(y*oh/h))*ow+Math.min(ow-1,Math.floor(x*ow/w))];
  mask=m;maskImage=null;
 }
 work=copyCanvas(work,w,h);restoreLayer=copyCanvas(restoreLayer,w,h);wide=tall=100;resetView();version++;remember(old);render();controls();
}
const tintRules={
 // desaturation, contrast, rgb offsets, exposure, midtone lift, highlight rolloff, grain
 'bw film':[1,1.22,0,0,0,1], 'bw cold':[1,1.07,-8,0,13,1], 'bw warm':[1,.98,13,5,-11,1],
 polaroid:[.18,.87,13,7,-4,.93], 'de-yellow':[.07,1,-7,-4,12,1],
 'old tv':[.35,1.14,-4,9,-2,.94], 'dark cinema':[.24,1.18,-10,-4,6,.86],flash:[.08,1.19,7,5,4,1.09],
 brighten:[.02,1.01,2,2,2,1.03,34,10],
 'soft dark':[.09,.94,0,-1,-1,.89,-12,7],
 depth:[-.05,1.14,0,0,1,1,8,7],
 'soft portrait':[.11,.90,8,2,3,1,20,10],
 'cool portrait':[.16,.94,-4,0,8,1,16,8],
 'bw soft':[1,.86,0,0,0,1,11,5,2],
 'pocket cam':[.21,1.07,0,4,4,.97,2,2,11]
};
let filterTick=0, thumbSource=null, thumbVersion=-1;
function makeFilter(base,key,strength){
 const c=copyCanvas(base), d=ctx(c),alpha=strength/100;
 if(!alpha||!key)return c;
 if(key==='soft blur'){
  // Small offset blend works with Canvas 2D even where context.filter is unavailable.
  const blur=layer(c.width,c.height),bd=ctx(blur),r=Math.max(1,Math.min(c.width,c.height)*.006*alpha);bd.drawImage(base,0,0);
  bd.globalAlpha=.12*alpha;
  for(let j=0;j<12;j++){const a=j*Math.PI/6;bd.drawImage(base,Math.cos(a)*r,Math.sin(a)*r)}
  d.drawImage(blur,0,0);
 }else if(tintRules[key]){
  if(key==='pocket cam'){
   const scale=Math.max(.24,1-.75*alpha);
   const mini=copyCanvas(base,Math.max(1,Math.round(c.width*scale)),Math.max(1,Math.round(c.height*scale)));
   d.globalAlpha=alpha;d.imageSmoothingEnabled=false;d.drawImage(mini,0,0,c.width,c.height);d.globalAlpha=1;
  }
  const [gray,contrast,red,green,blue,brightness,lift=0,rolloff=0,grain=0]=tintRules[key],image=d.getImageData(0,0,c.width,c.height),p=image.data;
  for(let i=0;i<p.length;i+=4){
   const l=.2126*p[i]+.7152*p[i+1]+.0722*p[i+2],x=l/255;
   const noise=grain?(((Math.imul(i/4+1, 0x9e3779b1)>>>9)&16383)/8192-1)*grain:0;
   const bias=lift*4*x*(1-x)-rolloff*x*x+noise;
   const rr=((p[i]*(1-gray)+l*gray)*brightness-128)*contrast+128+red+bias,
         gg=((p[i+1]*(1-gray)+l*gray)*brightness-128)*contrast+128+green+bias,
         bb=((p[i+2]*(1-gray)+l*gray)*brightness-128)*contrast+128+blue+bias;
   p[i]+=alpha*(rr-p[i]);p[i+1]+=alpha*(gg-p[i+1]);p[i+2]+=alpha*(bb-p[i+2]);
  }
  d.putImageData(image,0,0);
 }
 return c;
}
function clearPreview(){
 if(filterTick)cancelAnimationFrame(filterTick);filterTick=0;
 if(filterPreview){filterPreview=null;render()}
}
function previewFilter(){
 if(!original||mode!=='filters'||!filter)return;
 if(!filterPreview||filterPreview.version!==version)filterPreview={version,base:composition(),frame:null};
 filterPreview.frame=makeFilter(filterPreview.base,filter,intensity);showOriginal=false;refresh();redraw();
}
function queueFilter(){if(!filterTick)filterTick=requestAnimationFrame(()=>{filterTick=0;previewFilter()})}
function applyFilter(){
 if(!filter||!intensity)return;
 if(filterTick)cancelAnimationFrame(filterTick);filterTick=0;
 previewFilter();
 if(!filterPreview?.frame)return;
 const s=snapshot();work=filterPreview.frame;paintLayer=null;filterPreview=null;version++;remember(s);filter=null;render();controls();notify('Filter applied.');
}
function filterThumbnailSource(){
 if(thumbVersion===version&&thumbSource)return thumbSource;
 const base=filterPreview?.version===version?filterPreview.base:composition(),side=Math.min(base.width,base.height);
 thumbSource=layer(80,80);const d=ctx(thumbSource);
 d.drawImage(base,(base.width-side)/2,(base.height-side)/2,side,side,0,0,80,80);
 thumbVersion=version;
 return thumbSource;
}
function setMode(m){
 if(original&&mobileEditor.matches)setToolDrawer(mode!==m||collapsed);
 if(mode!==m){clearPreview();mode=m;tool=subtools[m]?.[0]||m;if(m!=='liquify')showMask=false;showOriginal=false;$('cursor').hidden=true}
 controls();refresh();redraw();
}
function el(tag,cl='',text=''){const e=document.createElement(tag);if(cl)e.className=cl;if(text)e.textContent=text;return e}
function button(text, fn, cl='button quiet',pressed){const b=el('button',cl,text);b.type='button';b.onclick=fn;if(pressed!==undefined)b.setAttribute('aria-pressed',String(pressed));return b}
function modeIcon(key){const n=document.createElementNS('http://www.w3.org/2000/svg','svg'),p=document.createElementNS(n.namespaceURI,'path');n.setAttribute('viewBox','0 0 24 24');n.setAttribute('aria-hidden','true');p.setAttribute('d',icons[key]);n.append(p);return n}
function range(label,value,fn,lo=1,hi=100,unit='%'){
 const l=el('label','range'),name=el('span','',label),r=el('input'),out=el('output','',value+unit);
 r.type='range';r.min=lo;r.max=hi;r.value=value;r.setAttribute('aria-label',label);
 r.oninput=()=>{out.textContent=r.value+unit;fn(Number(r.value))};l.append(name,r,out);return l;
}
function chips(names,active,on){const row=el('div','chips');for(const v of names)row.append(button(v,()=>on(v),'chip',v===active));return row}
function controls(){
 const panel=$('options'),tabs=$('modes'); const active=document.activeElement, focusText=active?.tagName==='BUTTON'?active.textContent:null;
 const chipsOffset=panel.querySelector('.chips')?.scrollLeft||0;
 const previousStrip=panel.querySelector('.filter-strip'), stripOffset=previousStrip?.dataset.group===filterGroup?previousStrip.scrollLeft:0;
 const previousTop=panel.scrollTop;
 $('toolTitle').textContent=mode;panel.replaceChildren();tabs.replaceChildren();
 for(const m of modeNames){const b=button('',()=>setMode(m),'',m===mode);b.append(modeIcon(m),el('span','',m));if(mobileEditor.matches&&m===mode){b.setAttribute('aria-controls','options');b.setAttribute('aria-expanded',String(!collapsed))}tabs.append(b)}
 const sliders=el('div','controls'),tail=el('div','control-line');
 if(subtools[mode]){
   panel.append(chips(subtools[mode],tool,t=>{tool=t;controls();if(mode==='liquify'){showMask=['protect','unprotect'].includes(t);redraw()}}));
   if(tool!=='eyedropper')sliders.append(range('size',size,v=>size=v),range(mode==='paint'?'opacity':'strength',mode==='paint'?opacity:strength,v=>mode==='paint'?opacity=v:strength=v),range('softness',softness,v=>softness=v));
 }
 if(mode==='liquify'){
  if(mask||['protect','unprotect'].includes(tool)){
   tail.append(button(showMask?'hide protection':'show protection',()=>{showMask=!showMask;controls();redraw()}),button('clear mask',()=>{if(!mask)return;const old=snapshot();mask=null;maskImage=null;remember(old);controls();redraw()}));
  }
 }else if(mode==='transform'){
  panel.append(chips(['whole image','selected area'],stretchMode,v=>{stretchMode=v;showOriginal=false;controls();refresh();render()}));
  if(stretchMode==='selected area'){
   panel.append(chips(['height','width'],bandAxis,v=>{if(v!==bandAxis){bandAxis=v;resetBand()}controls();syncBand()}));
   panel.append(el('p','muted-note','Drag the two guides. Only the area between them changes size.'));
   sliders.append(range('stretch',bandAmount,v=>bandAmount=v,30,200));
   tail.append(button('apply stretch',applyBand,'button accent'),button('reset selection',()=>{resetBand();controls();syncBand()}));
  }else{
   sliders.append(range('width',wide,v=>wide=v,30,170),range('height',tall,v=>tall=v,30,170));
   tail.append(button('apply stretch',transform,'button accent'),button('reset sliders',()=>{wide=tall=100;controls()}));
  }
 }else if(mode==='paint'){
  const col=el('input');col.type='color';col.value=ink;col.setAttribute('aria-label','brush color');col.oninput=()=>ink=col.value;
  const blend=el('select');blend.setAttribute('aria-label','blend mode');
  for(const [key,label] of [['source-over','normal'],['multiply','multiply'],['screen','screen'],['overlay','overlay'],['soft-light','soft light'],['color','color']])blend.add(new Option(label,key));
  blend.value=paintBlend;blend.onchange=()=>paintBlend=blend.value;tail.append(col,blend);
 }else if(mode==='filters'){
  const groups=chips([...Object.keys(filterGroups),'favorites','custom'],filterGroup,v=>{filterGroup=v;controls()});
  groups.classList.add('filter-groups');panel.append(groups);
  const picks=filterGroup==='custom'?saved.filter(v=>v&&filterNames.includes(v.filter)):
   (filterGroup==='favorites'?favorites:filterGroups[filterGroup]).filter(v=>filterNames.includes(v)).map(key=>({name:key,filter:key,intensity:filterStrength[key]}));
  if(picks.length){
   const strip=el('div','filter-strip');strip.dataset.group=filterGroup;strip.setAttribute('role','group');strip.setAttribute('aria-label','filter presets');
   const thumb=original&&filterThumbnailSource();
   for(const p of picks){
    const active=p.filter===filter&&(filterGroup!=='custom'||intensity===p.intensity);
    const b=button('',()=>{filter=p.filter;intensity=clamp(Number(p.intensity)||0,0,100);previewFilter();controls()},'filter-card',active);
    b.title=p.name;
    if(thumb){const tile=makeFilter(thumb,p.filter,clamp(Number(p.intensity)||0,0,100));tile.setAttribute('aria-hidden','true');b.append(tile)}
    b.append(el('span','',p.name));strip.append(b);
   }
   panel.append(strip);
  }else panel.append(el('p','muted-note',filterGroup==='favorites'?'No favorites yet.':'No custom presets yet.'));
  sliders.append(range('intensity',intensity,v=>{intensity=v;queueFilter()},0,100));
  const mark=button(favorites.includes(filter)?'★':'☆',()=>{favorites=favorites.includes(filter)?favorites.filter(x=>x!==filter):[...favorites,filter];saveLocal('image-editor:favorites',favorites);controls()},'button quiet',favorites.includes(filter));
  mark.setAttribute('aria-label','favorite filter');
  const save=button('save preset',()=>{const p=prompt('Preset name');if(!p?.trim())return;const label=p.trim().slice(0,45);saved=[...saved.filter(x=>x.name!==label),{name:label,filter,intensity}];notify(saveLocal('image-editor:filters',saved)?'Preset saved.':'Preset is available for this session.');controls()});
  const apply=button('apply',applyFilter,'button accent'), reset=button('reset',()=>{filter=null;clearPreview();showOriginal=false;render();controls()});
  for(const b of [apply,reset,mark,save])b.disabled=!filter;
  tail.append(apply,reset,mark,save);tail.classList.add('filter-actions');
 }else if(mode==='stamp'){
  sliders.append(range('size',stampSize,v=>stampSize=v,8,50));
  const words=el('input');words.type='text';words.maxLength=80;words.value=stamp;words.placeholder='watermark text';words.setAttribute('aria-label','watermark text');words.oninput=()=>stamp=words.value;
  tail.append(words,button('apply stamp',()=>{
   if(!original||!stamp.trim())return;
   const old=snapshot();flattenPaint();const d=ctx(work);d.save();const n=Math.max(10,Math.min(work.width,work.height)*stampSize/650);d.font='600 '+n+'px system-ui';d.fillStyle='#fffd';d.textAlign='right';d.textBaseline='bottom';d.shadowColor='#16111b';d.shadowBlur=n*.14;d.fillText(stamp.trim(),work.width-12,work.height-12,work.width-24);d.restore();version++;remember(old);render();
  },'button accent'));
 }
 if(sliders.childElementCount)panel.append(sliders);
 if(tail.childElementCount)panel.append(tail);
 if(!original)for(const e of panel.querySelectorAll('button,input,select'))e.disabled=true;
 if(chipsOffset&&panel.querySelector('.chips'))panel.querySelector('.chips').scrollLeft=chipsOffset;
 if(mode==='filters'){
  const strip=panel.querySelector('.filter-strip');
  if(strip)strip.scrollLeft=stripOffset;
  panel.scrollTop=previousStrip?.dataset.group===filterGroup?previousTop:0;
 }
 if(focusText&&!active.isConnected)[...panel.querySelectorAll('button'),...tabs.querySelectorAll('button')].find(x=>x.textContent===focusText)?.focus({preventScroll:true});
}
function setToolDrawer(open){
 collapsed=!open;app.classList.toggle('drawer-closed',collapsed);$('options').hidden=collapsed;
 $('fold').setAttribute('aria-expanded',String(open));
 for(const b of $('modes').querySelectorAll('button')){
  if(mobileEditor.matches&&b.getAttribute('aria-pressed')==='true')b.setAttribute('aria-expanded',String(open));
  else b.removeAttribute('aria-expanded');
 }
}
$('fold').onclick=()=>{const wasOpen=!collapsed;setToolDrawer(collapsed);if(wasOpen&&mobileEditor.matches&&original)$('modes').querySelector('[aria-pressed=true]')?.focus({preventScroll:true})};
mobileEditor.addEventListener('change',()=>setToolDrawer(!mobileEditor.matches));

$('before').onclick=()=>{if(!original)return;showOriginal=!showOriginal;$('cursor').hidden=true;refresh();render()};
$('undo').onclick=undo;$('redo').onclick=redo;
$('zoomIn').onclick=()=>changeZoom(zoom*1.35);$('zoomOut').onclick=()=>changeZoom(zoom/1.35);$('fit').onclick=()=>{resetView();position()};
$('export').onclick=()=>{if(original)$('exportPanel').showModal()};
$('format').onchange=()=>{$('qualityBox').hidden=$('format').value==='image/png'};
$('quality').oninput=()=>{$('qualityValue').textContent=$('quality').value+'%'};
$('download').onclick=()=>{
 if(!original)return;
 const format=$('format').value,c=filterPreview?.frame||composition(),q=Number($('quality').value)/100;
 c.toBlob(blob=>{
  if(!blob){notify('Export did not finish. Please try PNG.');return}
  let ext=({'image/png':'png','image/webp':'webp','image/jpeg':'jpg'})[blob.type]||'png';
  let a=el('a'),u=URL.createObjectURL(blob);a.href=u;a.download=name+'-edited.'+ext;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(u),12000);$('exportPanel').close();notify('Exported '+ext.toUpperCase()+'.');
 },format,q);
};
document.addEventListener('keydown',e=>{if(!original||!(e.ctrlKey||e.metaKey)||e.key.toLowerCase()!=='z'||e.target.matches?.('input,textarea,select'))return;e.preventDefault();e.shiftKey?redo():undo()});
controls();setToolDrawer(!collapsed);refresh();
