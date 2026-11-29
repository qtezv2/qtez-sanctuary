// Load the featured YouTube Short only after the visitor presses Play.
(() => {
  const card = document.getElementById('methods-video-card');
  const playButton = document.getElementById('methods-play-btn');
  if (!card || !playButton) return;

  playButton.addEventListener('click', () => {
    const videoId = card.dataset.youtube || '';
    if (!/^[A-Za-z0-9_-]{11}$/.test(videoId)) return;

    const iframe = document.createElement('iframe');
    iframe.className = 'methods-video-frame';
    iframe.src = 'https://www.youtube-nocookie.com/embed/' + videoId +
      '?autoplay=1&controls=1&playsinline=1&rel=0';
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
