// Lazy YouTube embeds: a thumbnail is shown first; the remote player loads only on click.
(()=>{
 'use strict';
 for(const frame of document.querySelectorAll('.video-frame[data-youtube]')){
  const button=frame.querySelector('.video-preview');
  if(!button)continue;
  const img=button.querySelector('img');
  const fallback=()=>{img.style.visibility='hidden';};
  img.addEventListener('error',fallback);if(img.complete&&!img.naturalWidth)fallback();
  button.addEventListener('click',()=>{
   const id=frame.dataset.youtube;
   if(!/^[A-Za-z0-9_-]{11}$/.test(id))return;
   const iframe=document.createElement('iframe');
   iframe.src='https://www.youtube-nocookie.com/embed/'+id+'?autoplay=1&rel=0';
   iframe.title=button.getAttribute('aria-label')||'YouTube video';
   iframe.allow='accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share';
   iframe.referrerPolicy='strict-origin-when-cross-origin';iframe.allowFullscreen=true;
   frame.replaceChildren(iframe);iframe.focus();
  },{once:true});
 }
})();
 
// Pause the introduction video when it is outside the viewport.
(()=>{
 const video=document.querySelector('#methods-video');
 if(!video||!('IntersectionObserver' in window))return;
 const observer=new IntersectionObserver(([entry])=>{
  if(!entry.isIntersecting)video.pause();
 },{threshold:.12});
 observer.observe(video);
})();
