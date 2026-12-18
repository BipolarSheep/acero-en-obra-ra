// Acero en obra · RA — visor del acero del modelo Revit en realidad aumentada (WebXR) y en 3D.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const $ = (id) => document.getElementById(id);
const V3 = THREE.Vector3;

// ---------- grupos y colores ----------
const GRUPOS = {
  zapata_inf_x:   { n: 'Zapata · parrilla inferior (dir. X)', c: '#3b5bdb' },
  zapata_inf_y:   { n: 'Zapata · parrilla inferior (dir. Y)', c: '#e03131' },
  zapata_sup_x:   { n: 'Zapata · parrilla superior (dir. X)', c: '#9c36b5' },
  zapata_sup_y:   { n: 'Zapata · parrilla superior (dir. Y)', c: '#f08c00' },
  columna_long:   { n: 'Columna · longitudinal',              c: '#ff3b30' },
  columna_estribo:{ n: 'Columna · estribos',                  c: '#ffd60a' },
  columna_grapa:  { n: 'Columna · grapas',                    c: '#ff9f0a' },
  viga_long:      { n: 'Viga · longitudinal',                 c: '#c77dff' },
  viga_estribo:   { n: 'Viga · estribos',                     c: '#22d3ee' },
  viga_grapa:     { n: 'Viga · grapas',                       c: '#2dd4bf' },
};
const DIAM = { '1/4"': '#94d82d', '3/8"': '#22d3ee', '1/2"': '#a3e635', '5/8"': '#c084fc', '3/4"': '#facc15', '1"': '#ef4444' };
const CONC = {
  zapata:  { n: 'Zapata', c: '#c9c2b6', on: true },
  columna: { n: 'Columna', c: '#c9c2b6', on: true },
  viga:    { n: 'Viga de cimentación', c: '#c9c2b6', on: true },
  solado:  { n: 'Solado', c: '#7d756a', on: true },
  losa:    { n: 'Losa de fondo', c: '#b0a99d', on: false },
  otro:    { n: 'Otros', c: '#b0a99d', on: false },
};

// Revit (x, y, z-arriba) -> three (x, z, -y)
const toThree = (p) => new V3(p[0], p[2], -p[1]);

// ---------- escena ----------
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.xr.enabled = true;
document.body.prepend(renderer.domElement);

const scene = new THREE.Scene();
const FONDO = new THREE.Color('#1b1f24');
scene.background = FONDO;
const camera = new THREE.PerspectiveCamera(55, innerWidth / innerHeight, 0.01, 200);
camera.position.set(6, 4.5, 7).multiplyScalar(innerWidth < innerHeight ? 1.9 : 1); // en vertical, más lejos
const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(0, 0.8, 0);
controls.update();

scene.add(new THREE.HemisphereLight(0xffffff, 0x555555, 2.2));
const sol = new THREE.DirectionalLight(0xffffff, 1.6);
sol.position.set(4, 8, 3);
scene.add(sol);
const grid = new THREE.GridHelper(14, 14, 0x555b63, 0x33383f);
scene.add(grid);

const anchorGroup = new THREE.Group();   // sigue al ancla de RA (identidad fuera de RA)
anchorGroup.matrixAutoUpdate = false;
scene.add(anchorGroup);
const modelRoot = new THREE.Group();
anchorGroup.add(modelRoot);

// ---------- estado ----------
let MODELO = null;
const acero = {};      // grupo -> { mesh, bars:[{b, triStart}], visible }
const concreto = {};   // kind -> { mesh, visible }
let barsData = [];     // { b, pts (three local), g }
let grosor = 1.6;
let modoColor = 'grupo';
let escala = 1;
let modoTocar = false;
let seleccion = null;
let refsGroup = null;
const matConc = new THREE.MeshStandardMaterial({ color: 0xc9c2b6, transparent: true, opacity: 0.2, depthWrite: false, roughness: 0.9, side: THREE.DoubleSide });
const matSolado = new THREE.MeshStandardMaterial({ color: 0x7d756a, transparent: true, opacity: 0.5, depthWrite: false, roughness: 1, side: THREE.DoubleSide });
const matAcero = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.45, metalness: 0.15 });
const matSel = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xffffff, emissiveIntensity: 0.8 });

function estado(t) { $('estado').textContent = t || ''; }
$('estado').onclick = () => estado('');   // tocar el mensaje lo cierra

