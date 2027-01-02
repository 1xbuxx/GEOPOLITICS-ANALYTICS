// Live-derived panels: no December snapshot values. Recomputes from verified wire every 60s.
(()=>{const esc=s=>String(s??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const regions=[['Nigeria',/nigeria|abuja|lagos/i],['Sahel',/sahel|mali|niger|burkina/i],['Middle East',/israel|gaza|iran|lebanon|syria/i],['Sudan',/sudan|khartoum/i],['Ukraine',/ukraine|kyiv|russia/i],['Global',/.*/]];
async function refresh(){try{const r=await fetch('/api/live/news');const d=await r.json();const items=(d.items||[]).filter(i=>i.data_state==='live_feed');if(!items.length)return;
const counts=regions.map(([label,re])=>[label,items.filter(i=>re.test(i.title+' '+i.summary)).length]);const max=Math.max(1,...counts.map(c=>c[1]));
const el=document.getElementById('analyst-scores');if(el)el.innerHTML=counts.map(([l,n])=>`<div class="hr"><span class="hl">${esc(l)}</span><div class="hbw"><div class="hb" style="width:${Math.round(n/max*100)}%"></div></div><span class="hpct">${n}</span></div>`).join('');
const tolls=document.getElementById('tolls-list');if(tolls)tolls.innerHTML=items.slice(0,6).map(i=>`<div class="crow"><span>◉</span><span class="cn">${esc(i.source_name)}</span><span class="cv">${esc((i.pub_date||'').slice(11,16))}Z</span></div><div style="font-size:9px;opacity:.8">${esc(i.title)}</div>`).join('');
const tag=document.getElementById('snapshot-tag');if(tag)tag.textContent='LIVE · '+new Date().toISOString().slice(11,16)+'Z · '+items.length+' verified headlines';
}catch(e){}}
refresh();setInterval(refresh,60000);})();
