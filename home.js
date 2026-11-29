(()=>{
 'use strict';
 const video=document.querySelector('#hero-video'), toggle=document.querySelector('#motion-toggle'), cinematic=document.querySelector('.cinematic'), stage=document.querySelector('.cinematic-stage'), manifesto=document.querySelector('.manifesto'), header=document.querySelector('header');
 const reduce=matchMedia('(prefers-reduced-motion: reduce)');
 const clamp=(x,min=0,max=1)=>Math.max(min,Math.min(max,x));
 const ease=x=>{x=clamp(x);return x*x*(3-2*x)};
 let userPaused=false, visible=true, frame=0;
 function syncVideo(){if(userPaused||!visible||document.hidden||reduce.matches){video.pause();return;}video.play().catch(()=>{toggle.textContent='▶';toggle.setAttribute('aria-label','Play background video')});}
 // Native looping is intentionally disabled: the opening 0–2s is shown once.
 video.addEventListener('ended',()=>{video.currentTime=2;syncVideo()});
 video.addEventListener('play',()=>{toggle.textContent='Ⅱ';toggle.setAttribute('aria-label','Pause background video')});
 video.addEventListener('pause',()=>{toggle.textContent='▶';toggle.setAttribute('aria-label','Play background video')});
 toggle.addEventListener('click',()=>{userPaused=!video.paused;if(userPaused)video.pause();else syncVideo()});
 document.addEventListener('visibilitychange',syncVideo);reduce.addEventListener('change',()=>{syncVideo();schedule()});
 if('IntersectionObserver' in window){new IntersectionObserver(([entry])=>{visible=entry.isIntersecting;syncVideo()},{threshold:0.05}).observe(stage)}
 if(reduce.matches)video.pause();else syncVideo();
 const reveals=[...document.querySelectorAll('[data-reveal]')];
 function update(){frame=0;const vh=window.innerHeight,h=header.getBoundingClientRect().height;document.body.style.setProperty('--header-height',`${h}px`);if(reduce.matches)return;
   const heroRect=cinematic.getBoundingClientRect();const progress=ease((-heroRect.top+h)/Math.max(1,vh*.55));
   stage.style.setProperty('--hero-opacity',String(1-progress));stage.style.setProperty('--hero-scale',String(1-progress*.025));
   const m=manifesto.getBoundingClientRect();const center=m.top+m.height/2;const appear=ease((vh-m.top)/(vh*.58));const depart=ease((h+m.height*.28-center)/(vh*.35));
   manifesto.style.setProperty('--manifesto-opacity',String(appear*(1-depart)));manifesto.style.setProperty('--manifesto-y',`${(1-appear)*32-depart*20}px`);
   for(const section of reveals){const r=section.getBoundingClientRect();const enter=ease((vh-r.top)/(vh*.30));const leave=ease((h-r.bottom+110)/110);section.style.setProperty('--reveal-opacity',String(Math.max(.12,enter*(1-leave))));section.style.setProperty('--reveal-y',`${(1-enter)*24-leave*10}px`)}
 }
 function schedule(){if(!frame)frame=requestAnimationFrame(update)}
 document.body.classList.add('home-motion');window.addEventListener('scroll',schedule,{passive:true});window.addEventListener('resize',schedule,{passive:true});if('ResizeObserver' in window)new ResizeObserver(schedule).observe(header);update();
 // The homepage counters animate to the community figures configured in index.html.
 const numbers=[...document.querySelectorAll('.stat-number')];const startCounters=()=>{if(reduce.matches)return;const t0=performance.now();function tick(t){const p=clamp((t-t0)/850);for(const n of numbers){const d=Number(n.dataset.decimals||0),v=Number(n.dataset.value)*ease(p);n.textContent=v.toLocaleString('en-US',{minimumFractionDigits:d,maximumFractionDigits:d})+(n.dataset.suffix||'')}if(p<1)requestAnimationFrame(tick)}requestAnimationFrame(tick)};
 if('IntersectionObserver' in window){const observer=new IntersectionObserver(([entry])=>{if(entry.isIntersecting){observer.disconnect();startCounters()}},{threshold:.35});observer.observe(document.querySelector('.stats-grid'))}
})();