// ---------- tubos ----------
function tubo(pts, r, radial, out) {
  const n = pts.length;
  const T = [];
  for (let i = 0; i < n; i++) {
    let t;
    if (i === 0) t = pts[1].clone().sub(pts[0]);
    else if (i === n - 1) t = pts[n - 1].clone().sub(pts[n - 2]);
    else {
      const a = pts[i].clone().sub(pts[i - 1]).normalize();
      const b = pts[i + 1].clone().sub(pts[i]).normalize();
      t = a.add(b);
      if (t.lengthSq() < 1e-10) t = b;
    }
    T.push(t.normalize());
  }
  let N = Math.abs(T[0].y) < 0.9 ? new V3(0, 1, 0) : new V3(1, 0, 0);
  N.sub(T[0].clone().multiplyScalar(N.dot(T[0]))).normalize();
  const base = out.pos.length / 3;
  const q = new THREE.Quaternion();
  const B = new V3(), dir = new V3();
  for (let i = 0; i < n; i++) {
    if (i > 0) {
      q.setFromUnitVectors(T[i - 1], T[i]);
      N.applyQuaternion(q);
      N.sub(T[i].clone().multiplyScalar(N.dot(T[i]))).normalize();
    }
    B.crossVectors(T[i], N);
    for (let j = 0; j < radial; j++) {
      const a = (j / radial) * Math.PI * 2;
      dir.copy(N).multiplyScalar(Math.cos(a)).addScaledVector(B, Math.sin(a));
      out.pos.push(pts[i].x + dir.x * r, pts[i].y + dir.y * r, pts[i].z + dir.z * r);
      out.nor.push(dir.x, dir.y, dir.z);
    }
  }
  for (let i = 0; i < n - 1; i++) {
    for (let j = 0; j < radial; j++) {
      const a = base + i * radial + j, b = base + i * radial + ((j + 1) % radial);
      const c = base + (i + 1) * radial + j, d = base + (i + 1) * radial + ((j + 1) % radial);
      out.idx.push(a, b, c, b, d, c);
    }
  }
}

function colorBarra(b) {
  return new THREE.Color(modoColor === 'diam' ? (DIAM[b.db] || '#dddddd') : (GRUPOS[b.g]?.c || '#dddddd'));
}

function construirAcero() {
  for (const k in acero) { modelRoot.remove(acero[k].mesh); acero[k].mesh.geometry.dispose(); }
  const prev = Object.fromEntries(Object.entries(acero).map(([k, v]) => [k, v.visible]));
  for (const k in acero) delete acero[k];
  const porGrupo = {};
  for (const bd of barsData) (porGrupo[bd.g] ||= []).push(bd);
  for (const [g, lista] of Object.entries(porGrupo)) {
    const out = { pos: [], nor: [], idx: [], col: [] };
    const bars = [];
    for (const bd of lista) {
      const v0 = out.pos.length / 3;
      bars.push({ bd, triStart: out.idx.length / 3 });
      tubo(bd.pts, (bd.b.d / 2000) * grosor, 8, out);
      const c = colorBarra(bd.b);
      for (let i = v0; i < out.pos.length / 3; i++) out.col.push(c.r, c.g, c.b);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(out.pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(out.nor, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(out.col, 3));
    geo.setIndex(out.idx);
    const mesh = new THREE.Mesh(geo, matAcero);
    mesh.renderOrder = 1;
    const visible = prev[g] ?? true;
    mesh.visible = visible;
    modelRoot.add(mesh);
    acero[g] = { mesh, bars, visible };
  }
}

function recolorear() {
  for (const g in acero) {
    const { mesh, bars } = acero[g];
    const col = mesh.geometry.getAttribute('color');
    const nTri = mesh.geometry.index.count / 3;
    for (let i = 0; i < bars.length; i++) {
      const c = colorBarra(bars[i].bd.b);
      const t0 = bars[i].triStart, t1 = i + 1 < bars.length ? bars[i + 1].triStart : nTri;
      // vértices del tubo i: los índices de sus triángulos cubren su rango
      const idx = mesh.geometry.index.array;
      let vmin = Infinity, vmax = -1;
      for (let t = t0 * 3; t < t1 * 3; t++) { vmin = Math.min(vmin, idx[t]); vmax = Math.max(vmax, idx[t]); }
      for (let v = vmin; v <= vmax; v++) col.setXYZ(v, c.r, c.g, c.b);
    }
    col.needsUpdate = true;
  }
}

function construirConcreto() {
  const porKind = {};
  for (const c of MODELO.concreto) (porKind[c.kind] ||= []).push(c);
  for (const [kind, lista] of Object.entries(porKind)) {
    const pos = [], idx = [];
    for (const c of lista) {
      const base = pos.length / 3;
      for (const v of c.v) { const p = toThree(v); pos.push(p.x, p.y, p.z); }
      for (const f of c.f) idx.push(base + f[0], base + f[1], base + f[2]);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, kind === 'solado' ? matSolado : matConc);
    mesh.renderOrder = 2;
    const on = (CONC[kind] || CONC.otro).on;
    mesh.visible = on;
    modelRoot.add(mesh);
    concreto[kind] = { mesh, visible: on, n: lista.length, marcas: lista.map((c) => c.marca) };
  }
}

function etiqueta(texto, ancho = 1) {
  // ancho=1: círculo con un número; ancho>1: rótulo rectangular (p. ej. medidas)
  const cv = document.createElement('canvas');
  cv.width = 128 * ancho; cv.height = 128;
  const x = cv.getContext('2d');
  x.fillStyle = '#ffd60a';
  if (ancho === 1) { x.beginPath(); x.arc(64, 64, 58, 0, Math.PI * 2); x.fill(); }
  else { x.beginPath(); x.roundRect(4, 14, cv.width - 8, 100, 24); x.fill(); }
  x.fillStyle = '#111'; x.font = `bold ${ancho === 1 ? 76 : 64}px system-ui, sans-serif`; x.textAlign = 'center'; x.textBaseline = 'middle';
  x.fillText(texto, cv.width / 2, 70);
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(cv), depthTest: false }));
  sp.renderOrder = 5;
  sp.userData.ancho = ancho;
  return sp;
}

