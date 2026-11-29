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

// Methods feature: load the native YouTube player only after the visitor clicks.
(() => {
  const card = document.getElementById('methods-video-card');
  const launchButton = document.getElementById('methods-play-btn');
  if (!card || !launchButton) return;

  launchButton.addEventListener('click', () => {
    const videoId = card.dataset.youtube || '';
    if (!/^[A-Za-z0-9_-]{11}$/.test(videoId)) return;

    const iframe = document.createElement('iframe');
    const params = new URLSearchParams({
      autoplay: '1',
      controls: '1',
      playsinline: '1',
      rel: '0'
    });

    iframe.className = 'methods-video-frame';
    iframe.src = `https://www.youtube-nocookie.com/embed/${videoId}?${params.toString()}`;
    iframe.title = 'QTEZ Sanctuary featured YouTube video';
    iframe.allow = 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share';
    iframe.referrerPolicy = 'strict-origin-when-cross-origin';
    iframe.allowFullscreen = true;
    iframe.loading = 'eager';

    card.classList.add('is-playing');
    card.replaceChildren(iframe);
    iframe.focus();
  }, { once: true });
})();
