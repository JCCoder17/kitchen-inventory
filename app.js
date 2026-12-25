
const DB='kitchen-inventory-draft1';
let db, currentZone=null, pendingPhoto=null;
const zones=[];

for(let i=1;i<=5;i++)zones.push({id:`freezer-${i}`,name:`Freezer · Shelf ${i}`,group:'Freezer'});

for(let i=1;i<=6;i++)zones.push({id:`fridge-shelf-${i}`,name:`Fridge · Shelf ${i}`,group:'Refrigerator'});

for(const side of ['left','right']) {
  for(let i=1;i<=6;i++) {
    zones.push({
      id:`fridge-${side}-door-${i}`,
      name:`${side==='left'?'Left':'Right'} door · Compartment ${i}`,
      group:'Refrigerator'
    });
  }
}

for(let s=1;s<=5;s++) {
  for(let c=1;c<=4;c++) {
    zones.push({
      id:`pantry-${s}-${c}`,
      name:`Pantry · Shelf ${s}, Section ${c}`,
      group:'Pantry'
    });
  }
}

zones.push({id:'spices',name:'Spice zone',group:'Pantry'});

const $=id=>document.getElementById(id);

function openDB(){
  return new Promise((resolve,reject)=>{
    const req=indexedDB.open(DB,1);

    req.onupgradeneeded=()=>{
      req.result.createObjectStore('items',{keyPath:'id'});
    };

    req.onsuccess=()=>{
      db=req.result;
      resolve();
    };

    req.onerror=()=>reject(req.error);
  });
}

function allItems(){
  return new Promise((resolve,reject)=>{
    const r=db.transaction('items').objectStore('items').getAll();
    r.onsuccess=()=>resolve(r.result);
    r.onerror=()=>reject(r.error);
  });
}

function saveItem(item){
  return new Promise((resolve,reject)=>{
    const r=db.transaction('items','readwrite')
      .objectStore('items').put(item);

    r.onsuccess=resolve;
    r.onerror=()=>reject(r.error);
  });
}

function deleteItem(id){
  return new Promise((resolve,reject)=>{
    const r=db.transaction('items','readwrite')
      .objectStore('items').delete(id);

    r.onsuccess=resolve;
    r.onerror=()=>reject(r.error);
  });
}

function zoneName(id){
  return zones.find(z=>z.id===id)?.name||id;
}

function fmt(n){
  return Number(n).toLocaleString(undefined,{
    maximumFractionDigits:3
  });
}

function need(it){
  return Math.max(
    0,
    Number(it.par)-(it.stock===null?0:Number(it.stock))
  );
}

function status(it){
  return it.stock===null
    ?'Uncounted'
    :Number(it.stock)===0
      ?'Zero stock'
      :'Counted';
}

function zoneButton(z){
  return `<button class="zone" data-zone="${z.id}">
    ${z.name.replace('Freezer · ','')
      .replace('Fridge · ','')
      .replace('Pantry · ','')}
    <small class="zone-status" data-status="${z.id}">No items</small>
  </button>`;
}

function buildMap(){

  $('freezerZones').innerHTML=zones
    .filter(z=>z.id.startsWith('freezer-'))
    .map(zoneButton).join('');

  $('fridgeShelves').innerHTML=zones
    .filter(z=>z.id.startsWith('fridge-shelf'))
    .map(zoneButton).join('');

  $('leftDoor').innerHTML=zones
    .filter(z=>z.id.startsWith('fridge-left'))
    .map(zoneButton).join('');

  $('rightDoor').innerHTML=zones
    .filter(z=>z.id.startsWith('fridge-right'))
    .map(zoneButton).join('');

  let html='';

  for(let s=1;s<=5;s++){
    html+=`<div class="shelf">
      <div class="shelf-label">SHELF ${s}</div>
      <div class="pantry-row">`;

    for(let c=1;c<=4;c++){
      const z=zones.find(x=>x.id===`pantry-${s}-${c}`);
      html+=zoneButton(z);
    }

    html+='</div></div>';
  }

  $('pantryShelves').innerHTML=html;

  document.querySelectorAll('[data-zone]').forEach(b=>{
    b.addEventListener('click',()=>{
      showZone(b.dataset.zone);
    });
  });
}