function construirRefs() {
  refsGroup = new THREE.Group();
  for (const r of MODELO.refs) {
    const p = toThree(r.p);
    const bola = new THREE.Mesh(new THREE.SphereGeometry(0.04, 16, 12), new THREE.MeshBasicMaterial({ color: 0xffd60a }));
    bola.position.copy(p);
    const sp = etiqueta(r.n);
    sp.position.copy(p).add(new V3(0, 0.3, 0));
    sp.scale.setScalar(0.28);
    refsGroup.add(bola, sp);
  }
  modelRoot.add(refsGroup);
}

// ---------- panel de capas ----------
function panelCapas() {
  const la = $('listaAcero'); la.innerHTML = '';
  for (const g of Object.keys(GRUPOS)) {
    if (!acero[g]) continue;
    const row = document.createElement('label'); row.className = 'capa';
    row.innerHTML = `<input type="checkbox" ${acero[g].visible ? 'checked' : ''}><span class="sw" style="background:${GRUPOS[g].c}"></span>${GRUPOS[g].n}<span class="n">${acero[g].bars.length}</span>`;
    row.querySelector('input').onchange = (e) => { acero[g].visible = acero[g].mesh.visible = e.target.checked; };
    la.appendChild(row);
  }
  const usados = [...new Set(barsData.map((b) => b.b.db))];
  const ley = document.createElement('div'); ley.className = 'mut'; ley.style.margin = '4px 0';
  ley.innerHTML = 'Diámetros: ' + usados.map((d) => `<span class="chip" style="background:${DIAM[d] || '#ddd'}">${d}</span>`).join(' ');
  la.appendChild(ley);
  const lc = $('listaConcreto'); lc.innerHTML = '';
  for (const k of Object.keys(CONC)) {
    if (!concreto[k]) continue;
    const row = document.createElement('label'); row.className = 'capa';
    row.innerHTML = `<input type="checkbox" ${concreto[k].visible ? 'checked' : ''}><span class="sw" style="background:${CONC[k].c}"></span>${CONC[k].n}<span class="n">${concreto[k].marcas.join(', ')}</span>`;
    row.querySelector('input').onchange = (e) => { concreto[k].visible = concreto[k].mesh.visible = e.target.checked; };
    lc.appendChild(row);
  }
}

