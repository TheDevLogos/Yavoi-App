// Layout-only enhancement: no data writes and no changes to payment/trip handlers.
let observedNav;
const navObserver=new ResizeObserver(entries=>{
  for(const {target} of entries) {
    const style=getComputedStyle(target);
    const height=style.position==='fixed'&&innerWidth<=650?Math.ceil(target.getBoundingClientRect().height):0;
    document.documentElement.style.setProperty('--yv-bottom-nav-height',`${height}px`);
  }
});
function enhance(){
 const nav=document.querySelector('.app-shell .sidebar');
 if(nav&&nav!==observedNav){navObserver.disconnect();navObserver.observe(nav);observedNav=nav;}
 for(const track of document.querySelectorAll('.reward-carousel-track:not([data-slide-hint])')){
  const cards=[...track.querySelectorAll('.reward-card')];
  if(cards.length<2)continue;
  track.dataset.slideHint='true';
  const hint=document.createElement('div');hint.className='reward-slide-hint';
  const text=document.createElement('span');text.textContent='Desliza para ver más recompensas →';
  const count=document.createElement('span');
  hint.append(text,count);track.closest('.reward-carousel').before(hint);
  const update=()=>{
    const edge=track.getBoundingClientRect().left;
    const index=cards.reduce((best,card,i)=>Math.abs(card.getBoundingClientRect().left-edge)<Math.abs(cards[best].getBoundingClientRect().left-edge)?i:best,0);
    count.textContent=`${index+1} de ${cards.length}`;
    track.setAttribute('aria-label',`Catálogo de recompensas. ${index+1} de ${cards.length}. Desliza para ver más.`);
  };
  track.addEventListener('scroll',update,{passive:true});update();
 }
}
let queued=false;
new MutationObserver(()=>{
 if(queued)return;queued=true;
 requestAnimationFrame(()=>{queued=false;enhance();});
}).observe(document.documentElement,{childList:true,subtree:true});
enhance();