async function refresh(){

  const items=await allItems();

  $('itemCount').textContent=items.length;

  $('countedCount').textContent=
    items.filter(i=>i.stock!==null).length;

  $('needCount').textContent=
    items.filter(i=>i.stock!==null&&need(i)>0).length;

  for(const z of zones){

    const list=items.filter(i=>i.zone===z.id);

    const el=document.querySelector(
      `[data-status="${z.id}"]`
    );

    if(el){

      el.textContent=list.length
        ?`${list.filter(i=>i.stock!==null).length}/${list.length} counted`
        :'No items';

      const btn=el.closest('button');

      btn.classList.toggle(
        'done',
        list.length>0&&list.every(i=>i.stock!==null)
      );

      btn.classList.toggle(
        'partial',
        list.some(i=>i.stock!==null)&&
        !list.every(i=>i.stock!==null)
      );
    }
  }

  if(currentZone)await renderZone(items);

  await renderOrders(items);
}

async function showZone(id){

  currentZone=id;

  $('mapView').classList.add('hidden');
  $('ordersView').classList.add('hidden');
  $('zoneView').classList.remove('hidden');

  document.querySelectorAll('.tab')
    .forEach(t=>t.classList.remove('active'));

  await refresh();

  $('zoneTitle').textContent=zoneName(id);

  $('zoneSubtitle').textContent=
    'Items assigned to this storage location.';
}

async function renderZone(items){

  const list=items.filter(i=>i.zone===currentZone);

  $('zoneItems').innerHTML=list.length
    ?list.map(i=>`
      <div class="item">

        <img class="thumb"
          src="${i.photo||''}"
          alt=""
          onerror="this.style.visibility='hidden'">

        <div class="item-main">
          <strong>${escapeHTML(i.name)}</strong>

          <small>
            Par: ${fmt(i.par)} ${escapeHTML(i.unit)}
            · Need:
            ${i.stock===null
              ?'—'
              :fmt(need(i))+' '+escapeHTML(i.unit)}
          </small>
        </div>

        <span class="pill ${
          i.stock===null
            ?'uncounted'
            :Number(i.stock)===0
              ?'zero'
              :'counted'
        }">${status(i)}</span>

        <button class="secondary countBtn"
          data-id="${i.id}">Count</button>

        <button class="secondary editBtn"
          data-id="${i.id}">Edit</button>

      </div>
    `).join('')
    :'<div class="empty">No items in this zone yet. Add the first item when you are ready.</div>';

  document.querySelectorAll('.countBtn').forEach(b=>{
    b.onclick=()=>openCount(b.dataset.id);
  });

  document.querySelectorAll('.editBtn').forEach(b=>{
    b.onclick=()=>editItem(b.dataset.id);
  });
}

async function renderOrders(items){

  const list=items.filter(
    i=>i.stock!==null&&need(i)>0
  );

  $('orderItems').innerHTML=list.length
    ?list.map(i=>`
      <div class="order-row">

        <div>
          <b>${escapeHTML(i.name)}</b>
          <div class="note">${escapeHTML(zoneName(i.zone))}</div>
        </div>

        <b>${fmt(need(i))} ${escapeHTML(i.unit)}</b>

      </div>
    `).join('')
    :'<div class="empty">No counted shortages yet. Count items to calculate what needs ordering.</div>';
}

function escapeHTML(s){

  return String(s).replace(/[&<>"']/g, c=>({
    '&':'&amp;',
    '<':'&lt;',
    '>':'&gt;',
    '"':'&quot;',
    "'":'&#39;'
  }[c]));
}

function openAdd(zone=currentZone){

  $('itemForm').reset();

  $('editId').value='';

  pendingPhoto=null;

  $('photoPreview').classList.add('hidden');

  $('dialogTitle').textContent='Add inventory item';

  $('zoneSelect').innerHTML=zones.map(z=>`
    <option value="${z.id}">${escapeHTML(z.name)}</option>
  `).join('');

  if(zone)$('zoneSelect').value=zone;

  $('itemDialog').showModal();
}