// ---------- selección de barra ----------
const _ray = new THREE.Ray();
function distRaySeg(ray, a, b) {
  // distancia mínima entre el rayo y el segmento ab; devuelve [dist, tRay]
  const u = ray.direction, v = b.clone().sub(a), w = ray.origin.clone().sub(a);
  const A = u.dot(u), Bv = u.dot(v), C = v.dot(v), D = u.dot(w), E = v.dot(w);
  const den = A * C - Bv * Bv;
  let s, t;
  if (den < 1e-12) { s = 0; t = C > 0 ? E / C : 0; }
  else { s = (Bv * E - C * D) / den; t = (A * E - Bv * D) / den; }
  t = Math.max(0, Math.min(1, t));
  s = Math.max(0, u.dot(a.clone().addScaledVector(v, t).sub(ray.origin)) / A);
  const p = ray.origin.clone().addScaledVector(u, s), q = a.clone().addScaledVector(v, t);
  return [p.distanceTo(q), s];
}

function elegirBarra(rayWorld, umbralMundo) {
  modelRoot.updateMatrixWorld();
  const inv = modelRoot.matrixWorld.clone().invert();
  _ray.copy(rayWorld).applyMatrix4(inv);
  _ray.direction.normalize();
  const umbral = umbralMundo / escala;
  let mejor = null, md = Infinity;
  for (const g in acero) {
    if (!acero[g].visible) continue;
    for (const { bd } of acero[g].bars) {
      for (let i = 0; i < bd.pts.length - 1; i++) {
        const [d, s] = distRaySeg(_ray, bd.pts[i], bd.pts[i + 1]);
        const score = d + s * 0.002; // ligera preferencia por lo cercano
        if (d < umbral && score < md) { md = score; mejor = bd; }
      }
    }
  }
  mostrarSeleccion(mejor);
}

function mostrarSeleccion(bd) {
  if (seleccion) { modelRoot.remove(seleccion); seleccion.geometry.dispose(); seleccion = null; }
  if (!bd) { $('info').hidden = true; return; }
  const out = { pos: [], nor: [], idx: [] };
  tubo(bd.pts, (bd.b.d / 2000) * grosor * 1.6, 10, out);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(out.pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(out.nor, 3));
  geo.setIndex(out.idx);
  seleccion = new THREE.Mesh(geo, matSel);
  seleccion.renderOrder = 3;
  modelRoot.add(seleccion);
  let largo = 0;
  for (let i = 0; i < bd.pts.length - 1; i++) largo += bd.pts[i].distanceTo(bd.pts[i + 1]);
  const b = bd.b;
  const filas = [
    ['Diámetro', `<span class="chip" style="background:${DIAM[b.db] || '#ddd'}">Ø ${b.db}</span>`],
    ['Grupo', GRUPOS[b.g]?.n || b.g],
    ['Código', b.c || '—'],
    ['Elemento', b.h || '—'],
    ['Forma Revit', b.f || '—'],
    ['Largo visible', `${largo.toFixed(2)} m`],
    ['Id Revit', `${b.s} · barra ${b.k + 1}`],
  ];
  $('infoTabla').innerHTML = filas.map(([k, v]) => `<tr><td>${k}</td><td>${v}</td></tr>`).join('');
  $('info').hidden = false;
}
$('cerrarInfo').onclick = () => mostrarSeleccion(null);

// clic en escritorio / vista 3D
let down = null;
renderer.domElement.addEventListener('pointerdown', (e) => { down = [e.clientX, e.clientY]; });
renderer.domElement.addEventListener('pointerup', (e) => {
  if (!down || renderer.xr.isPresenting) return;
  const mov = Math.hypot(e.clientX - down[0], e.clientY - down[1]);
  down = null;
  if (mov > 6 || !modoTocar) return;
  const ndc = new THREE.Vector2((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
  const rc = new THREE.Raycaster();
  rc.setFromCamera(ndc, camera);
  const dist = camera.position.distanceTo(controls.target);
  elegirBarra(rc.ray, Math.max(0.02, dist * 0.012));
});

// ---------- carga ----------
async function leerModelo(nombre) {
  // Publicado: modelos/<nombre>.bin cifrado (AES-GCM, gzip); la clave viene en el enlace tras '#k='.
  // Local: modelos/<nombre>.json sin cifrar.
  const k = new URLSearchParams(location.hash.slice(1)).get('k');
  if (k) {
    const r = await fetch(`modelos/${nombre}.bin`);
    if (!r.ok) throw new Error(`no existe el modelo ${nombre}`);
    const buf = new Uint8Array(await r.arrayBuffer());
    const kb = Uint8Array.from(atob(k.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - k.length % 4) % 4)), (c) => c.charCodeAt(0));
    const key = await crypto.subtle.importKey('raw', kb, 'AES-GCM', false, ['decrypt']);
    let plano;
    try { plano = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: buf.slice(0, 12) }, key, buf.slice(12)); }
    catch { throw new Error('la clave del enlace no es correcta'); }
    const txt = await new Response(new Blob([plano]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
    return JSON.parse(txt);
  }
  const r = await fetch(`modelos/${nombre}.json`);
  if (!r.ok) throw new Error('abre la app con el enlace completo (incluye la clave después de #)');
  return r.json();
}

