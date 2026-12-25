const DB = 'kitchen-inventory-draft1';
let db;
let currentZone = null;
let pendingPhoto = null;
let activeTab = 'mapView';
const zones = [];

// Physical storage locations: 5 freezer + 6 refrigerator + 20 pantry + 1 spice = 32.
for (let i = 1; i <= 5; i++) zones.push({ id: `freezer-${i}`, name: `Freezer · Shelf ${i}`, group: 'Freezer' });
for (let i = 1; i <= 6; i++) zones.push({ id: `fridge-shelf-${i}`, name: `Refrigerator · Shelf ${i}`, group: 'Refrigerator' });
for (let s = 1; s <= 5; s++) for (let c = 1; c <= 4; c++) zones.push({ id: `pantry-${s}-${c}`, name: `Pantry · Shelf ${s}, Section ${c}`, group: 'Pantry' });
zones.push({ id: 'spices', name: 'Spice zone', group: 'Pantry' });

const $ = id => document.getElementById(id);

function openDB() {
  return new Promise((resolve, reject) => {
    // Keep the existing database name and version so locally saved items are preserved.
    const request = indexedDB.open(DB, 1);
    request.onupgradeneeded = () => request.result.createObjectStore('items', { keyPath: 'id' });
    request.onsuccess = () => { db = request.result; resolve(); };
    request.onerror = () => reject(request.error);
  });
}
function allItems() {
  return new Promise((resolve, reject) => {
    const request = db.transaction('items').objectStore('items').getAll();
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
function saveItem(item) {
  return new Promise((resolve, reject) => {
    const request = db.transaction('items', 'readwrite').objectStore('items').put(item);
    request.onsuccess = resolve;
    request.onerror = () => reject(request.error);
  });
}
function zoneName(id) {
  const zone = zones.find(z => z.id === id);
  if (zone) return zone.name;
  // Preserve any legacy item data assigned to removed refrigerator door locations.
  if (String(id || '').startsWith('fridge-')) return 'Location needs updating';
  return id || 'Location not set';
}
function fmt(value) { return Number(value).toLocaleString(undefined, { maximumFractionDigits: 3 }); }
function need(item) { return Math.max(0, Number(item.par) - (item.stock === null ? 0 : Number(item.stock))); }
function status(item) { return item.stock === null ? 'Uncounted' : Number(item.stock) === 0 ? 'Zero stock' : 'Counted'; }
function statusClass(item) { return item.stock === null ? 'uncounted' : Number(item.stock) === 0 ? 'zero' : 'counted'; }
function escapeHTML(value) {
  return String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
}
function zoneButton(zone) {
  const shortName = zone.name.replace('Freezer · ', '').replace('Refrigerator · ', '').replace('Pantry · ', '');
  return `<button class="zone" data-zone="${zone.id}" type="button">${escapeHTML(shortName)}<small class="zone-status" data-status="${zone.id}">No items</small></button>`;
}
function buildMap() {
  $('freezerZones').innerHTML = zones.filter(z => z.id.startsWith('freezer-')).map(zoneButton).join('');
  $('fridgeShelves').innerHTML = zones.filter(z => z.id.startsWith('fridge-shelf-')).map(zoneButton).join('');
  let pantryHTML = '';
  for (let shelf = 1; shelf <= 5; shelf++) {
    pantryHTML += `<div class="shelf"><div class="shelf-label">SHELF ${shelf}</div><div class="pantry-row">`;
    for (let section = 1; section <= 4; section++) {
      const zone = zones.find(z => z.id === `pantry-${shelf}-${section}`);
      pantryHTML += zoneButton(zone);
    }
    pantryHTML += '</div></div>';
  }
  $('pantryShelves').innerHTML = pantryHTML;
  document.querySelectorAll('[data-zone]').forEach(button => button.addEventListener('click', () => showZone(button.dataset.zone)));
  $('zoneCount').textContent = zones.length;
}

async function refresh() {
  const items = await allItems();
  $('itemCount').textContent = items.length;
  $('countedCount').textContent = items.filter(item => item.stock !== null).length;
  $('needCount').textContent = items.filter(item => item.stock !== null && need(item) > 0).length;
  for (const zone of zones) {
    const zoneItems = items.filter(item => item.zone === zone.id);
    const label = document.querySelector(`[data-status="${zone.id}"]`);
    if (!label) continue;
    label.textContent = zoneItems.length ? `${zoneItems.filter(item => item.stock !== null).length}/${zoneItems.length} counted` : 'No items';
    const button = label.closest('button');
    button.classList.toggle('done', zoneItems.length > 0 && zoneItems.every(item => item.stock !== null));
    button.classList.toggle('partial', zoneItems.some(item => item.stock !== null) && !zoneItems.every(item => item.stock !== null));
  }
  if (currentZone) await renderZone(items);
  if (activeTab === 'allItemsView') renderAllItems(items);
  await renderOrders(items);
}

async function showZone(id) {
  currentZone = id;
  activeTab = 'mapView';
  $('mapView').classList.add('hidden');
  $('allItemsView').classList.add('hidden');
  $('ordersView').classList.add('hidden');
  $('zoneView').classList.remove('hidden');
  setActiveTab('mapView');
  $('zoneTitle').textContent = zoneName(id);
  $('zoneSubtitle').textContent = 'Items assigned to this storage location.';
  await refresh();
}
async function renderZone(items) {
  const list = items.filter(item => item.zone === currentZone).sort((a, b) => a.name.localeCompare(b.name));
  $('zoneItems').innerHTML = list.length ? list.map(item => `
    <div class="item">
      ${item.photo ? `<img class="thumb" src="${item.photo}" alt="${escapeHTML(item.name)}">` : '<div class="thumb" aria-hidden="true"></div>'}
      <div class="item-main"><strong>${escapeHTML(item.name)}</strong><small>Par: ${fmt(item.par)} ${escapeHTML(item.unit)} · Need: ${item.stock === null ? '—' : `${fmt(need(item))} ${escapeHTML(item.unit)}`}</small></div>
      <span class="pill ${statusClass(item)}">${status(item)}</span>
      <button class="secondary countBtn" data-id="${escapeHTML(item.id)}" type="button">Count</button>
      <button class="secondary editBtn" data-id="${escapeHTML(item.id)}" type="button">Edit</button>
    </div>`).join('') : '<div class="empty">No items in this zone yet. Add the first item when you are ready.</div>';
  document.querySelectorAll('.countBtn').forEach(button => button.onclick = () => openCount(button.dataset.id));
  document.querySelectorAll('.editBtn').forEach(button => button.onclick = () => editItem(button.dataset.id));
}
function renderAllItems(items) {
  const query = $('itemSearch').value.trim().toLocaleLowerCase();
  const filtered = items
    .filter(item => item.name.toLocaleLowerCase().includes(query))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
  $('searchSummary').textContent = query ? `${filtered.length} matching ${filtered.length === 1 ? 'item' : 'items'}` : `${filtered.length} ${filtered.length === 1 ? 'item' : 'items'} · alphabetical order`;
  $('allItemsList').innerHTML = filtered.length ? filtered.map(item => `
    <article class="directory-item">
      <div class="directory-main">
        ${item.photo ? `<img class="thumb" src="${item.photo}" alt="${escapeHTML(item.name)}">` : '<div class="thumb" aria-hidden="true"></div>'}
        <div class="item-main"><strong>${escapeHTML(item.name)}</strong>
          <small>Stock: ${item.stock === null ? 'Uncounted' : `${fmt(item.stock)} ${escapeHTML(item.unit)}`}</small>
          <small>Par: ${fmt(item.par)} ${escapeHTML(item.unit)}</small>
          <small>Location: ${escapeHTML(zoneName(item.zone))}</small>
          ${item.stock !== null && need(item) > 0 ? `<small class="shortage-text">To buy: ${fmt(need(item))} ${escapeHTML(item.unit)}</small>` : ''}
        </div>
      </div>
      <div class="directory-actions">
        <span class="pill ${statusClass(item)}">${status(item)}</span>
        <button class="secondary locationBtn" data-id="${escapeHTML(item.id)}" type="button">View location</button>
        <button class="secondary countBtn" data-id="${escapeHTML(item.id)}" type="button">Count</button>
        <button class="secondary editBtn" data-id="${escapeHTML(item.id)}" type="button">Edit</button>
      </div>
    </article>`).join('') : '<div class="empty">No matching items. Try another search or add a new item.</div>';
  document.querySelectorAll('#allItemsList .locationBtn').forEach(button => button.onclick = () => openItemLocation(button.dataset.id));
  document.querySelectorAll('#allItemsList .countBtn').forEach(button => button.onclick = () => openCount(button.dataset.id));
  document.querySelectorAll('#allItemsList .editBtn').forEach(button => button.onclick = () => editItem(button.dataset.id));
}
async function openItemLocation(id) {
  const item = (await allItems()).find(entry => entry.id === id);
  if (!item) return;
  if (!zones.some(zone => zone.id === item.zone)) {
    alert('This item has an old or unrecognized location. Choose Edit to assign it to one of the current kitchen zones.');
    return;
  }
  await showZone(item.zone);
}
async function renderOrders(items) {
  const list = items.filter(item => item.stock !== null && need(item) > 0).sort((a, b) => a.name.localeCompare(b.name));
  $('orderItems').innerHTML = list.length ? list.map(item => `
    <div class="order-row"><div><b>${escapeHTML(item.name)}</b><div class="note">${escapeHTML(zoneName(item.zone))}</div></div><b>${fmt(need(item))} ${escapeHTML(item.unit)}</b></div>`).join('') : '<div class="empty">No counted shortages yet. Count items to calculate what needs ordering.</div>';
}

function openAdd(zone = currentZone) {
  $('itemForm').reset();
  $('editId').value = '';
  pendingPhoto = null;
  $('photoPreview').classList.add('hidden');
  $('dialogTitle').textContent = 'Add inventory item';
  $('zoneSelect').innerHTML = zones.map(zone => `<option value="${zone.id}">${escapeHTML(zone.name)}</option>`).join('');
  if (zone) $('zoneSelect').value = zone;
  $('itemDialog').showModal();
}
async function editItem(id) {
  const item = (await allItems()).find(entry => entry.id === id);
  if (!item) return;
  openAdd(item.zone);
  $('dialogTitle').textContent = 'Edit inventory item';
  $('editId').value = id;
  $('itemName').value = item.name;
  $('par').value = item.par;
  $('unit').value = item.unit;
  $('fraction').value = String(item.step);
  if (!zones.some(zone => zone.id === item.zone)) $('zoneSelect').value = zones[0].id;
  else $('zoneSelect').value = item.zone;
  pendingPhoto = item.photo || null;
  if (pendingPhoto) { $('photoPreview').src = pendingPhoto; $('photoPreview').classList.remove('hidden'); }
}
async function openCount(id) {
  const item = (await allItems()).find(entry => entry.id === id);
  if (!item) return;
  $('countId').value = id;
  $('countTitle').textContent = item.name;
  $('countPar').textContent = `Par: ${fmt(item.par)} ${item.unit}`;
  $('stock').value = item.stock === null ? '' : item.stock;
  $('countDialog').showModal();
}

$('itemForm').onsubmit = async event => {
  event.preventDefault();
  const items = await allItems();
  const id = $('editId').value || crypto.randomUUID();
  const old = items.find(item => item.id === id);
  await saveItem({
    id,
    name: $('itemName').value.trim(),
    par: Number($('par').value),
    unit: $('unit').value.trim(),
    step: Number($('fraction').value),
    zone: $('zoneSelect').value,
    photo: pendingPhoto,
    stock: old ? old.stock : null
  });
  $('itemDialog').close();
  await refresh();
};
$('photo').onchange = event => {
  const file = event.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => { pendingPhoto = reader.result; $('photoPreview').src = pendingPhoto; $('photoPreview').classList.remove('hidden'); };
  reader.readAsDataURL(file);
};
$('countForm').onsubmit = async event => {
  event.preventDefault();
  const item = (await allItems()).find(entry => entry.id === $('countId').value);
  if (item) { item.stock = Number($('stock').value); await saveItem(item); }
  $('countDialog').close();
  await refresh();
};
$('clearCount').onclick = async () => {
  const item = (await allItems()).find(entry => entry.id === $('countId').value);
  if (item) { item.stock = null; await saveItem(item); }
  $('countDialog').close();
  await refresh();
};

function setActiveTab(id) {
  document.querySelectorAll('.tab').forEach(button => {
    const active = button.dataset.tab === id;
    button.classList.toggle('active', active);
    button.classList.toggle('secondary', !active);
  });
}
async function showTab(id) {
  activeTab = id;
  currentZone = null;
  $('zoneView').classList.add('hidden');
  $('mapView').classList.toggle('hidden', id !== 'mapView');
  $('allItemsView').classList.toggle('hidden', id !== 'allItemsView');
  $('ordersView').classList.toggle('hidden', id !== 'ordersView');
  setActiveTab(id);
  if (id === 'allItemsView') $('itemSearch').focus({ preventScroll: true });
  await refresh();
}

$('newItemBtn').onclick = () => openAdd(null);
$('allAddBtn').onclick = () => openAdd(null);
$('zoneAddBtn').onclick = () => openAdd(currentZone);
$('backBtn').onclick = () => showTab('mapView');
$('itemSearch').addEventListener('input', async () => renderAllItems(await allItems()));
document.querySelectorAll('.tab').forEach(button => button.onclick = () => showTab(button.dataset.tab));
$('closeDialog').onclick = $('cancelDialog').onclick = () => $('itemDialog').close();
$('closeCount').onclick = () => $('countDialog').close();
$('resetBtn').onclick = async () => {
  if (!confirm('Delete all locally saved inventory items and photos on this device? This cannot be undone.')) return;
  const transaction = db.transaction('items', 'readwrite');
  transaction.objectStore('items').clear();
  transaction.oncomplete = () => showTab('mapView');
};

(async () => {
  await openDB();
  buildMap();
  await refresh();
})().catch(error => alert('Could not open local inventory storage: ' + error.message));