async function editItem(id){

  const item=(await allItems()).find(i=>i.id===id);

  if(!item)return;

  openAdd(item.zone);

  $('dialogTitle').textContent='Edit inventory item';

  $('editId').value=id;

  $('itemName').value=item.name;

  $('par').value=item.par;

  $('unit').value=item.unit;

  $('fraction').value=String(item.step);

  $('zoneSelect').value=item.zone;

  pendingPhoto=item.photo||null;

  if(pendingPhoto){
    $('photoPreview').src=pendingPhoto;
    $('photoPreview').classList.remove('hidden');
  }
}

function openCount(id){

  allItems().then(items=>{

    const i=items.find(x=>x.id===id);

    if(!i)return;

    $('countId').value=id;

    $('countTitle').textContent=i.name;

    $('countPar').textContent=
      `Par: ${fmt(i.par)} ${i.unit}`;

    $('stock').value=i.stock===null?'':i.stock;

    $('countDialog').showModal();
  });
}

$('itemForm').onsubmit=async e=>{

  e.preventDefault();

  const items=await allItems();

  const id=$('editId').value||crypto.randomUUID();

  const old=items.find(i=>i.id===id);

  const item={

    id,

    name:$('itemName').value.trim(),

    par:Number($('par').value),

    unit:$('unit').value.trim(),

    step:Number($('fraction').value),

    zone:$('zoneSelect').value,

    photo:pendingPhoto,

    stock:old?old.stock:null
  };

  await saveItem(item);

  $('itemDialog').close();

  await refresh();
};

$('photo').onchange=e=>{

  const f=e.target.files[0];

  if(!f)return;

  const reader=new FileReader();

  reader.onload=()=>{

    pendingPhoto=reader.result;

    $('photoPreview').src=pendingPhoto;

    $('photoPreview').classList.remove('hidden');
  };

  reader.readAsDataURL(f);
};

$('countForm').onsubmit=async e=>{

  e.preventDefault();

  const items=await allItems();

  const i=items.find(x=>x.id===$('countId').value);

  if(i){

    i.stock=Number($('stock').value);

    await saveItem(i);
  }

  $('countDialog').close();

  await refresh();
};

$('clearCount').onclick=async()=>{

  const items=await allItems();

  const i=items.find(x=>x.id===$('countId').value);

  if(i){

    i.stock=null;

    await saveItem(i);
  }

  $('countDialog').close();

  await refresh();
};

$('newItemBtn').onclick=()=>openAdd(null);

$('zoneAddBtn').onclick=()=>openAdd(currentZone);

$('backBtn').onclick=()=>{

  currentZone=null;

  $('zoneView').classList.add('hidden');

  $('mapView').classList.remove('hidden');

  refresh();
};

$('backMap2').onclick=()=>showTab('mapView');

function showTab(id){

  $('mapView').classList.toggle('hidden',id!=='mapView');

  $('zoneView').classList.add('hidden');

  $('ordersView').classList.toggle('hidden',id!=='ordersView');

  currentZone=null;

  document.querySelectorAll('.tab').forEach(t=>{

    t.classList.toggle('active',t.dataset.tab===id);

    t.classList.toggle('secondary',t.dataset.tab!==id);
  });

  refresh();
}

document.querySelectorAll('.tab').forEach(t=>{
  t.onclick=()=>showTab(t.dataset.tab);
});

$('closeDialog').onclick=
$('cancelDialog').onclick=()=>$('itemDialog').close();

$('closeCount').onclick=()=>$('countDialog').close();

$('resetBtn').onclick=async()=>{

  if(!confirm(
    'Delete all locally saved inventory items and photos on this device?'
  ))return;

  const tx=db.transaction('items','readwrite');

  tx.objectStore('items').clear();

  tx.oncomplete=()=>{

    currentZone=null;

    showTab('mapView');
  };
};

(async()=>{

  await openDB();

  buildMap();

  await refresh();

})().catch(e=>{

  alert('Could not open local inventory storage: '+e.message);

});