async function cargar(nombre) {
  estado('Cargando modelo…');
  MODELO = await leerModelo(nombre);
  $('nombreModelo').textContent = `${MODELO.proyecto} · ${MODELO.nombre}`;
  barsData = MODELO.barras.map((b) => ({ b, g: b.g, pts: b.p.map(toThree) }));
  construirConcreto();
  construirAcero();
  construirRefs();
  panelCapas();
  const sel = (id) => { const s = $(id); s.innerHTML = MODELO.refs.map((r) => `<option value="${r.n}">${r.n}</option>`).join(''); };
  sel('refA'); sel('refB'); $('refB').value = '2';
  const z = MODELO.zapata;
  estado(`${MODELO.barras.length} barras · zapata ${z.lx.toFixed(2)} × ${z.ly.toFixed(2)} × ${z.h.toFixed(2)} m. Origen: centro de la zapata, a nivel de su fondo.`);
  setTimeout(() => estado(''), 6000);
}

// ---------- controles de UI ----------
const paneles = ['panelCapas', 'panelAlinear', 'panelAjuste', 'panelMedir'];
function togglePanel(id, forzar) {
  for (const p of paneles) if (p !== id) $(p).hidden = true;
  $(id).hidden = forzar === undefined ? !$(id).hidden : !forzar;
}
$('btnCapas').onclick = $('btnCapas2').onclick = () => togglePanel('panelCapas');
function ocultarPaneles() { for (const p of paneles) $(p).hidden = true; }
for (const b of document.querySelectorAll('.ocultar')) b.onclick = ocultarPaneles;
// minimizar toda la barra a un botón flotante, para ver la RA a pantalla completa
function minimizarBarra(v) {
  $('barra').hidden = v;
  $('btnMenu').hidden = !v;
}
for (const b of document.querySelectorAll('.btnMin')) b.onclick = () => minimizarBarra(true);
$('btnMenu').onclick = () => minimizarBarra(false);
$('btnAjuste').onclick = () => togglePanel('panelAjuste');
function setTocar(v) {
  modoTocar = v;
  $('btnInfo').classList.toggle('on', v); $('btnInfo2').classList.toggle('on', v);
  if (v) estado(renderer.xr.isPresenting ? 'Apunta el centro de la pantalla a una barra y toca.' : 'Toca una barra para ver sus datos.');
  else { estado(''); mostrarSeleccion(null); }
}
$('btnInfo').onclick = () => setTocar(!modoTocar);
$('btnInfo2').onclick = () => { setTocar(!modoTocar); if (modoTocar) setModoRA('tocar'); else setModoRA('listo'); };
$('modoColor').onchange = (e) => { modoColor = e.target.value; recolorear(); };
$('opacidad').oninput = (e) => { const o = +e.target.value; matConc.opacity = o; matSolado.opacity = Math.min(1, o + 0.3); matConc.visible = o > 0.001; };
$('grosor').onchange = (e) => { grosor = +e.target.value; construirAcero(); recolorear(); mostrarSeleccion(null); };
$('btnRefs').onclick = (e) => { refsGroup.visible = !refsGroup.visible; e.target.classList.toggle('on', refsGroup.visible); };
const ESCALAS = [1, 2, 5, 10, 20, 25, 50];
for (const s of document.querySelectorAll('select.escala')) {
  s.innerHTML = ESCALAS.map((n) => `<option value="${n}">Escala 1:${n}</option>`).join('');
  s.onchange = (e) => setEscala(1 / +e.target.value);
}
function setEscala(v) {
  // escala alrededor del origen del modelo (centro de la zapata, a nivel de su fondo): no se mueve de donde se colocó
  escala = v;
  modelRoot.scale.setScalar(escala);
  for (const s of document.querySelectorAll('select.escala')) s.value = String(Math.round(1 / v));
  if (renderer.xr.isPresenting) {
    const z = MODELO.zapata;
    estado(`Escala 1:${Math.round(1 / v)} — la zapata se ve de ${(z.lx * v * 100).toFixed(0)} × ${(z.ly * v * 100).toFixed(0)} cm.`);
  }
}

