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

// Methods section portrait video (9:16)
(() => {
  const card = document.getElementById('methods-video-card');
  const video = document.getElementById('methods-video');
  const playBtn = document.getElementById('methods-play-btn');
  if (!card || !video || !playBtn) return;

  // Ensure browser allows play after user gesture
  video.setAttribute('playsinline', '');
  video.muted = true; // start muted so play() is reliable; unmute on first play if wanted

  const setPlaying = (on) => {
    card.classList.toggle('is-playing', on);
  };

  const play = async () => {
    try {
      video.currentTime = video.currentTime || 0;
      await video.play();
      setPlaying(true);
    } catch (err) {
      console.warn('Methods video play failed:', err);
      // last resort: show native controls so user can press play
      video.controls = true;
      setPlaying(true);
    }
  };

  const pause = () => {
    video.pause();
    setPlaying(false);
  };

  playBtn.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (video.paused) play();
    else pause();
  });

  card.addEventListener('click', (e) => {
    if (e.target === playBtn || playBtn.contains(e.target)) return;
    if (video.paused) play();
    else pause();
  });

  video.addEventListener('ended', () => {
    setPlaying(false);
    video.currentTime = 0;
  });

  video.addEventListener('pause', () => {
    if (!video.ended) setPlaying(false);
  });
})();
