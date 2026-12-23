/* T1 terminal shell: navigation, URL state and theme preference. */
(function(){
  'use strict';
  const ROUTES=['market','charts','fundamentals','screener','groups'];
  const labels={market:'Market',charts:'Charts',fundamentals:'Fundamentals',screener:'Screener',groups:'Groups'};
  const $=id=>document.getElementById(id);
  function routeFromLocation(){
    const hash=location.hash.replace(/^#\/?/,'').toLowerCase();
    const path=location.pathname.split('/').filter(Boolean).pop()?.toLowerCase()||'';
    const candidate=ROUTES.includes(hash)?hash:ROUTES.includes(path)?path:'charts';
    return candidate;
  }
  function setRoute(route,{write=true}={}){
    if(!ROUTES.includes(route))route='charts';
    document.body.classList.remove(...ROUTES.map(x=>'t1-route-'+x));
    document.body.classList.add('t1-route-'+route);
    document.querySelectorAll('.t1-nav a').forEach(a=>{
      const active=a.dataset.route===route;
      if(active)a.setAttribute('aria-current','page');else a.removeAttribute('aria-current');
    });
    document.querySelectorAll('.t1-nav a').forEach(a=>a.tabIndex=a.dataset.route===route?0:-1);
    if(write && location.hash!=='#'+route)history.pushState({route},'', '#'+route);
    document.dispatchEvent(new CustomEvent('t1:routechange',{detail:{route}}));
    if(route==='groups'){
      const open=()=>{if($('sectorBtn'))$('sectorBtn').click()};
      window.setTimeout(open,0);
    }
  }
  function applyTheme(theme){
    const value=theme==='light'?'light':'dark';
    document.documentElement.dataset.t1Theme=value;
    try{localStorage.setItem('t1-theme-v1',value)}catch(_){}
    const btn=$('t1ThemeToggle');
    if(btn){btn.textContent=value==='dark'?'Light theme':'Dark theme';btn.setAttribute('aria-pressed',String(value==='dark'))}
  }
  function init(){
    const oldHeader=document.querySelector('body>header');
    if(!oldHeader||oldHeader.dataset.t1Shell==='ready')return;
    oldHeader.dataset.t1Shell='ready';
    oldHeader.classList.add('t1-topbar');
    const mode=$('mode'),sector=$('sectorBtn'),utility=$('utilityMenu'),importBtn=$('importBtn'),search=$('search');
    const brand=document.createElement('div');brand.className='t1-brand';brand.innerHTML='<span class="t1-brand-mark" aria-hidden="true">T1</span><span>Indian Equity Terminal</span>';
    const nav=document.createElement('nav');nav.className='t1-nav';nav.setAttribute('aria-label','Primary navigation');
    nav.innerHTML=ROUTES.map(r=>'<a href="#'+r+'" data-route="'+r+'">'+labels[r]+'</a>').join('');
    const searchSlot=document.createElement('div');searchSlot.className='t1-search-slot';
    const actions=document.createElement('div');actions.className='t1-top-actions';
    const settings=document.createElement('details');settings.className='t1-settings';
    settings.innerHTML='<summary aria-label="Settings">Settings ▾</summary><div class="t1-settings-menu"><div class="t1-settings-label">Workspace tools</div></div>';
    const menu=settings.querySelector('.t1-settings-menu');
    if(utility)menu.appendChild(utility);
    if(sector){sector.textContent='Industry groups';menu.appendChild(sector)}
    if(importBtn)menu.appendChild(importBtn);
    const theme=document.createElement('button');theme.id='t1ThemeToggle';theme.type='button';theme.addEventListener('click',()=>applyTheme(document.documentElement.dataset.t1Theme==='dark'?'light':'dark'));
    if(mode)actions.appendChild(mode);
    actions.appendChild(theme);actions.appendChild(settings);
    if(search)searchSlot.appendChild(search);
    oldHeader.replaceChildren(brand,nav,searchSlot,actions);
    nav.addEventListener('click',e=>{
      const link=e.target.closest('a[data-route]');if(!link)return;
      e.preventDefault();setRoute(link.dataset.route);
    });
    window.addEventListener('popstate',()=>setRoute(routeFromLocation(),{write:false}));
    window.addEventListener('hashchange',()=>setRoute(routeFromLocation(),{write:false}));
    const saved=(()=>{try{return localStorage.getItem('t1-theme-v1')}catch(_){return null}})();
    applyTheme(saved==='light'?'light':'dark');
    setRoute(routeFromLocation(),{write:false});
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init,{once:true});else init();
})();