for (const b of document.querySelectorAll('[data-rot]')) b.onclick = () => {
  const q = new THREE.Quaternion().setFromAxisAngle(new V3(0, 1, 0), (-b.dataset.rot * Math.PI) / 180);
  modelRoot.quaternion.premultiply(q);
};
for (const b of document.querySelectorAll('[data-mov]')) b.onclick = () => {
  const paso = +$('paso').value, m = b.dataset.mov, s = m[1] === '+' ? 1 : -1;
  // X e Y son los ejes del plano de Revit (Y de Revit = -Z de three)
  if (m[0] === 'x') modelRoot.translateX(s * paso);
  if (m[0] === 'y') modelRoot.translateZ(-s * paso);
  if (m[0] === 'z') modelRoot.position.y += s * paso;
};

// ---------- realidad aumentada ----------
let xrSession = null, refSpace = null, hitSource = null, ultimoHit = null;
let modoRA = 'colocar';          // colocar | alinear | tocar | listo
let tapPendiente = false;
let ancla = null, anclaNueva = false;
let alPts = [];                  // puntos tocados en alineación (mundo)
const reticula = new THREE.Mesh(new THREE.RingGeometry(0.07, 0.09, 40).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xffd60a }));
reticula.matrixAutoUpdate = false; reticula.visible = false;
scene.add(reticula);
const marcas = new THREE.Group(); scene.add(marcas);

function setModoRA(m) {
  modoRA = m;
  $('btnColocar').classList.toggle('on', m === 'colocar');
  $('btnAlinear').classList.toggle('on', m === 'alinear');
  $('btnMedir').classList.toggle('on', m === 'medir');
  if (m !== 'tocar' && modoTocar) { modoTocar = false; $('btnInfo').classList.remove('on'); $('btnInfo2').classList.remove('on'); }
  $('mira').hidden = m !== 'tocar';
  if (m === 'alinear') togglePanel('panelAlinear', true);
  else if (m === 'medir') togglePanel('panelMedir', true);
  else { $('panelAlinear').hidden = true; $('panelMedir').hidden = true; }
  if (m === 'medir') { medPend = null; estado('Medir: apunta el círculo al primer punto y toca.'); }
  if (m === 'colocar') estado('Mueve el celular despacio hasta ver el círculo amarillo en el piso. Toca para colocar la zapata (su centro va en el círculo).');
  if (m === 'alinear') { alPts = []; marcas.clear(); estado(`Apunta el círculo a la esquina ${$('refA').value} en el terreno y toca.`); }
  if (m === 'listo') estado('');
}
$('btnColocar').onclick = () => setModoRA('colocar');
$('btnAlinear').onclick = () => setModoRA('alinear');
$('btnReiniciarAl').onclick = () => setModoRA('alinear');
$('btnMedir').onclick = () => setModoRA(modoRA === 'medir' ? 'listo' : 'medir');
$('btnBorrarMedidas').onclick = () => { medidas.clear(); medPend = null; estado('Medir: apunta el círculo al primer punto y toca.'); };

// ---------- medir (en el espacio real de la RA, siempre en metros reales) ----------
const medidas = new THREE.Group(); scene.add(medidas);
let medPend = null;
function puntoMedida(p, color) {
  const m = new THREE.Mesh(new THREE.SphereGeometry(0.012, 16, 12), new THREE.MeshBasicMaterial({ color, depthTest: false }));
  m.position.copy(p); m.renderOrder = 6; medidas.add(m);
}
function medir(p) {
  if (!medPend) { medPend = p.clone(); puntoMedida(p, 0x2f7dff); estado('Ahora apunta al segundo punto y toca.'); return; }
  const a = medPend, b = p.clone();
  medPend = null;
  puntoMedida(b, 0x40c057);
  const geo = new THREE.BufferGeometry().setFromPoints([a, b]);
  const linea = new THREE.Line(geo, new THREE.LineBasicMaterial({ color: 0xffd60a, depthTest: false }));
  linea.renderOrder = 6; medidas.add(linea);
  const d = a.distanceTo(b);
  const txt = d < 1 ? `${(d * 100).toFixed(1)} cm` : `${d.toFixed(2)} m`;
  const sp = etiqueta(txt, 3);
  sp.position.copy(a).lerp(b, 0.5).add(new V3(0, 0.06, 0));
  sp.scale.set(0.24, 0.08, 1);
  medidas.add(sp);
  estado(`Medida: ${txt}. Toca otro punto para medir de nuevo.`);
}
$('btnSalir').onclick = () => xrSession && xrSession.end();

