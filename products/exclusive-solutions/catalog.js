const products = [
  {
    "id": "hv",
    "title": "QtezSanctuary HV Software",
    "price": 250,
    "image": "hv.webp",
    "delivery": "First month · $180/mo thereafter"
  },
  {
    "id": "smm",
    "title": "QtezSanctuary SMM Software",
    "price": 758,
    "image": "smm.webp",
    "delivery": "First month · $159/mo thereafter"
  }
];
const grid=document.querySelector('#product-grid'),search=document.querySelector('#product-search'),stock=document.querySelector('#stock');
function render(){const list=products.filter(p=>p.title.toLowerCase().includes(search.value.trim().toLowerCase()));grid.replaceChildren();document.querySelector('#count').textContent=`${list.length} product${list.length===1?'':'s'}`;document.querySelector('#empty').hidden=!!list.length;list.forEach((p,i)=>{const card=document.createElement('a');card.href=p.id+'.html';card.className='catalog-card';card.style.setProperty('--delay',`${i*45}ms`);card.innerHTML='<div class="product-art"><img alt=""><span class="price-tag"></span></div><div class="product-copy"><h2></h2><span class="availability">∞ In stock</span><span class="delivery">Delivery included · 3–5 days</span><span class="card-arrow" aria-hidden="true">→</span></div>';card.querySelector('img').src='../../assets/products/'+p.image;card.querySelector('h2').textContent=p.title;card.querySelector('.delivery').textContent=p.delivery;card.querySelector('.price-tag').textContent='$'+p.price.toFixed(2);card.title=p.title;grid.append(card)})}
search.addEventListener('input',render);stock.addEventListener('change',render);document.querySelector('#clear').addEventListener('click',()=>{search.value='';stock.checked=false;render()});render();