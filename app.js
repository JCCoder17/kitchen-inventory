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
    const request = indexedDB.open(DB, 2);
    request.onupgradeneeded = event => {
      const database = request.result;
      if (!database.objectStoreNames.contains('items')) database.createObjectStore('items', { keyPath: 'id' });
      if (!database.objectStoreNames.contains('sessions')) database.createObjectStore('sessions', { keyPath: 'id' });
    };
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

function allSessions() {
  return new Promise((resolve, reject) => {
    const request = db.transaction('sessions').objectStore('sessions').getAll();
    request.onsuccess = () => resolve(request.result.sort((a, b) => b.createdAt - a.createdAt));
    request.onerror = () => reject(request.error);
  });
}
function saveSession(session) {
  return new Promise((resolve, reject) => {
    const request = db.transaction('sessions', 'readwrite').objectStore('sessions').put(session);
    request.onsuccess = resolve;
    request.onerror = () => reject(request.error);
  });
}
function formatDate(timestamp) {
  return new Date(timestamp).toLocaleString(undefined, {
    year: 'numeric', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit'
  });
}
async function startNewInventory() {
  const items = await allItems();
  if (!items.length) {
    alert('There are no inventory items to start a new session with yet.');
    return;
  }
  const confirmed = confirm(
    `Save this inventory as a previous session and start a fresh count?\n\n` +
    `${items.length} items and their current stock counts will be saved. ` +
    `All current stock values will then become Uncounted. Item details and photos will stay in place.`
  );
  if (!confirmed) return;

  await new Promise((resolve, reject) => {
    const tx = db.transaction(['items', 'sessions'], 'readwrite');
    const itemStore = tx.objectStore('items');
    const sessionStore = tx.objectStore('sessions');
    const snapshot = {
      id: crypto.randomUUID(),
      createdAt: Date.now(),
      itemCount: items.length,
      items: items
    };
    sessionStore.add(snapshot);
    items.forEach(item => itemStore.put({ ...item, stock: null }));
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('Inventory session was not saved.'));
  });
  await refresh();
  alert('Previous inventory saved. A new uncounted inventory is ready.');
}
async function renderSessions() {
  const sessions = await allSessions();
  $('sessionsList').innerHTML = sessions.length ? sessions.map(session => {
    const counted = session.items.filter(item => item.stock !== null).length;
    return `<article class="session-card">
      <div><strong>${escapeHTML(formatDate(session.createdAt))}</strong>
      <small>${session.itemCount} saved items · ${counted} counted</small></div>
      <button class="secondary restoreSessionBtn" data-id="${escapeHTML(session.id)}" type="button">Restore as current</button>
    </article>`;
  }).join('') : '<div class="empty">No previous inventory sessions yet. Start a new inventory to save the current count here.</div>';
  document.querySelectorAll('.restoreSessionBtn').forEach(button => {
    button.onclick = () => restoreSession(button.dataset.id);
  });
}
async function restoreSession(id) {
  const session = (await allSessions()).find(entry => entry.id === id);
  if (!session) return;
  const current = await allItems();
  const historical = new Map(session.items.map(item => [item.id, item]));
  const confirmed = confirm(
    `Restore stock counts from ${formatDate(session.createdAt)}?\n\n` +
    `This creates a new working count. Previous session history stays unchanged. ` +
    `Current item details, photos, pars, units, and locations are preserved. ` +
    `Items added since that session will be marked Uncounted.`
  );
  if (!confirmed) return;
  await new Promise((resolve, reject) => {
    const tx = db.transaction('items', 'readwrite');
    const store = tx.objectStore('items');
    current.forEach(item => {
      const old = historical.get(item.id);
      store.put({ ...item, stock: old ? old.stock : null });
    });
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('Restore was not completed.'));
  });
  $('sessionsDialog').close();
  await showTab('allItemsView');
  alert('The selected counts are now the current working inventory. The saved previous session was not changed.');
}
async function exportPurchaseList() {
  const items = (await allItems())
    .filter(item => item.stock !== null && need(item) > 0)
    .sort((a, b) => a.name.localeCompare(b.name));
  $('printDate').textContent = new Date().toLocaleDateString();
  $('printPurchaseItems').innerHTML = items.length
    ? items.map(item => `<tr><td>${escapeHTML(item.name)}</td><td>${escapeHTML(zoneName(item.zone))}</td><td>${fmt(need(item))} ${escapeHTML(item.unit)}</td></tr>`).join('')
    : '<tr><td colspan="3">No counted shortages.</td></tr>';
  window.print();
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
$('newInventoryBtn').onclick = startNewInventory;
$('sessionsBtn').onclick = async () => { await renderSessions(); $('sessionsDialog').showModal(); };
$('closeSessions').onclick = () => $('sessionsDialog').close();
$('exportPdfBtn').onclick = exportPurchaseList;

(async () => {
  await openDB();
  buildMap();
  await refresh();
})().catch(error => alert('Could not open local inventory storage: ' + error.message));