async function puedeRA() {
  if (!window.isSecureContext) return 'La RA necesita abrir la app por HTTPS.';
  if (!navigator.xr) return 'Este navegador no tiene WebXR. Usa Chrome en Android con "Servicios de Google Play para RA".';
  try { if (!(await navigator.xr.isSessionSupported('immersive-ar'))) return 'Este equipo no ofrece RA en el navegador (falta "Servicios de Google Play para RA").'; }
  catch (e) { return 'No se pudo consultar la RA: ' + e.message; }
  return null;
}

$('btnRA').onclick = async () => {
  const err = await puedeRA();
  if (err) { estado(err); return; }
  try {
    xrSession = await navigator.xr.requestSession('immersive-ar', {
      requiredFeatures: ['hit-test'],
      optionalFeatures: ['dom-overlay', 'anchors', 'local-floor'],
      domOverlay: { root: $('ui') },
    });
  } catch (e) { estado('No se pudo iniciar la RA: ' + e.message); return; }
  renderer.xr.setReferenceSpaceType('local');
  await renderer.xr.setSession(xrSession);
  refSpace = renderer.xr.getReferenceSpace();
  const viewer = await xrSession.requestReferenceSpace('viewer');
  hitSource = await xrSession.requestHitTestSource({ space: viewer });
  scene.background = null; grid.visible = false;
  modelRoot.visible = false;
  modelRoot.position.set(0, 0, 0); modelRoot.quaternion.identity(); modelRoot.scale.setScalar(escala);
  anchorGroup.matrix.identity(); ancla = null;
  $('filaInicio').hidden = true; $('filaRA').hidden = false;
  xrSession.addEventListener('select', () => { tapPendiente = true; });
  xrSession.addEventListener('end', () => {
    xrSession = null; hitSource = null; ultimoHit = null; ancla = null;
    scene.background = FONDO; grid.visible = true; reticula.visible = false; marcas.clear(); medidas.clear(); medPend = null; $('mira').hidden = true;
    modoRA = 'colocar'; modoTocar = false; $('btnInfo').classList.remove('on'); $('btnInfo2').classList.remove('on');
    anchorGroup.matrix.identity(); modelRoot.position.set(0, 0, 0); modelRoot.quaternion.identity(); modelRoot.visible = true;
    $('filaInicio').hidden = false; $('filaRA').hidden = true; for (const p of paneles) $(p).hidden = true; minimizarBarra(false);
    estado('');
  });
  setModoRA('colocar');
};
// que los toques sobre los botones no cuenten como toque en la escena
$('ui').addEventListener('beforexrselect', (e) => { if (e.target.closest('#barra, #info, #estado, #top, #btnMenu')) e.preventDefault(); });

function ponerModeloEnMundo(W, frame) {
  // W: matriz deseada del modelo en el espacio 'local'. Se expresa relativa al ancla (si hay).
  anchorGroup.updateMatrixWorld(true);
  const L = anchorGroup.matrixWorld.clone().invert().multiply(W);
  L.decompose(modelRoot.position, modelRoot.quaternion, modelRoot.scale);
  modelRoot.visible = true;
  if (ultimoHit && ultimoHit.createAnchor) {
    ultimoHit.createAnchor().then((a) => {
      if (ancla && ancla.delete) ancla.delete();
      ancla = a; anclaNueva = true;
    }).catch(() => {});
  }
}

function yawHaciaCamara(p) {
  const cam = renderer.xr.getCamera();
  const c = new V3().setFromMatrixPosition(cam.matrixWorld);
  return Math.atan2(c.x - p.x, c.z - p.z);
}

function alTocar(frame) {
  const camXR = renderer.xr.getCamera();
  if (modoRA === 'tocar') {
    const o = new V3().setFromMatrixPosition(camXR.matrixWorld);
    const d = new V3(0, 0, -1).transformDirection(camXR.matrixWorld);
    elegirBarra(new THREE.Ray(o, d), 0.03 + 0.01 * o.distanceTo(modelRoot.getWorldPosition(new V3())));
    return;
  }
  if (!reticula.visible) { estado('Aún no veo el piso: mueve el celular despacio apuntando al suelo.'); return; }
  const p = new V3().setFromMatrixPosition(reticula.matrix);
  if (modoRA === 'medir') { medir(p); return; }
  if (modoRA === 'colocar') {
    const W = new THREE.Matrix4().compose(p, new THREE.Quaternion().setFromAxisAngle(new V3(0, 1, 0), yawHaciaCamara(p)), new V3(escala, escala, escala));
    ponerModeloEnMundo(W, frame);
    setModoRA('listo');
    estado('Zapata colocada. Usa "Ajustar" para girarla o moverla, o "Alinear 2 puntos" para calzarla con el trazo.');
    setTimeout(() => modoRA === 'listo' && estado(''), 7000);
  } else if (modoRA === 'alinear') {
    alPts.push(p.clone());
    const m = new THREE.Mesh(new THREE.SphereGeometry(0.03, 16, 12), new THREE.MeshBasicMaterial({ color: alPts.length === 1 ? 0x2f7dff : 0x40c057 }));
    m.position.copy(p); marcas.add(m);
    if (alPts.length === 1) { estado(`Bien. Ahora apunta a la esquina ${$('refB').value} y toca.`); return; }
    const ra = MODELO.refs.find((r) => r.n === $('refA').value), rb = MODELO.refs.find((r) => r.n === $('refB').value);
    const a = toThree(ra.p).multiplyScalar(escala), b = toThree(rb.p).multiplyScalar(escala);
    const [A, B] = alPts;
    const vm = b.clone().sub(a).setY(0).normalize(), vr = B.clone().sub(A).setY(0).normalize();
    let q;
    if (vm.dot(vr) < -0.9999) q = new THREE.Quaternion().setFromAxisAngle(new V3(0, 1, 0), Math.PI);
    else q = new THREE.Quaternion().setFromUnitVectors(vm, vr);
    const pos = A.clone().sub(a.clone().applyQuaternion(q));
    pos.y = (A.y + B.y) / 2;
    ponerModeloEnMundo(new THREE.Matrix4().compose(pos, q, new V3(escala, escala, escala)), frame);
    const dReal = A.distanceTo(B), dMod = a.distanceTo(b);
    setModoRA('listo');
    estado(`Alineado. Distancia medida ${dReal.toFixed(2)} m · en el modelo ${dMod.toFixed(2)} m (dif. ${((dReal - dMod) * 100).toFixed(0)} cm).`);
  }
}

renderer.setAnimationLoop((t, frame) => {
  if (frame && hitSource) {
    const hits = frame.getHitTestResults(hitSource);
    if (hits.length) {
      ultimoHit = hits[0];
      const pose = hits[0].getPose(refSpace);
      reticula.visible = modoRA === 'colocar' || modoRA === 'alinear' || modoRA === 'medir';
      reticula.matrix.fromArray(pose.transform.matrix);
    } else { reticula.visible = false; ultimoHit = null; }
    if (ancla && frame.trackedAnchors && frame.trackedAnchors.has(ancla)) {
      const ap = frame.getPose(ancla.anchorSpace, refSpace);
      if (ap) {
        const M = new THREE.Matrix4().fromArray(ap.transform.matrix);
        if (anclaNueva) {
          // re-expresar el modelo respecto del ancla recién creada
          modelRoot.updateMatrixWorld(true);
          const W = modelRoot.matrixWorld.clone();
          anchorGroup.matrix.copy(M); anchorGroup.updateMatrixWorld(true);
          const L = anchorGroup.matrixWorld.clone().invert().multiply(W);
          L.decompose(modelRoot.position, modelRoot.quaternion, modelRoot.scale);
          anclaNueva = false;
        }
        anchorGroup.matrix.copy(M);
      }
    }
    if (tapPendiente) { tapPendiente = false; alTocar(frame); }
  } else {
    controls.update();
  }
  renderer.render(scene, camera);
});

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});

const nombre = new URLSearchParams(location.search).get('m') || 'ZC1';
cargar(nombre).catch((e) => estado('No se pudo cargar el modelo: ' + e.message));
