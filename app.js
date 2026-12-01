/* Bote: prototipo sin servidor. Los datos se guardan en localStorage (un solo dispositivo). */
const CLAVE = 'bote-v1';
const VISTAS = { resumen: 'Resumen', gastos: 'Gastos', saldos: 'Saldos', itinerario: 'Itinerario', grupo: 'Grupo', historial: 'Historial' };
const MONEDAS = ['EUR', 'USD', 'GBP', 'CHF', 'HUF', 'CZK', 'PLN', 'MXN'];

let db = cargar();
let verPagos = false; // shortcut: se olvida al recargar la página
let ordenSaldos = 'desc'; // shortcut: se olvida al recargar la página

/* ---------- utilidades ---------- */
const $ = s => document.querySelector(s);
const uid = () => Math.random().toString(36).slice(2, 10);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const dinero = (c, mon) => new Intl.NumberFormat('es-ES', { style: 'currency', currency: mon }).format(c / 100);
const conSigno = (c, mon) => new Intl.NumberFormat('es-ES', { style: 'currency', currency: mon, signDisplay: 'always' }).format(c / 100);
const numES = n => String(n).replace('.', ',');
// Acepta "12,50", "12.50" y "1.234,56"; rechaza lo que Number() aceptaría sin ser dinero, como "1e9" o "Infinity"
const leerNum = s => {
    const txt = String(s ?? '').replace(/\s/g, '');
    return /^\d[\d.]*(,\d+)?$/.test(txt) ? Number(txt.replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.')) : NaN;
};
const centimos = n => Math.round(n * 100);
const hoy = () => new Date().toLocaleDateString('sv');
const aFecha = iso => { const [y, m, d] = iso.split('-'); return new Date(y, m - 1, d); };
const fechaLarga = iso => aFecha(iso).toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long' });
const momento = iso => new Date(iso).toLocaleString('es-ES', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const lista = arr => arr.length < 2 ? arr.join('') : arr.slice(0, -1).join(', ') + ' y ' + arr.at(-1);

function cargar() {
    let d;
    try { d = JSON.parse(localStorage.getItem(CLAVE)) || {}; } catch { d = {}; }
    d.trips ||= [];
    d.users ||= [];        // { id, name, guest } o { id, name, email, salt, hash }
    d.session ??= null;    // id del usuario que ha entrado
    // El ejemplo se añade una vez aunque el navegador ya tuviera datos; si ya hay un invitado con ese nombre, se le enlaza a él
    if (!d.ejemplo) {
        const e = datosEjemplo();
        for (const u of e.users) {
            const ya = d.users.find(x => x.guest && x.name.toLowerCase() === u.name.toLowerCase());
            if (ya) e.trips.forEach(t => t.people.forEach(p => { if (p.userId === u.id) p.userId = ya.id; }));
            else d.users.push(u);
        }
        d.trips.push(...e.trips.filter(t => !d.trips.some(x => x.id === t.id)));
        d.ejemplo = true;
    }
    d.trips.forEach(t => { t.code ||= nuevoCodigo(d); }); // viajes creados antes de existir los códigos
    return d;
}

// Sin O/0 ni I/1 para que no se confundan al dictarlo
function nuevoCodigo(d) {
    const letras = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let c;
    do { c = Array.from({ length: 6 }, () => letras[Math.floor(Math.random() * letras.length)]).join(''); }
    while (d.trips.some(t => t.code === c));
    return c;
}

/* ---------- sesión ---------- */
const usuario = () => db.users.find(u => u.id === db.session) ?? null;
const miPersona = t => t.people.find(p => p.userId && p.userId === db.session);

// shortcut: la contraseña se resume con SHA-256 y sal en localStorage, que cualquiera con el navegador puede leer.
// En la versión completa la comprobaría un servidor (Firebase Auth o bcrypt).
async function resumirClave(clave, sal) {
    const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(sal + clave));
    return [...new Uint8Array(bytes)].map(b => b.toString(16).padStart(2, '0')).join('');
}

function entrar(u) {
    db.session = u.id;
    // Los viajes de antes de las cuentas pasan a quien entra primero
    db.trips.filter(t => !t.people.some(p => p.userId)).forEach(t => {
        const p = t.people.find(x => x.id === t.me) ?? t.people[0];
        if (p) p.userId = u.id;
    });
    guardar();
    pintar(true);
    avisar(`Hola, ${u.name}.`);
}
function guardar() {
    try { localStorage.setItem(CLAVE, JSON.stringify(db)); return true; }
    catch {
        avisar('No se ha podido guardar: el almacenamiento del navegador está lleno. Quita alguna foto de ticket.');
        return false;
    }
}

const nombre = (t, id) => t.people.find(p => p.id === id)?.name ?? 'persona borrada';
const quien = t => t.people.find(p => p.id === t.me)?.name ?? 'Alguien';
const enlace = t => location.href.split('#')[0] + '#/unirse/' + t.code;
function historial(t, texto, extra = {}) { t.history.push({ at: new Date().toISOString(), text: texto, ...extra }); }

/* ---------- avisos (role="status") y deshacer ---------- */
let temporizador;
function avisar(msg) {
    clearTimeout(temporizador);
    $('#aviso').textContent = msg;
    temporizador = setTimeout(() => { $('#aviso').textContent = ''; }, 5000);
}
function avisoDeshacer(msg, datosBoton) {
    clearTimeout(temporizador);
    const aviso = $('#aviso');
    aviso.innerHTML = `<span>${esc(msg)}</span>
        <button type="button" class="boton boton-pequeno" ${datosBoton}>Deshacer</button>`;
    aviso.querySelector('button').focus();
    // No desaparece mientras el usuario lo tiene enfocado o con el ratón encima (2.2.1); también se puede restaurar desde el historial
    const cerrar = () => {
        if (aviso.matches(':hover, :focus-within')) { temporizador = setTimeout(cerrar, 2000); return; }
        aviso.textContent = '';
    };
    temporizador = setTimeout(cerrar, 10000);
}

/* ---------- saldos ---------- */
function textoSaldo(c, mon, esYo) {
    if (c > 0) return `<span class="saldo te-deben"><span aria-hidden="true">▲ </span> <span class="cifra">${conSigno(c, mon)}</span></span>`;
    if (c < 0) return `<span class="saldo debes"><span aria-hidden="true">▼ </span> <span class="cifra">${conSigno(c, mon)}</span></span>`;
    return `<span class="saldo"><span class="cifra">${conSigno(c, mon)}</span></span>`;
}
const gastado = t => t.expenses.filter(e => !e.deleted).reduce((s, e) => s + splitExpense(e).total, 0);

function resumen(t) {
    const bal = balances(t), total = gastado(t);
    let html = '<div class="resumen">';
    if (t.me) html += `<p class="detalle">Tu saldo</p><p class="saldo-grande">${textoSaldo(bal[t.me] || 0, t.currency, true)}</p>`;
    if (t.budget) {
        const pct = Math.min(100, Math.round(total / t.budget * 100));
        html += `<p class="presupuesto">Llevamos gastado <strong class="importe">${dinero(total, t.currency)}</strong> de ${dinero(t.budget, t.currency)}.${total > t.budget ? ` <strong class="debes">Os habéis pasado ${dinero(total - t.budget, t.currency)}.</strong>` : ''}</p>
            <div class="barra${total > t.budget ? ' pasado' : ''}" aria-hidden="true"><span style="width:${pct}%"></span></div>`;
    } else {
        html += `<p class="presupuesto">Total gastado: <strong class="importe">${dinero(total, t.currency)}</strong></p>`;
    }
    return html + '</div>';
}

/* ---------- vistas ---------- */
// Ojo dentro del campo; tachado mientras la contraseña se ve. El nombre no cambia: aria-pressed dice si está activo
const botonClave = id => `<button type="button" class="ver-clave" data-accion="ver-clave" aria-controls="${id}" aria-pressed="false" aria-label="Mostrar contraseña" title="Mostrar contraseña">
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">
        <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/><line class="tachado" x1="3" y1="3" x2="21" y2="21"/>
    </svg></button>`;
function vistaEntrar() {
    const paraUnirse = location.hash.startsWith('#/unirse/');
    return `<section aria-labelledby="t-invitado">
        <h2 id="t-invitado" tabindex="-1">Entrar como invitado</h2>
        <p>${paraUnirse ? 'Entra para unirte al viaje de tus compañeros. ' : ''}Solo tu nombre, sin correo ni contraseña.</p>
        <form id="form-invitado" class="tarjeta" novalidate>
            <p class="campo"><label for="inv-nombre">Tu nombre</label>
                <input id="inv-nombre" autocomplete="given-name" required></p>
            <button type="submit" class="boton boton-primario">Entrar como invitado</button>
        </form>
    </section>
    <section aria-labelledby="t-cuenta">
        <h2 id="t-cuenta">Entrar con tu cuenta</h2>
        <p class="ayuda">En este prototipo las cuentas se guardan solo en este navegador.</p>
        <form id="form-entrar" class="tarjeta" novalidate>
            <p class="campo"><label for="e-correo">Correo electrónico</label>
                <input id="e-correo" type="email" autocomplete="username" required></p>
            <div class="campo"><label for="e-clave">Contraseña</label>
                <div class="clave">
                    <input id="e-clave" type="password" autocomplete="current-password" required>
                    ${botonClave('e-clave')}
                </div>
            </div>
            <button type="submit" class="boton">Entrar</button>
        </form>
        <details class="tarjeta">
            <summary>¿No tienes cuenta? Crear una</summary>
            <form id="form-registro" novalidate>
                <p class="campo"><label for="r-nombre">Nombre</label>
                    <input id="r-nombre" autocomplete="given-name" required></p>
                <p class="campo"><label for="r-correo">Correo electrónico</label>
                    <input id="r-correo" type="email" autocomplete="email" required></p>
                <div class="campo"><label for="r-clave">Contraseña</label>
                    <div class="clave">
                        <input id="r-clave" type="password" autocomplete="new-password" required aria-describedby="r-clave-ayuda">
                        ${botonClave('r-clave')}
                    </div>
                    <span id="r-clave-ayuda" class="ayuda">Mínimo 8 caracteres.</span>
                </div>
                <button type="submit" class="boton">Crear cuenta</button>
            </form>
        </details>
    </section>`;
}

function vistaUnirse(codigo) {
    const t = db.trips.find(x => x.code === codigo);
    if (!t) return `<section aria-labelledby="t-unirse"><h2 id="t-unirse" tabindex="-1">Código no válido</h2>
        <p>No hay ningún viaje con el código «${esc(codigo)}» en este dispositivo. Revisa que esté bien escrito.</p>
        <p><a href="#/">Volver a mis viajes</a></p></section>`;
    const yo = usuario().name.trim().toLowerCase();
    const libres = t.people.filter(p => !p.userId);
    const coincide = libres.find(p => p.name.trim().toLowerCase() === yo);
    return `<section aria-labelledby="t-unirse">
        <h2 id="t-unirse" tabindex="-1">Unirte a «${esc(t.name)}»</h2>
        <p>${t.start ? `Del ${fechaLarga(t.start)}${t.end ? ` al ${fechaLarga(t.end)}` : ''}. ` : ''}Ahora hay ${t.people.length} ${t.people.length === 1 ? 'persona' : 'personas'} en el viaje.</p>
        <form id="form-unirse" class="tarjeta" data-codigo="${t.code}" novalidate>
            ${libres.length ? `<fieldset>
                <legend>¿Quién eres en este viaje?</legend>
                <p class="ayuda">Si quien organiza ya te apuntó con tu nombre, elígelo para quedarte con tus gastos.</p>
                ${libres.map(p => `<label class="opcion"><input type="radio" name="soy" value="${p.id}"${p === coincide ? ' checked' : ''}> ${esc(p.name)}</label>`).join('')}
                <label class="opcion"><input type="radio" name="soy" value=""${coincide ? '' : ' checked'}> No estoy en la lista: añadirme como ${esc(usuario().name)}</label>
            </fieldset>` : ''}
            <button type="submit" class="boton boton-primario">Unirme al viaje</button>
        </form>
    </section>`;
}

function vistaInicio() {
    const viajes = db.trips.filter(miPersona).map(t => `<li>
        <a href="#/viaje/${t.id}/resumen"><strong>${esc(t.name)}</strong></a>
        <p class="detalle">${t.start ? `Del ${fechaLarga(t.start)}${t.end ? ` al ${fechaLarga(t.end)}` : ''}. ` : ''}${t.people.length} ${t.people.length === 1 ? 'persona' : 'personas'}.</p>
    </li>`).join('');
    return `<section aria-labelledby="t-viajes">
        <h2 id="t-viajes" tabindex="-1">Mis viajes</h2>
        ${viajes ? `<ul class="lista">${viajes}</ul>` : '<p>Todavía no tienes viajes. Crea uno o únete con el código que te pasen.</p>'}
    </section>
    <section aria-labelledby="t-codigo">
        <h2 id="t-codigo">Unirse con un código</h2>
        <form id="form-codigo" class="tarjeta" novalidate>
            <p class="campo"><label for="c-codigo">Código del viaje</label>
                <input id="c-codigo" class="entrada-codigo" autocomplete="off" autocapitalize="characters" spellcheck="false" required aria-describedby="c-codigo-ayuda">
                <span id="c-codigo-ayuda" class="ayuda">6 letras y números. Te lo pasa quien organiza el viaje.</span></p>
            <button type="submit" class="boton">Unirme</button>
        </form>
    </section>
    <section aria-labelledby="t-crear">
        <h2 id="t-crear">Crear un viaje</h2>
        <form id="form-viaje" class="tarjeta" novalidate>
            <p class="campo"><label for="v-nombre">Nombre del viaje</label>
                <input id="v-nombre" autocomplete="off" required></p>
            <div class="fila">
                <p class="campo"><label for="v-inicio">Fecha de inicio (opcional)</label><input id="v-inicio" type="date"></p>
                <p class="campo"><label for="v-fin">Fecha de fin (opcional)</label><input id="v-fin" type="date"></p>
            </div>
            <div class="fila">
                <p class="campo"><label for="v-moneda">Moneda principal</label>
                    <select id="v-moneda">${MONEDAS.map(m => `<option>${m}</option>`).join('')}</select></p>
                <p class="campo"><label for="v-presupuesto">Presupuesto (opcional)</label>
                    <input id="v-presupuesto" inputmode="decimal" autocomplete="off" aria-describedby="v-presupuesto-ayuda">
                    <span id="v-presupuesto-ayuda" class="ayuda">Para ver cuánto lleváis gastado.</span></p>
            </div>
            <button type="submit" class="boton boton-primario">Crear viaje</button>
        </form>
    </section>`;
}

function vistaGastos(t) {
    const activos = t.expenses.filter(e => !e.deleted)
        .sort((a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt));
    const dias = [...new Set(activos.map(e => e.date))];
    const listaDias = dias.map(d => `<h3><time datetime="${d}">${fechaLarga(d)}</time></h3>
        <ul class="lista">${activos.filter(e => e.date === d).map(e => itemGasto(t, e)).join('')}</ul>`).join('');
    return `<section aria-labelledby="t-gastos" class="vista-dos">
        <h2 id="t-gastos" tabindex="-1">Gastos</h2>
        <div class="lateral">${resumen(t)}</div>
        <div class="principal">${listaDias || '<p class="vacio">Aún no hay gastos. Pulsa «Añadir gasto» para apuntar el primero.</p>'}</div>
    </section>`;
}

function itemGasto(t, e) {
    const s = splitExpense(e);
    const todos = e.mode === 'igual' && e.among.length === t.people.length;
    const reparto = e.mode === 'partes' ? 'por partes' : e.mode === 'importes' ? 'por importes'
        : todos ? 'entre todos' : `entre ${lista(e.among.map(id => nombre(t, id)))}`;
    const lineas = (e.lines || []).map(l => `${esc(l.concept || 'línea aparte')} ${dinero(Math.round(l.amount * e.rate), t.currency)} entre ${esc(lista(l.among.map(id => nombre(t, id))))}`);
    const extra = {};
    s.extra.forEach(id => { extra[id] = (extra[id] || 0) + 1; });
    const textoExtra = Object.entries(extra).map(([id, n]) => `${n} ${n === 1 ? 'céntimo' : 'céntimos'} de más para ${esc(nombre(t, id))}`);
    const otra = e.currency !== t.currency;
    return `<li>
        <p class="fila-cabeza"><strong>${esc(e.concept)}</strong>
            <span class="importe">${dinero(s.total, t.currency)}</span></p>
        ${otra ? `<p class="detalle">${dinero(e.amount, e.currency)}, al cambio de 1 ${e.currency} = ${numES(e.rate)} ${t.currency}.</p>` : ''}
        <p class="detalle">Pagó ${esc(nombre(t, e.payer))}${e.payer === t.me ? ' (tú)' : ''}, ${esc(reparto)}.${t.me && s.owed[t.me] ? ` Tu parte: ${dinero(s.owed[t.me], t.currency)}.` : ''}</p>
        ${lineas.length ? `<p class="detalle">Aparte: ${lineas.join('; ')}.</p>` : ''}
        ${textoExtra.length ? `<p class="detalle">${textoExtra.join('; ')} (redondeo).</p>` : ''}
        <p class="detalle">Apuntado por ${esc(e.createdBy)}, <time datetime="${e.createdAt}">${momento(e.createdAt)}</time>.</p>
        <div class="acciones-fila">
            ${e.receipt ? `<button type="button" class="boton-texto" data-accion="ticket" data-id="${e.id}">Ver ticket<span class="sr-only"> de «${esc(e.concept)}»</span></button>` : ''}
            <button type="button" class="boton-texto" data-accion="editar" data-id="${e.id}">Editar<span class="sr-only"> «${esc(e.concept)}»</span></button>
            <button type="button" class="boton-texto" data-accion="borrar" data-id="${e.id}">Borrar<span class="sr-only"> «${esc(e.concept)}»</span></button>
        </div>
    </li>`;
}

const textoOrden = () => `<span aria-hidden="true">${ordenSaldos === 'desc' ? '▼' : '▲'}</span> Orden: ${ordenSaldos === 'desc' ? 'descendente' : 'ascendente'}`;

function listaSaldos(t, bal) {
    const signo = ordenSaldos === 'desc' ? -1 : 1;
    const gente = [...t.people].sort((a, b) => signo * ((bal[a.id] || 0) - (bal[b.id] || 0)));
    return gente.map(p => `<li class="fila-cabeza"><span>${esc(p.name)}${p.id === t.me ? ' (tú)' : ''}</span> ${textoSaldo(bal[p.id] || 0, t.currency, false)}</li>`).join('');
}

function vistaSaldos(t) {
    const bal = balances(t), pagos = settle(bal);
    const personas = listaSaldos(t, bal);
    const hechos = [...t.payments].reverse().map(p => `<li>
        <p class="fila-cabeza"><span>${esc(nombre(t, p.from))} pagó a ${esc(nombre(t, p.to))}</span> <span class="importe">${dinero(p.amount, t.currency)}</span></p>
        <p class="detalle"><time datetime="${p.at}">${momento(p.at)}</time></p>
        <div class="acciones-fila"><button type="button" class="boton-texto" data-accion="deshacer-pago" data-id="${p.id}">Deshacer<span class="sr-only"> el pago de ${esc(nombre(t, p.from))} a ${esc(nombre(t, p.to))}</span></button></div>
    </li>`).join('');
    const pendientes = pagos.map(p => {
        const de = nombre(t, p.from), a = nombre(t, p.to), cifra = dinero(p.amount, t.currency);
        const msg = `Hola, ${de}. Para cerrar las cuentas de «${t.name}» te falta pagar ${cifra} a ${a}. Lo tienes todo aquí: ${enlace(t)}`;
        return `<li class="pendiente">
            <p class="fila-cabeza"><span><strong>${esc(de)}</strong> paga a <strong>${esc(a)}</strong></span> <span class="importe">${cifra}</span></p>
            <div class="acciones-fila">
                <a class="boton-texto" href="https://wa.me/?text=${encodeURIComponent(msg)}" target="_blank" rel="noopener">Recordar a ${esc(de)}<span class="sr-only"> (abre WhatsApp en otra pestaña)</span></a>
            </div>
            <button type="button" class="boton boton-primario boton-icono" data-accion="pagado" data-de="${p.from}" data-a="${p.to}" data-cantidad="${p.amount}" title="Marcar como hecho"><svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg><span class="sr-only">Marcar como hecho: ${esc(de)} paga ${cifra} a ${esc(a)}</span></button>
        </li>`;
    }).join('');
    return `<section aria-labelledby="t-saldos" class="vista-dos">
        <h2 id="t-saldos" tabindex="-1">Saldos de «${esc(t.name)}»</h2>
        <div class="lateral">
            ${resumen(t)}
            <p class="no-imprimir"><button type="button" class="boton" data-accion="imprimir">Exportar resumen en PDF</button></p>
            <p class="ayuda no-imprimir">Se abre la ventana de imprimir; elige «Guardar como PDF».</p>
        </div>
        <div class="principal">
            <h3>Saldo de cada persona</h3>
            <p class="no-imprimir"><button type="button" class="boton boton-pequeno" data-accion="orden-saldos">${textoOrden()}</button></p>
            <ul class="lista" id="saldos-personas">${personas}</ul>

            ${pagos.length ? `
            <p class="no-imprimir">
                <button type="button" class="boton" data-accion="ver-pagos"
                    aria-expanded="${verPagos}" aria-controls="pagos-pendientes">Calcular deudas</button>
            </p>
            <div id="pagos-pendientes" ${verPagos ? '' : 'hidden'}>
                <h3>Pagos pendientes</h3>
                <p>Con ${pagos.length === 1 ? 'un pago' : pagos.length + ' pagos'} queda todo saldado.</p>
                <ol class="lista">${pendientes}</ol>
            </div>` : '<p class="vacio">No hay pagos pendientes.</p>'}

            ${hechos ? `<h3>Pagos realizados</h3><ul class="lista">${hechos}</ul>` : ''}
        </div>
    </section>`;
}

const mapa = p => p.address ? `<p><a class="enlace-suelto" href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(p.address)}" target="_blank" rel="noopener">${esc(p.address)}<span class="sr-only"> (abre el mapa en otra pestaña)</span></a></p>` : '';
const entre = (a, b) => Math.round((aFecha(b) - aFecha(a)) / 864e5);
const masDias = (iso, n) => { const f = aFecha(iso); f.setDate(f.getDate() + n); return f.toLocaleDateString('sv'); };
const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;

function vistaResumen(t) {
    const hoyIso = hoy(), base = `#/viaje/${t.id}`;
    const plan = [...t.plan].sort((a, b) => a.date.localeCompare(b.date) || (a.time || '').localeCompare(b.time || ''));
    const proximos = plan.filter(p => p.date >= hoyIso);
    const cuando = d => d === hoyIso ? 'Hoy' : d === masDias(hoyIso, 1) ? 'Mañana'
        : aFecha(d).toLocaleDateString('es-ES', { weekday: 'short', day: 'numeric', month: 'short' });

    let estado = '';
    if (t.start) {
        const fin = t.end || t.start, total = entre(t.start, fin) + 1;
        estado = hoyIso < t.start ? (entre(hoyIso, t.start) === 1 ? 'Empieza mañana.' : `Faltan ${entre(hoyIso, t.start)} días.`)
            : hoyIso > fin ? 'El viaje ya terminó.' : total === 1 ? 'Es hoy.' : `Hoy es el día ${entre(t.start, hoyIso) + 1} de ${total}.`;
    }
    const fechas = !t.start ? '' : t.end && t.end !== t.start ? `Del ${fechaLarga(t.start)} al ${fechaLarga(t.end)}. ` : `El ${fechaLarga(t.start)}. `;

    const lista5 = proximos.slice(0, 5).map(p => `<li>
        <p class="fila-cabeza"><strong>${esc(p.title)}</strong>
            <span class="importe"><time datetime="${p.date}${p.time ? `T${p.time}` : ''}">${cuando(p.date)}${p.time ? `, ${p.time}` : ''}</time></span></p>
        ${mapa(p)}
    </li>`).join('');
    const planes = lista5 ? `<ul class="lista">${lista5}</ul>`
        : `<p class="vacio">${plan.length ? 'No quedan planes por delante.' : 'Todavía no hay planes.'} <a href="${base}/itinerario">${plan.length ? 'Ver el itinerario' : 'Añadir el primero en el itinerario'}</a>.</p>`;
    const verTodo = lista5 ? `<p><a class="enlace-suelto" href="${base}/itinerario">Ver todo el itinerario${proximos.length > 5 ? ` (${plural(proximos.length - 5, 'plan más', 'planes más')})` : ''}</a></p>` : '';

    // Días del calendario: las fechas del viaje o, si no tiene, del primer al último plan
    const desde = t.start || plan[0]?.date, hasta = t.start ? [t.end || t.start, plan.at(-1)?.date || ''].sort().at(-1) : plan.at(-1)?.date;
    const dias = desde ? Array.from({ length: Math.min(entre(desde, hasta), 60) + 1 }, (_, i) => masDias(desde, i)) : [];
    const calendario = dias.map(d => {
        const n = plan.filter(p => p.date === d).length, f = aFecha(d);
        const dentro = `<span class="cal-dia">${d === hoyIso ? 'Hoy, ' : ''}${f.toLocaleDateString('es-ES', { weekday: 'short' })}</span>
            <span class="cal-num">${f.getDate()} ${f.toLocaleDateString('es-ES', { month: 'short' })}</span>
            <span class="cal-planes">${n ? plural(n, 'plan', 'planes') : 'Sin planes'}</span>`;
        const hoyAttr = d === hoyIso ? ' aria-current="date"' : '';
        return `<li>${n ? `<a href="${base}/itinerario/${d}"${hoyAttr}>${dentro}</a>` : `<span${hoyAttr}>${dentro}</span>`}</li>`;
    }).join('');

    return `<section aria-labelledby="t-resumen" class="vista-dos">
        <h2 id="t-resumen" tabindex="-1">Resumen de «${esc(t.name)}»</h2>
        <div class="principal">
            <p class="estado-viaje">${fechas}${estado ? `<strong>${estado}</strong> ` : ''}${plural(t.people.length, 'persona', 'personas')}.</p>
            <h3>Próximos planes</h3>
            ${planes}
            ${verTodo}
            ${calendario ? `<h3>Calendario del viaje</h3><ol class="calendario">${calendario}</ol>` : ''}
        </div>
        <div class="lateral">
            <h3>Gastos</h3>
            ${resumen(t)}
            <div class="acciones"><a class="boton" href="${base}/gastos">Ver gastos</a><a class="boton" href="${base}/saldos">Ver saldos</a></div>
        </div>
    </section>`;
}

function vistaItinerario(t) {
    const plan = [...t.plan].sort((a, b) => a.date.localeCompare(b.date) || (a.time || '').localeCompare(b.time || ''));
    const dias = [...new Set(plan.map(p => p.date))];
    const html = dias.map(d => `<h3 id="dia-${d}" tabindex="-1"><time datetime="${d}">${fechaLarga(d)}</time></h3>
        <ul class="lista">${plan.filter(p => p.date === d).map(p => `<li>
            <p class="fila-cabeza"><strong>${esc(p.title)}</strong>${p.time ? ` <time class="importe" datetime="${p.time}">${p.time}</time>` : ''}</p>
            ${mapa(p)}
            <div class="acciones-fila"><button type="button" class="boton-texto" data-accion="borrar-plan" data-id="${p.id}">Quitar<span class="sr-only"> «${esc(p.title)}»</span></button></div>
        </li>`).join('')}</ul>`).join('');
    return `<section aria-labelledby="t-itinerario" class="vista-dos">
        <h2 id="t-itinerario" tabindex="-1">Itinerario</h2>
        <div class="principal">${html || '<p class="vacio">Todavía no hay planes. Añade el primero con el formulario.</p>'}</div>
        <div class="lateral">
        <h3>Añadir al itinerario</h3>
        <form id="form-plan" class="tarjeta" novalidate>
            <div class="fila">
                <p class="campo"><label for="i-dia">Día</label><input id="i-dia" type="date" required value="${t.start || hoy()}"></p>
                <p class="campo"><label for="i-hora">Hora (opcional)</label><input id="i-hora" type="time"></p>
            </div>
            <p class="campo"><label for="i-titulo">Actividad</label><input id="i-titulo" autocomplete="off" required></p>
            <p class="campo"><label for="i-dir">Dirección (opcional)</label><input id="i-dir" autocomplete="street-address"></p>
            <button type="submit" class="boton">Añadir al itinerario</button>
        </form>
        </div>
    </section>`;
}

function vistaGrupo(t) {
    const personas = t.people.map(p => `<li class="persona">
        <span class="persona-nombre"><strong>${esc(p.name)}</strong>${p.id === t.me ? ' (tú)' : ''}</span>
        <label for="peso-${p.id}">Peso<span class="sr-only"> de ${esc(p.name)}</span></label>
        <input id="peso-${p.id}" class="entrada-peso" data-peso="${p.id}" inputmode="decimal" value="${numES(p.weight)}" aria-describedby="peso-ayuda">
        ${p.userId ? '' : `<button type="button" class="boton-texto" data-accion="borrar-persona" data-id="${p.id}">Quitar<span class="sr-only"> a ${esc(p.name)}</span></button>`}
    </li>`).join('');
    return `<section aria-labelledby="t-grupo" class="vista-dos">
        <h2 id="t-grupo" tabindex="-1">Grupo</h2>
        <div class="lateral tarjeta">
            <h3>Invitar al grupo</h3>
            <p>Pasa este código a tus compañeros: lo escriben en «Unirse con un código», en Mis viajes.</p>
            <p class="codigo">${t.code}</p>
            <p class="campo"><label for="enlace">O comparte el enlace</label>
                <input id="enlace" readonly value="${esc(enlace(t))}" aria-describedby="enlace-ayuda"></p>
            <p id="enlace-ayuda" class="ayuda">En este prototipo los viajes viven en este navegador: el código funciona en este mismo dispositivo. Quien no vaya a entrar puedes añadirlo por su nombre aquí abajo.</p>
            <div class="botonera">
                <button type="button" class="boton" data-accion="copiar-codigo">Copiar código</button>
                <button type="button" class="boton" data-accion="copiar">Copiar enlace</button>
            </div>
        </div>
        <div class="principal">
        <h3>Personas del viaje</h3>
        <p class="ayuda" id="peso-ayuda">El peso sirve para repartir «por partes»: 1 por adulto y 0,5 por niño. Una familia de 2 adultos y 2 niños pesa 3.</p>
        <ul class="lista">${personas}</ul>
        <h3>Añadir persona o familia</h3>
        <form id="form-persona" class="tarjeta" novalidate>
            <div class="fila">
                <p class="campo"><label for="p-nombre">Nombre</label><input id="p-nombre" autocomplete="off" required></p>
                <p class="campo"><label for="p-peso">Peso</label><input id="p-peso" inputmode="decimal" value="1" aria-describedby="peso-ayuda"></p>
            </div>
            <button type="submit" class="boton">Añadir</button>
        </form>
        </div>
    </section>`;
}

function vistaHistorial(t) {
    const filas = [...t.history].reverse().map((h, i) => {
        const e = h.borrado && t.expenses.find(x => x.id === h.borrado);
        return `<li>
            <p class="item"><span>${esc(h.text)}</span></p>
            <p class="detalle"><time datetime="${h.at}">${momento(h.at)}</time></p>
            ${e?.deleted && i === [...t.history].reverse().findIndex(x => x.borrado === e.id) ? `<div class="botonera"><button type="button" class="boton boton-pequeno" data-accion="restaurar" data-id="${e.id}">Restaurar<span class="sr-only"> «${esc(e.concept)}»</span></button></div>` : ''}
        </li>`;
    }).join('');
    return `<section aria-labelledby="t-historial">
        <h2 id="t-historial" tabindex="-1">Historial de cambios</h2>
        <p>Todo el grupo ve quién añade, cambia o borra cada gasto.</p>
        <ol class="lista">${filas}</ol>
    </section>`;
}

/* ---------- enrutado por hash, con gestión del foco ---------- */
function ruta() {
    const u = location.hash.match(/^#\/unirse\/([A-Za-z0-9]+)/);
    if (u) return { vista: 'unirse', codigo: u[1].toUpperCase() };
    const m = location.hash.match(/^#\/viaje\/([^/]+)(?:\/(\w+))?(?:\/(\d{4}-\d{2}-\d{2}))?/);
    if (!m) return { vista: 'inicio' };
    const viaje = db.trips.find(t => t.id === m[1]);
    if (viaje) viaje.me = miPersona(viaje)?.id ?? null; // "tú" en el viaje es la persona enlazada a la sesión
    return { viaje, vista: VISTAS[m[2]] ? m[2] : 'resumen', dia: m[3] };
}

function pintar(enfocar) {
    // «Añadir gasto» vive dentro de la columna lateral en Gastos: se saca antes de repintar main para no borrarlo
    $('#principal').after($('#boton-gasto'));
    const u = usuario();
    document.body.dataset.vista = u ? ruta().vista : 'entrar'; // el CSS compone cada pantalla según la vista
    const actual = (href, texto, activo) => `<li><a href="${href}"${activo ? ' aria-current="page"' : ''}>${esc(texto)}</a></li>`;

    $('#sesion').innerHTML = u ? `<span>${esc(u.name)}${u.guest ? ' <span class="detalle">(Invitado)</span>' : ''}</span>
        <button type="button" class="boton boton-pequeno" data-accion="salir">Salir</button>` : '';
    // Sin sesión no hay a dónde navegar: se ocultan los dos <nav> para no anunciar listas vacías
    $('#menu').closest('nav').hidden = $('#ruta-nav').closest('nav').hidden = !u;
    if (!u) {
        $('#principal').innerHTML = vistaEntrar();
        document.title = 'Entrar · Bote';
        $('#boton-gasto').hidden = true;
        if (enfocar) $('#principal h2').focus();
        return;
    }

    const { viaje: t, vista, codigo, dia } = ruta();
    const enViaje = location.hash.startsWith('#/viaje/');
    const miembro = t && miPersona(t);
    if (vista === 'unirse') {
        const destino = db.trips.find(x => x.code === codigo);
        if (destino && miPersona(destino)) { location.replace(`#/viaje/${destino.id}/resumen`); return; }
    }

    $('#menu').innerHTML = miembro
        ? Object.entries(VISTAS).map(([v, n]) => actual(`#/viaje/${t.id}/${v}`, n, v === vista)).join('')
        : actual('#/', 'Mis viajes', vista === 'inicio');
    $('#ruta-nav').innerHTML = (miembro ? actual(`#/viaje/${t.id}`, t.name, false) + (vista === 'unirse' ? actual(location.hash, 'Unirse a un viaje', true) : '') : '');

    if (vista === 'unirse') {
        $('#principal').innerHTML = vistaUnirse(codigo);
        document.title = 'Unirse a un viaje · Bote';
    } else if (enViaje && !t) {
        $('#principal').innerHTML = `<section aria-labelledby="t-nada"><h2 id="t-nada" tabindex="-1">Viaje no encontrado</h2>
            <p>Este enlace no corresponde a ningún viaje guardado en este dispositivo. <a href="#/">Volver a mis viajes</a>.</p></section>`;
        document.title = 'Viaje no encontrado · Bote';
    } else if (t && !miembro) {
        $('#principal').innerHTML = `<section aria-labelledby="t-nada"><h2 id="t-nada" tabindex="-1">No formas parte de este viaje</h2>
            <p>Pide el código del viaje a quien lo organiza y únete desde <a href="#/">Mis viajes</a>.</p></section>`;
        document.title = 'Sin acceso · Bote';
    } else if (!t) {
        $('#principal').innerHTML = vistaInicio();
        document.title = 'Mis viajes · Bote';
    } else {
        const fn = { resumen: vistaResumen, gastos: vistaGastos, saldos: vistaSaldos, itinerario: vistaItinerario, grupo: vistaGrupo, historial: vistaHistorial }[vista];
        $('#principal').innerHTML = fn(t);
        document.title = `${VISTAS[vista]} · ${t.name} · Bote`;
    }
    $('#boton-gasto').hidden = !miembro || vista !== 'gastos';
    // Bajo el saldo, en el orden de lectura; en móvil sigue flotando abajo por CSS
    if (vista === 'gastos') $('#principal .lateral')?.append($('#boton-gasto'));
    if (enfocar) ((dia && $(`#dia-${dia}`)) || $('#principal h2')).focus();
}

function viajeActual() { return ruta().viaje; }
// El foco va al primero de los selectores que exista; si no, al título de la vista
function guardarYPintar(...selectores) {
    guardar();
    pintar(false);
    (selectores.map(s => s && $(s)).find(Boolean) || $('#principal h2')).focus();
}

/* ---------- validación con mensajes en texto (3.3.1) ---------- */
function limpiarErrores(form) {
    form.querySelectorAll('.error').forEach(p => p.remove());
    form.querySelectorAll('[aria-invalid]').forEach(el => el.removeAttribute('aria-invalid'));
    form.querySelectorAll('[aria-describedby]').forEach(el => {
        const ids = el.getAttribute('aria-describedby').split(' ').filter(id => !id.endsWith('-error'));
        ids.length ? el.setAttribute('aria-describedby', ids.join(' ')) : el.removeAttribute('aria-describedby');
    });
}
function mostrarErrores(form, errores) {
    limpiarErrores(form);
    for (const [el, msg] of errores) {
        const p = document.createElement('p');
        p.className = 'error';
        p.id = el.id + '-error';
        p.textContent = msg;
        if (el.tagName === 'FIELDSET') el.append(p);
        else { el.setAttribute('aria-invalid', 'true'); el.after(p); }
        const desc = el.getAttribute('aria-describedby');
        el.setAttribute('aria-describedby', desc ? desc + ' ' + p.id : p.id);
    }
    if (!errores.length) return true;
    const primero = errores[0][0];
    primero.closest('details')?.setAttribute('open', '');
    (primero.tagName === 'FIELDSET' ? primero.querySelector('input') : primero).focus();
    return false;
}

/* ---------- formulario de gasto ---------- */
const dlg = $('#dialogo-gasto'), fg = $('#form-gasto');
let estado = null; // { editando, among:Set, shares, amounts, lines, receipt, modo }

function abrirGasto(t, e) {
    if (!t.people.length) { avisar('Añade antes a alguien en Grupo.'); return; }
    const ultimo = t.last || {};
    const todos = t.people.map(p => p.id);
    estado = {
        editando: e,
        modo: e?.mode ?? (t.people.every(p => p.weight === 1) ? 'igual' : 'partes'),
        among: new Set(e?.among ?? (ultimo.among?.filter(id => todos.includes(id)) || todos)),
        shares: { ...(e?.shares ?? Object.fromEntries(t.people.map(p => [p.id, p.weight]))) },
        amounts: Object.fromEntries(Object.entries(e?.amounts ?? {}).map(([k, v]) => [k, v / 100])),
        lines: (e?.lines ?? []).map(l => ({ ...l, amount: l.amount / 100 })),
        receipt: e?.receipt ?? null,
    };
    limpiarErrores(fg);
    fg.reset();
    $('#gasto-titulo').textContent = e ? 'Editar gasto' : 'Añadir gasto';
    $('#g-importe').value = e ? numES(e.amount / 100) : '';
    $('#g-concepto').value = e?.concept ?? '';
    $('#g-paga').innerHTML = t.people.map(p => `<option value="${p.id}">${esc(p.name)}${p.id === t.me ? ' (tú)' : ''}</option>`).join('');
    $('#g-paga').value = e?.payer ?? (t.me || ultimo.payer || todos[0]);
    $('#g-fecha').value = e?.date ?? hoy();
    $('#g-moneda').innerHTML = [...new Set([t.currency, ...MONEDAS])].map(m => `<option>${m}</option>`).join('');
    $('#g-moneda').value = e?.currency ?? ultimo.currency ?? t.currency;
    $('#g-cambio').value = e && e.currency !== t.currency ? numES(e.rate) : numES(t.rates?.[$('#g-moneda').value] ?? '');
    fg.querySelector(`[name="modo"][value="${estado.modo}"]`).checked = true;
    $('#g-mas').open = false;
    pintarMoneda(t);
    pintarPersonas(t);
    pintarLineas(t);
    pintarTicket();
    pintarResumenGasto(t);
    dlg.showModal();
    $('#g-importe').focus();
}

function pintarMoneda(t) {
    const m = $('#g-moneda').value, otra = m !== t.currency;
    $('#g-cambio-campo').hidden = !otra;
    $('#g-cambio-ayuda').textContent = `Cuántos ${t.currency} vale 1 ${m}.`;
    fg.querySelector('label[for="g-importe"]').textContent = `Importe (${m})`;
}

// Guarda en `estado` lo escrito antes de repintar
function leerPersonas() {
    fg.querySelectorAll('#g-personas [data-p]').forEach(el => {
        const id = el.dataset.p;
        if (el.type === 'checkbox') el.checked ? estado.among.add(id) : estado.among.delete(id);
        else if (estado.modo === 'partes') estado.shares[id] = el.value;
        else estado.amounts[id] = el.value;
    });
}
function pintarPersonas(t) {
    const m = estado.modo;
    $('#g-personas').innerHTML = t.people.map(p => m === 'igual'
        ? `<label class="opcion"><input type="checkbox" data-p="${p.id}"${estado.among.has(p.id) ? ' checked' : ''}> ${esc(p.name)}</label>`
        : `<p class="persona"><label for="gp-${p.id}" class="persona-nombre">${m === 'partes' ? 'Partes de' : 'Importe de'} ${esc(p.name)}</label>
            <input id="gp-${p.id}" data-p="${p.id}" inputmode="decimal" autocomplete="off" value="${esc(numES((m === 'partes' ? estado.shares[p.id] : estado.amounts[p.id]) ?? (m === 'partes' ? p.weight : '')))}"></p>`
    ).join('') + (m === 'importes' ? '<p class="ayuda" id="g-suma"></p>' : '') + (m === 'partes' ? '<p class="ayuda">0 = no participa.</p>' : '');
    $('#g-lineas-bloque').hidden = m !== 'igual';
    pintarSuma(t);
}
function pintarSuma(t) {
    const out = $('#g-suma');
    if (!out) return;
    const suma = [...fg.querySelectorAll('#g-personas [data-p]')].reduce((s, el) => s + (leerNum(el.value) || 0), 0);
    out.textContent = `Suma: ${numES(Math.round(suma * 100) / 100)} de ${$('#g-importe').value || '0'} ${$('#g-moneda').value}.`;
}

function leerLineas() {
    estado.lines = [...fg.querySelectorAll('#g-lineas fieldset')].map(fs => ({
        amount: fs.querySelector('[data-l="importe"]').value,
        concept: fs.querySelector('[data-l="concepto"]').value,
        among: [...fs.querySelectorAll('[data-l="p"]:checked')].map(c => c.value),
    }));
}
function pintarLineas(t) {
    $('#g-lineas').innerHTML = estado.lines.map((l, i) => `<fieldset id="gl-${i}">
        <legend>Línea aparte ${i + 1}</legend>
        <div class="fila">
            <p class="campo"><label for="gl-${i}-importe">Importe</label><input id="gl-${i}-importe" data-l="importe" inputmode="decimal" autocomplete="off" value="${esc(numES(l.amount ?? ''))}"></p>
            <p class="campo"><label for="gl-${i}-concepto">Concepto (opcional)</label><input id="gl-${i}-concepto" data-l="concepto" autocomplete="off" value="${esc(l.concept ?? '')}"></p>
        </div>
        <p class="ayuda" id="gl-${i}-ayuda">Se reparte solo entre las personas marcadas; el resto del gasto, entre las de arriba.</p>
        <div role="group" aria-labelledby="gl-${i}-entre" aria-describedby="gl-${i}-ayuda">
            <p id="gl-${i}-entre"><strong>Entre quién</strong></p>
            ${t.people.map(p => `<label class="opcion"><input type="checkbox" data-l="p" value="${p.id}"${(l.among ?? t.people.map(x => x.id)).includes(p.id) ? ' checked' : ''}> ${esc(p.name)}</label>`).join('')}
        </div>
        <button type="button" class="boton boton-pequeno" data-quitar-linea="${i}">Quitar línea ${i + 1}</button>
    </fieldset>`).join('');
}

function pintarTicket() {
    $('#g-ticket-vista').innerHTML = estado.receipt
        ? `<img class="miniatura" src="${estado.receipt}" alt="Vista previa del ticket">
           <p><button type="button" class="boton boton-pequeno" id="g-ticket-quitar">Quitar foto</button></p>` : '';
}

function pintarResumenGasto(t) {
    const m = fg.querySelector('[name="modo"]:checked').value;
    const paga = nombre(t, $('#g-paga').value);
    let entre = m === 'partes' ? 'por partes' : m === 'importes' ? 'por importes' : '';
    if (m === 'igual') {
        const ids = [...fg.querySelectorAll('#g-personas [data-p]:checked')].map(c => c.dataset.p);
        entre = ids.length === t.people.length ? 'a partes iguales entre todos' : `a partes iguales entre ${lista(ids.map(id => nombre(t, id)))}`;
    }
    $('#g-resumen').textContent = `Paga ${paga}, ${entre}. Puedes cambiarlo en «Más opciones».`;
}

// La foto se reduce para que quepa en localStorage
// shortcut: guardar imágenes en localStorage limita a unos pocos tickets; en la versión completa irían a un servidor.
function reducirFoto(file) {
    return new Promise((ok, mal) => {
        const img = new Image();
        img.onload = () => {
            const k = Math.min(1, 900 / Math.max(img.width, img.height));
            const c = document.createElement('canvas');
            c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
            c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
            URL.revokeObjectURL(img.src);
            ok(c.toDataURL('image/jpeg', 0.6));
        };
        img.onerror = mal;
        img.src = URL.createObjectURL(file);
    });
}

fg.addEventListener('change', async ev => {
    const t = viajeActual();
    if (ev.target.name === 'modo') { leerPersonas(); estado.modo = ev.target.value; pintarPersonas(t); }
    if (ev.target.id === 'g-moneda') {
        pintarMoneda(t);
        if (t.rates?.[ev.target.value]) $('#g-cambio').value = numES(t.rates[ev.target.value]);
        pintarSuma(t);
    }
    if (ev.target.id === 'g-ticket' && ev.target.files[0]) {
        try { estado.receipt = await reducirFoto(ev.target.files[0]); pintarTicket(); avisar('Foto del ticket añadida.'); }
        catch { avisar('No se ha podido leer la imagen.'); }
    }
    pintarResumenGasto(t);
});
fg.addEventListener('input', ev => { if (ev.target.closest('#g-personas') || ev.target.id === 'g-importe') pintarSuma(viajeActual()); });
fg.addEventListener('click', ev => {
    const t = viajeActual();
    if (ev.target.id === 'g-linea-nueva') {
        leerLineas();
        estado.lines.push({ amount: '', concept: '', among: t.people.map(p => p.id) });
        pintarLineas(t);
        $(`#gl-${estado.lines.length - 1}-importe`).focus();
    }
    const quitar = ev.target.closest('[data-quitar-linea]');
    if (quitar) {
        leerLineas();
        estado.lines.splice(Number(quitar.dataset.quitarLinea), 1);
        pintarLineas(t);
        $('#g-linea-nueva').focus();
        avisar('Línea quitada.');
    }
    if (ev.target.id === 'g-ticket-quitar') {
        estado.receipt = null; $('#g-ticket').value = ''; pintarTicket(); $('#g-ticket').focus(); avisar('Foto quitada.');
    }
});

fg.addEventListener('submit', ev => {
    ev.preventDefault();
    const t = viajeActual();
    leerPersonas(); leerLineas();
    const errores = [];
    const imp = $('#g-importe'), con = $('#g-concepto'), cam = $('#g-cambio'), fec = $('#g-fecha');
    const importe = leerNum(imp.value), moneda = $('#g-moneda').value, otra = moneda !== t.currency;
    const cambio = otra ? leerNum(cam.value) : 1;
    if (!(centimos(importe) >= 1)) errores.push([imp, 'Escribe un importe de al menos 0,01, por ejemplo 12,50.']);
    if (!con.value.trim()) errores.push([con, 'Escribe un concepto, por ejemplo «Cena».']);
    if (!fec.value) errores.push([fec, 'Elige la fecha del gasto.']);
    if (otra && !(cambio > 0)) errores.push([cam, `Escribe cuántos ${t.currency} vale 1 ${moneda}, por ejemplo 0,0025.`]);

    const m = estado.modo, total = centimos(importe || 0);
    const among = t.people.map(p => p.id).filter(id => estado.among.has(id));
    let shares = {}, amounts = {}, lines = [];
    if (m === 'igual') {
        if (!among.length) errores.push([$('#g-entre'), 'Marca al menos una persona.']);
        lines = estado.lines.map(l => ({ amount: centimos(leerNum(l.amount)), concept: l.concept.trim(), among: l.among }));
        lines.forEach((l, i) => {
            if (!(l.amount > 0)) errores.push([$(`#gl-${i}-importe`), 'Escribe el importe de esta línea.']);
            if (!l.among.length) errores.push([$(`#gl-${i}`), 'Marca al menos una persona en esta línea.']);
        });
        if (lines.length && lines.reduce((s, l) => s + (l.amount || 0), 0) > total)
            errores.push([$('#gl-0-importe'), 'Las líneas aparte suman más que el gasto.']);
    } else if (m === 'partes') {
        for (const p of t.people) {
            const v = leerNum(estado.shares[p.id]);
            if (!(v >= 0)) errores.push([$(`#gp-${p.id}`), `Escribe las partes de ${p.name} (0 si no participa).`]);
            else if (v > 0) shares[p.id] = v;
        }
        if (!Object.keys(shares).length) errores.push([$('#g-entre'), 'Al menos una persona debe tener partes.']);
    } else {
        for (const p of t.people) {
            const raw = String(estado.amounts[p.id] ?? '').trim(), v = raw ? leerNum(raw) : 0;
            if (!(v >= 0)) errores.push([$(`#gp-${p.id}`), `Escribe el importe de ${p.name} (vacío si no participa).`]);
            else if (v > 0) amounts[p.id] = centimos(v);
        }
        const suma = Object.values(amounts).reduce((s, v) => s + v, 0);
        if (importe > 0 && suma !== total)
            errores.push([$('#g-entre'), `Los importes suman ${dinero(suma, moneda)} y el gasto es de ${dinero(total, moneda)}.`]);
    }
    if (!mostrarErrores(fg, errores)) return;

    const ahora = new Date().toISOString();
    const datos = {
        concept: con.value.trim(), amount: total, currency: moneda, rate: cambio,
        payer: $('#g-paga').value, date: fec.value, mode: m, among, shares, amounts, lines, receipt: estado.receipt,
    };
    let e = estado.editando;
    if (e) {
        Object.assign(e, datos, { updatedAt: ahora });
        historial(t, `${quien(t)} cambió «${e.concept}» (${dinero(splitExpense(e).total, t.currency)})`);
    } else {
        e = { id: uid(), ...datos, createdBy: quien(t), createdAt: ahora };
        t.expenses.push(e);
        historial(t, `${quien(t)} añadió «${e.concept}» (${dinero(splitExpense(e).total, t.currency)})`);
    }
    // 3.3.7 Entrada redundante: se recuerda para el siguiente gasto
    t.last = { payer: datos.payer, currency: moneda, among: m === 'igual' && among.length < t.people.length ? among : null };
    if (otra) (t.rates ||= {})[moneda] = cambio;
    dlg.close();
    guardarYPintar(estado.editando ? `[data-accion="editar"][data-id="${e.id}"]` : '#boton-gasto');
    avisar(`Gasto «${e.concept}» guardado.`);
});

/* ---------- acciones de las vistas (delegación de eventos) ---------- */
let porBorrar = null;
// Quitar planes o personas se puede deshacer desde el aviso (3.3.4), igual que borrar un gasto
let quitado = null;
function quitar(t, lista, item, accion, textoHistorial, msg) {
    quitado = { viaje: t.id, lista, item, accion, i: t[lista].indexOf(item) };
    t[lista] = t[lista].filter(x => x !== item);
    historial(t, textoHistorial);
    guardar();
    pintar(false);
    avisoDeshacer(msg, 'data-accion="deshacer-quitar"');
}
document.addEventListener('click', ev => {
    const cerrar = ev.target.closest('[data-cerrar]');
    if (cerrar) { cerrar.closest('dialog').close(); return; }

    // El enlace de salto no debe cambiar la ruta del hash
    if (ev.target.closest('.skip-link')) { ev.preventDefault(); $('#principal').focus(); return; }

    const b = ev.target.closest('[data-accion]');
    if (!b) return;
    const t = viajeActual();
    const e = t?.expenses.find(x => x.id === b.dataset.id);
    switch (b.dataset.accion) {
        case 'editar': abrirGasto(t, e); break;
        case 'borrar':
            porBorrar = e;
            $('#confirmar-texto').textContent = `Vas a borrar «${e.concept}» (${dinero(splitExpense(e).total, t.currency)}). Después podrás deshacerlo.`;
            $('#dialogo-confirmar').showModal();
            break;
        case 'restaurar':
            e.deleted = false;
            historial(t, `${quien(t)} restauró «${e.concept}»`);
            $('#aviso').textContent = '';
            guardarYPintar(`[data-accion="editar"][data-id="${e.id}"]`);
            avisar(`Gasto «${e.concept}» restaurado.`);
            break;
        case 'ticket':
            $('#ticket-titulo').textContent = `Ticket de «${e.concept}»`;
            $('#ticket-img').src = e.receipt;
            $('#ticket-img').alt = `Foto del ticket de «${e.concept}»`;
            $('#dialogo-ticket').showModal();
            break;
        case 'pagado': {
            const p = { id: uid(), from: b.dataset.de, to: b.dataset.a, amount: Number(b.dataset.cantidad), at: new Date().toISOString() };
            t.payments.push(p);
            historial(t, `${quien(t)} marcó que ${nombre(t, p.from)} pagó ${dinero(p.amount, t.currency)} a ${nombre(t, p.to)}`);
            guardarYPintar('[data-accion="pagado"]', '[data-accion="ver-pagos"]', '[data-accion="deshacer-pago"]');
            avisar(`Pago de ${nombre(t, p.from)} a ${nombre(t, p.to)} marcado como hecho.`);
            break;
        }
        case 'deshacer-pago': {
            const p = t.payments.find(x => x.id === b.dataset.id);
            t.payments = t.payments.filter(x => x !== p);
            historial(t, `${quien(t)} deshizo el pago de ${nombre(t, p.from)} a ${nombre(t, p.to)} (${dinero(p.amount, t.currency)})`);
            guardarYPintar('[data-accion="deshacer-pago"]', '[data-accion="pagado"]', '[data-accion="ver-pagos"]');
            avisar('Pago deshecho.');
            break;
        }
        case 'ver-pagos':
            verPagos = b.getAttribute('aria-expanded') !== 'true';
            b.setAttribute('aria-expanded', verPagos);
            $('#pagos-pendientes').hidden = !verPagos;
            break;
        case 'orden-saldos':
            ordenSaldos = ordenSaldos === 'desc' ? 'asc' : 'desc';
            b.innerHTML = textoOrden();
            $('#saldos-personas').innerHTML = listaSaldos(t, balances(t));
            avisar(b.textContent.trim().replace(/^\W+/, ''));
            break;
        case 'imprimir': window.print(); break;
        case 'copiar': copiar($('#enlace').value, 'Enlace copiado.'); break;
        case 'copiar-codigo': copiar(t.code, `Código ${t.code} copiado.`); break;
        case 'salir':
            db.session = null;
            guardar();
            if (location.hash === '#/') pintar(true); else location.hash = '#/';
            avisar('Has salido de Bote.');
            break;
        case 'ver-clave': {
            const campo = $('#' + b.getAttribute('aria-controls'));
            const ver = campo.type === 'password';
            campo.type = ver ? 'text' : 'password';
            b.setAttribute('aria-pressed', ver); // el nombre no cambia; VoiceOver anuncia "seleccionado"
            b.title = ver ? 'Ocultar contraseña' : 'Mostrar contraseña';
            break;
        }
        case 'borrar-persona': {
            const p = t.people.find(x => x.id === b.dataset.id);
            const usada = t.expenses.some(x => !x.deleted && (x.payer === p.id || x.among.includes(p.id) || x.shares[p.id] || x.amounts[p.id] || x.lines.some(l => l.among.includes(p.id))))
                || t.payments.some(x => x.from === p.id || x.to === p.id);
            if (usada) { avisar(`No se puede quitar a ${p.name}: aparece en algún gasto o pago.`); break; }
            quitar(t, 'people', p, 'borrar-persona', `${quien(t)} quitó a ${p.name} del viaje`, `${p.name} ya no está en el viaje.`);
            break;
        }
        case 'borrar-plan': {
            const p = t.plan.find(x => x.id === b.dataset.id);
            quitar(t, 'plan', p, 'borrar-plan', `${quien(t)} quitó «${p.title}» del itinerario`, `«${p.title}» quitado del itinerario.`);
            break;
        }
        case 'deshacer-quitar': {
            const q = quitado, viaje = db.trips.find(x => x.id === q.viaje);
            viaje[q.lista].splice(q.i, 0, q.item);
            historial(viaje, q.lista === 'plan' ? `${quien(viaje)} recuperó «${q.item.title}» en el itinerario` : `${quien(viaje)} recuperó a ${q.item.name} en el viaje`);
            quitado = null;
            $('#aviso').textContent = '';
            guardarYPintar(`[data-accion="${q.accion}"][data-id="${q.item.id}"]`);
            avisar('Deshecho.');
            break;
        }
    }
});

function copiar(texto, ok) {
    const fallo = () => avisar(`No se ha podido copiar. Cópialo a mano: ${texto}`);
    navigator.clipboard ? navigator.clipboard.writeText(texto).then(() => avisar(ok), fallo) : fallo();
}

$('#confirmar-si').addEventListener('click', () => {
    const t = viajeActual(), e = porBorrar;
    e.deleted = true;
    historial(t, `${quien(t)} borró «${e.concept}» (${dinero(splitExpense(e).total, t.currency)})`, { borrado: e.id });
    $('#dialogo-confirmar').close();
    guardar();
    pintar(false);
    avisoDeshacer(`Gasto «${e.concept}» borrado.`, `data-accion="restaurar" data-id="${e.id}"`);
});

$('#boton-gasto').addEventListener('click', () => abrirGasto(viajeActual()));

$('#principal').addEventListener('change', ev => {
    const t = viajeActual();
    if (ev.target.dataset.peso) {
        const p = t.people.find(x => x.id === ev.target.dataset.peso), v = leerNum(ev.target.value);
        if (!(v > 0)) { ev.target.value = numES(p.weight); avisar('El peso debe ser mayor que 0.'); return; }
        p.weight = v;
        guardar();
        avisar(`Peso de ${p.name}: ${numES(v)}.`);
    }
});

$('#principal').addEventListener('submit', async ev => {
    ev.preventDefault();
    const f = ev.target;
    const correoValido = s => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);

    if (f.id === 'form-invitado') {
        const nom = $('#inv-nombre'), n = nom.value.trim();
        if (!mostrarErrores(f, n ? [] : [[nom, 'Escribe tu nombre, por ejemplo «Lucía».']])) return;
        // shortcut: el invitado se reconoce por su nombre en este navegador; con servidor sería un token guardado en el móvil
        let u = db.users.find(x => x.guest && x.name.toLowerCase() === n.toLowerCase());
        if (!u) { u = { id: uid(), name: n, guest: true }; db.users.push(u); }
        entrar(u);
        return;
    }
    if (f.id === 'form-entrar') {
        const correo = $('#e-correo'), clave = $('#e-clave'), c = correo.value.trim().toLowerCase();
        const errores = [];
        if (!correoValido(c)) errores.push([correo, 'Escribe tu correo, por ejemplo «lucia@correo.es».']);
        if (!clave.value) errores.push([clave, 'Escribe tu contraseña.']);
        if (!mostrarErrores(f, errores)) return;
        const u = db.users.find(x => !x.guest && x.email === c);
        if (!u || await resumirClave(clave.value, u.salt) !== u.hash) {
            mostrarErrores(f, [[clave, 'El correo o la contraseña no son correctos.']]);
            return;
        }
        entrar(u);
        return;
    }
    if (f.id === 'form-registro') {
        const nom = $('#r-nombre'), correo = $('#r-correo'), clave = $('#r-clave'), c = correo.value.trim().toLowerCase();
        const errores = [];
        if (!nom.value.trim()) errores.push([nom, 'Escribe tu nombre.']);
        if (!correoValido(c)) errores.push([correo, 'Escribe un correo válido, por ejemplo «lucia@correo.es».']);
        else if (db.users.some(x => !x.guest && x.email === c)) errores.push([correo, 'Ya hay una cuenta con ese correo. Entra con ella arriba.']);
        if (clave.value.length < 8) errores.push([clave, 'La contraseña necesita al menos 8 caracteres.']);
        if (!mostrarErrores(f, errores)) return;
        const salt = uid() + uid();
        const u = { id: uid(), name: nom.value.trim(), email: c, salt, hash: await resumirClave(clave.value, salt) };
        db.users.push(u);
        entrar(u);
        return;
    }

    const t = viajeActual();
    if (f.id === 'form-codigo') {
        const campo = $('#c-codigo'), codigo = campo.value.replace(/[\s-]/g, '').toUpperCase();
        let error = '';
        if (!codigo) error = 'Escribe el código del viaje.';
        else if (!db.trips.some(x => x.code === codigo)) error = `No hay ningún viaje con el código «${codigo}» en este dispositivo.`;
        if (!mostrarErrores(f, error ? [[campo, error]] : [])) return;
        location.hash = `#/unirse/${codigo}`;
        return;
    }
    if (f.id === 'form-unirse') {
        const viaje = db.trips.find(x => x.code === f.dataset.codigo), u = usuario();
        const soy = f.querySelector('[name="soy"]:checked')?.value;
        const p = soy ? viaje.people.find(x => x.id === soy) : { id: uid(), name: u.name, weight: 1 };
        p.userId = u.id;
        if (!soy) viaje.people.push(p);
        historial(viaje, `${u.name} se unió al viaje con el código${soy && p.name !== u.name ? ` (como ${p.name})` : ''}`);
        guardar();
        location.hash = `#/viaje/${viaje.id}/resumen`;
        avisar(`Te has unido a «${viaje.name}».`);
        return;
    }
    if (f.id === 'form-viaje') {
        const nom = $('#v-nombre'), ini = $('#v-inicio'), fin = $('#v-fin'), pre = $('#v-presupuesto');
        const presupuesto = pre.value.trim() ? leerNum(pre.value) : null;
        const errores = [];
        if (!nom.value.trim()) errores.push([nom, 'Escribe un nombre para el viaje, por ejemplo «Oporto».']);
        if (ini.value && fin.value && fin.value < ini.value) errores.push([fin, 'La fecha de fin no puede ser anterior a la de inicio.']);
        if (presupuesto !== null && !(presupuesto > 0)) errores.push([pre, 'Escribe un presupuesto mayor que 0 o déjalo vacío.']);
        if (!mostrarErrores(f, errores)) return;
        const yoP = { id: uid(), name: usuario().name, weight: 1, userId: db.session };
        const viaje = {
            id: uid(), code: nuevoCodigo(db), name: nom.value.trim(), start: ini.value, end: fin.value, currency: $('#v-moneda').value,
            budget: presupuesto ? centimos(presupuesto) : null, people: [yoP], me: yoP.id,
            expenses: [], payments: [], plan: [], history: [], last: {}, rates: {},
        };
        historial(viaje, `${yoP.name} creó el viaje`);
        db.trips.push(viaje);
        guardar();
        location.hash = `#/viaje/${viaje.id}/grupo`;
        avisar(`Viaje «${viaje.name}» creado. Pasa el código ${viaje.code} a tu grupo.`);
    }
    if (f.id === 'form-persona') {
        const nom = $('#p-nombre'), peso = $('#p-peso'), v = leerNum(peso.value);
        const errores = [];
        if (!nom.value.trim()) errores.push([nom, 'Escribe el nombre de la persona o la familia.']);
        if (!(v > 0)) errores.push([peso, 'El peso debe ser mayor que 0, por ejemplo 1 o 2,5.']);
        if (!mostrarErrores(f, errores)) return;
        t.people.push({ id: uid(), name: nom.value.trim(), weight: v });
        historial(t, `${quien(t)} añadió a ${nom.value.trim()} al viaje`);
        guardarYPintar('#p-nombre');
        avisar(`${t.people.at(-1).name} añadido al viaje.`);
    }
    if (f.id === 'form-plan') {
        const dia = $('#i-dia'), tit = $('#i-titulo');
        const errores = [];
        if (!dia.value) errores.push([dia, 'Elige el día.']);
        if (!tit.value.trim()) errores.push([tit, 'Escribe la actividad, por ejemplo «Cena en Oviedo».']);
        if (!mostrarErrores(f, errores)) return;
        const p = { id: uid(), date: dia.value, time: $('#i-hora').value, title: tit.value.trim(), address: $('#i-dir').value.trim() };
        t.plan.push(p);
        historial(t, `${quien(t)} añadió «${p.title}» al itinerario`);
        guardarYPintar('#i-titulo');
        avisar(`«${p.title}» añadido al itinerario.`);
    }
});

window.addEventListener('hashchange', () => { if (location.hash !== '#principal') pintar(true); });
pintar(false);

// Viaje de ejemplo metido a mano en la app con cinco invitados; se carga cuando el navegador aún no tiene datos.
// Para entrar como cualquiera: «Entrar como invitado» con su nombre (Antonio, Lucía, Marcos, Sara o Diego)
function datosEjemplo() {
    return {
        trips: [
            {
                id: 'ltkdjx3v',
                code: 'TZ5JXE',
                name: 'Lisboa',
                start: '2027-02-11',
                end: '2027-02-14',
                currency: 'EUR',
                budget: 180000,
                people: [
                    { id: 'euozqy4r', name: 'Antonio', weight: 1, userId: 'wlqhp50r' },
                    { id: '8bbrxf2a', name: 'Lucía', weight: 1, userId: 'r31ob6xb' },
                    { id: 'sweaivi3', name: 'Marcos', weight: 1, userId: 'tekgxbp2' },
                    { id: 'z50x7rhv', name: 'Sara', weight: 1, userId: 'xqw6nass' },
                    { id: 'hz4izjbb', name: 'Diego', weight: 1, userId: '5mdpyqnj' },
                ],
                me: 'euozqy4r',
                expenses: [
                    {
                        id: '25zx1852',
                        concept: 'Apartamento en Alfama, 3 noches',
                        amount: 31200,
                        currency: 'EUR',
                        rate: 1,
                        payer: 'euozqy4r',
                        date: '2026-11-18',
                        mode: 'igual',
                        among: ['euozqy4r', '8bbrxf2a', 'sweaivi3', 'z50x7rhv', 'hz4izjbb'],
                        shares: {},
                        amounts: {},
                        lines: [],
                        receipt: null,
                        createdBy: 'Antonio',
                        createdAt: '2026-11-30T12:52:00.700Z',
                    },
                    {
                        id: 'jevgcn61',
                        concept: 'Vuelos Madrid–Lisboa ida y vuelta (5 billetes)',
                        amount: 44520,
                        currency: 'EUR',
                        rate: 1,
                        payer: '8bbrxf2a',
                        date: '2026-11-20',
                        mode: 'igual',
                        among: ['euozqy4r', '8bbrxf2a', 'sweaivi3', 'z50x7rhv', 'hz4izjbb'],
                        shares: {},
                        amounts: {},
                        lines: [],
                        receipt: null,
                        createdBy: 'Lucía',
                        createdAt: '2026-11-30T12:52:05.879Z',
                    },
                    {
                        id: 'g98w840i',
                        concept: 'Excursión guiada a Sintra con entradas a Pena y Regaleira (5 plazas)',
                        amount: 32500,
                        currency: 'EUR',
                        rate: 1,
                        payer: '8bbrxf2a',
                        date: '2026-11-28',
                        mode: 'igual',
                        among: ['euozqy4r', '8bbrxf2a', 'sweaivi3', 'z50x7rhv', 'hz4izjbb'],
                        shares: {},
                        amounts: {},
                        lines: [],
                        receipt: null,
                        createdBy: 'Lucía',
                        createdAt: '2026-11-30T12:52:06.595Z',
                    },
                    {
                        id: '73dljzh4',
                        concept: 'Entradas Oceanário (4, Antonio no viene)',
                        amount: 9600,
                        currency: 'EUR',
                        rate: 1,
                        payer: 'sweaivi3',
                        date: '2026-11-24',
                        mode: 'igual',
                        among: ['8bbrxf2a', 'sweaivi3', 'z50x7rhv', 'hz4izjbb'],
                        shares: {},
                        amounts: {},
                        lines: [],
                        receipt: null,
                        createdBy: 'Marcos',
                        createdAt: '2026-11-30T12:52:12.170Z',
                    },
                    {
                        id: '9sl0vunx',
                        concept: 'Entradas Monasterio de los Jerónimos y Torre de Belém (5)',
                        amount: 12500,
                        currency: 'EUR',
                        rate: 1,
                        payer: 'z50x7rhv',
                        date: '2026-11-26',
                        mode: 'igual',
                        among: ['euozqy4r', '8bbrxf2a', 'sweaivi3', 'z50x7rhv', 'hz4izjbb'],
                        shares: {},
                        amounts: {},
                        lines: [],
                        receipt: null,
                        createdBy: 'Sara',
                        createdAt: '2026-11-30T12:52:16.125Z',
                    },
                    {
                        id: '0d6du6m5',
                        concept: 'Seguro de viaje para el grupo',
                        amount: 3850,
                        currency: 'EUR',
                        rate: 1,
                        payer: 'hz4izjbb',
                        date: '2026-11-27',
                        mode: 'igual',
                        among: ['euozqy4r', '8bbrxf2a', 'sweaivi3', 'z50x7rhv', 'hz4izjbb'],
                        shares: {},
                        amounts: {},
                        lines: [],
                        receipt: null,
                        createdBy: 'Diego',
                        createdAt: '2026-11-30T12:52:21.736Z',
                    },
                    {
                        id: '67uwc7b0',
                        concept: 'Traslados en furgoneta aeropuerto–apartamento, ida y vuelta',
                        amount: 7000,
                        currency: 'EUR',
                        rate: 1,
                        payer: 'hz4izjbb',
                        date: '2026-11-29',
                        mode: 'igual',
                        among: ['euozqy4r', '8bbrxf2a', 'sweaivi3', 'z50x7rhv', 'hz4izjbb'],
                        shares: {},
                        amounts: {},
                        lines: [],
                        receipt: null,
                        createdBy: 'Diego',
                        createdAt: '2026-11-30T12:52:22.454Z',
                    },
                    {
                        id: '1cus94vp',
                        concept: 'Señal de la reserva de cena con fado (el resto se paga allí)',
                        amount: 5000,
                        currency: 'EUR',
                        rate: 1,
                        payer: 'euozqy4r',
                        date: '2026-11-29',
                        mode: 'igual',
                        among: ['euozqy4r', '8bbrxf2a', 'sweaivi3', 'z50x7rhv', 'hz4izjbb'],
                        shares: {},
                        amounts: {},
                        lines: [],
                        receipt: null,
                        createdBy: 'Antonio',
                        createdAt: '2026-11-30T12:52:25.601Z',
                    },
                ],
                payments: [],
                plan: [
                    {
                        id: 'uu50c0l6',
                        date: '2027-02-11',
                        time: '07:30',
                        title: 'Quedada en el aeropuerto',
                        address: 'Aeropuerto Adolfo Suárez Madrid-Barajas, Terminal 2',
                    },
                    { id: 'egbcycp5', date: '2027-02-11', time: '13:00', title: 'Entrada al apartamento', address: 'Rua dos Remédios 45, Lisboa' },
                    { id: '3olc8c6e', date: '2027-02-11', time: '14:00', title: 'Comida en el Time Out Market (se paga allí)', address: 'Avenida 24 de Julho 49, Lisboa' },
                    { id: 'qoa3gmxp', date: '2027-02-11', time: '21:00', title: 'Cena por el Bairro Alto (se paga allí)', address: 'Rua da Atalaia, Lisboa' },
                    { id: 'jauobpa7', date: '2027-02-14', time: '10:00', title: 'Dejar el apartamento antes de las 10:00', address: 'Rua dos Remédios 45, Lisboa' },
                    {
                        id: 'updt5ush',
                        date: '2027-02-11',
                        time: '09:40',
                        title: 'Vuelo Madrid–Lisboa (llega a las 10:05, hora de Lisboa)',
                        address: 'Aeropuerto Adolfo Suárez Madrid-Barajas, Terminal 2',
                    },
                    {
                        id: 'nzigdjvp',
                        date: '2027-02-13',
                        time: '08:45',
                        title: 'Excursión guiada a Sintra: recogida en Marquês de Pombal',
                        address: 'Praça Marquês de Pombal, Lisboa',
                    },
                    { id: 'ic6ey4if', date: '2027-02-13', time: '10:00', title: 'Visita guiada al Palacio da Pena', address: 'Estrada da Pena, Sintra' },
                    { id: '23drbzjx', date: '2027-02-13', time: '14:30', title: 'Visita guiada a la Quinta da Regaleira', address: 'Rua Barbosa du Bocage 5, Sintra' },
                    { id: 't2fozdho', date: '2027-02-13', time: '18:30', title: 'Vuelta de la excursión a Lisboa', address: 'Praça Marquês de Pombal, Lisboa' },
                    { id: 'ip9zq9q8', date: '2027-02-14', time: '17:15', title: 'Vuelo Lisboa–Madrid', address: 'Aeropuerto Humberto Delgado, Lisboa' },
                    { id: 'alqkbged', date: '2027-02-14', time: '10:30', title: 'Oceanário de Lisboa (entradas compradas)', address: 'Esplanada Dom Carlos I, Lisboa' },
                    {
                        id: 'woiupjs4',
                        date: '2027-02-14',
                        time: '10:30',
                        title: 'Antonio: tranvía 28 hasta Prazeres (se paga allí)',
                        address: 'Praça Martim Moniz, Lisboa',
                    },
                    {
                        id: 'cdnfwkqx',
                        date: '2027-02-11',
                        time: '17:00',
                        title: 'Free tour con guía por Alfama y Mouraria (propina al guía)',
                        address: 'Praça do Comércio, Lisboa',
                    },
                    { id: 'k3mqga17', date: '2027-02-12', time: '09:30', title: 'Monasterio de los Jerónimos (entradas compradas)', address: 'Praça do Império, Lisboa' },
                    { id: 'y7wkrley', date: '2027-02-12', time: '11:30', title: 'Torre de Belém (entradas compradas)', address: 'Avenida Brasília, Lisboa' },
                    { id: 'x2kj2cig', date: '2027-02-12', time: '12:30', title: 'Pastéis de Belém (se paga allí)', address: 'Rua de Belém 84, Lisboa' },
                    { id: '7tlda9nj', date: '2027-02-12', time: '16:00', title: 'Tuk-tuk por los miradores (se paga allí)', address: 'Largo de Santa Luzia, Lisboa' },
                    { id: '64yllc6k', date: '2027-02-12', time: '18:00', title: 'Atardecer en el Miradouro da Senhora do Monte', address: 'Largo Monte, Lisboa' },
                    { id: '13mbu505', date: '2027-02-11', time: '10:30', title: 'Traslado reservado al apartamento', address: 'Aeropuerto Humberto Delgado, Lisboa' },
                    { id: 'galz20d9', date: '2027-02-14', time: '14:30', title: 'Traslado reservado al aeropuerto', address: 'Rua dos Remédios 45, Lisboa' },
                    {
                        id: 'klf4h1li',
                        date: '2027-02-12',
                        time: '21:30',
                        title: 'Cena con fado en Alfama (señal pagada, el resto allí)',
                        address: 'Rua de São Miguel, Lisboa',
                    },
                    { id: 'c17j8jre', date: '2027-02-13', time: '21:00', title: 'Cena libre (cada uno lo suyo)', address: '' },
                ],
                history: [
                    { at: '2026-11-30T12:51:40.765Z', text: 'Antonio creó el viaje' },
                    { at: '2026-11-30T12:51:41.470Z', text: 'Antonio añadió a Lucía al viaje' },
                    { at: '2026-11-30T12:51:41.877Z', text: 'Antonio añadió a Marcos al viaje' },
                    { at: '2026-11-30T12:51:42.281Z', text: 'Antonio añadió a Sara al viaje' },
                    { at: '2026-11-30T12:51:42.689Z', text: 'Antonio añadió a Diego al viaje' },
                    { at: '2026-11-30T12:52:00.700Z', text: 'Antonio añadió «Apartamento en Alfama, 3 noches» (312,00\u00a0€)' },
                    { at: '2026-11-30T12:52:01.512Z', text: 'Antonio añadió «Quedada en el aeropuerto» al itinerario' },
                    { at: '2026-11-30T12:52:01.918Z', text: 'Antonio añadió «Entrada al apartamento» al itinerario' },
                    { at: '2026-11-30T12:52:02.326Z', text: 'Antonio añadió «Comida en el Time Out Market (se paga allí)» al itinerario' },
                    { at: '2026-11-30T12:52:02.735Z', text: 'Antonio añadió «Cena por el Bairro Alto (se paga allí)» al itinerario' },
                    { at: '2026-11-30T12:52:03.142Z', text: 'Antonio añadió «Dejar el apartamento antes de las 10:00» al itinerario' },
                    { at: '2026-11-30T12:52:04.764Z', text: 'Lucía se unió al viaje con el código' },
                    { at: '2026-11-30T12:52:05.879Z', text: 'Lucía añadió «Vuelos Madrid–Lisboa ida y vuelta (5 billetes)» (445,20\u00a0€)' },
                    { at: '2026-11-30T12:52:06.595Z', text: 'Lucía añadió «Excursión guiada a Sintra con entradas a Pena y Regaleira (5 plazas)» (325,00\u00a0€)' },
                    { at: '2026-11-30T12:52:07.404Z', text: 'Lucía añadió «Vuelo Madrid–Lisboa (llega a las 10:05, hora de Lisboa)» al itinerario' },
                    { at: '2026-11-30T12:52:07.813Z', text: 'Lucía añadió «Excursión guiada a Sintra: recogida en Marquês de Pombal» al itinerario' },
                    { at: '2026-11-30T12:52:08.217Z', text: 'Lucía añadió «Visita guiada al Palacio da Pena» al itinerario' },
                    { at: '2026-11-30T12:52:08.623Z', text: 'Lucía añadió «Visita guiada a la Quinta da Regaleira» al itinerario' },
                    { at: '2026-11-30T12:52:09.031Z', text: 'Lucía añadió «Vuelta de la excursión a Lisboa» al itinerario' },
                    { at: '2026-11-30T12:52:09.438Z', text: 'Lucía añadió «Vuelo Lisboa–Madrid» al itinerario' },
                    { at: '2026-11-30T12:52:11.059Z', text: 'Marcos se unió al viaje con el código' },
                    { at: '2026-11-30T12:52:12.171Z', text: 'Marcos añadió «Entradas Oceanário (4, Antonio no viene)» (96,00\u00a0€)' },
                    { at: '2026-11-30T12:52:12.984Z', text: 'Marcos añadió «Oceanário de Lisboa (entradas compradas)» al itinerario' },
                    { at: '2026-11-30T12:52:13.391Z', text: 'Marcos añadió «Antonio: tranvía 28 hasta Prazeres (se paga allí)» al itinerario' },
                    { at: '2026-11-30T12:52:15.011Z', text: 'Sara se unió al viaje con el código' },
                    { at: '2026-11-30T12:52:16.126Z', text: 'Sara añadió «Entradas Monasterio de los Jerónimos y Torre de Belém (5)» (125,00\u00a0€)' },
                    { at: '2026-11-30T12:52:16.939Z', text: 'Sara añadió «Free tour con guía por Alfama y Mouraria (propina al guía)» al itinerario' },
                    { at: '2026-11-30T12:52:17.351Z', text: 'Sara añadió «Monasterio de los Jerónimos (entradas compradas)» al itinerario' },
                    { at: '2026-11-30T12:52:17.762Z', text: 'Sara añadió «Torre de Belém (entradas compradas)» al itinerario' },
                    { at: '2026-11-30T12:52:18.174Z', text: 'Sara añadió «Pastéis de Belém (se paga allí)» al itinerario' },
                    { at: '2026-11-30T12:52:18.586Z', text: 'Sara añadió «Tuk-tuk por los miradores (se paga allí)» al itinerario' },
                    { at: '2026-11-30T12:52:18.999Z', text: 'Sara añadió «Atardecer en el Miradouro da Senhora do Monte» al itinerario' },
                    { at: '2026-11-30T12:52:20.624Z', text: 'Diego se unió al viaje con el código' },
                    { at: '2026-11-30T12:52:21.736Z', text: 'Diego añadió «Seguro de viaje para el grupo» (38,50\u00a0€)' },
                    { at: '2026-11-30T12:52:22.454Z', text: 'Diego añadió «Traslados en furgoneta aeropuerto–apartamento, ida y vuelta» (70,00\u00a0€)' },
                    { at: '2026-11-30T12:52:23.261Z', text: 'Diego añadió «Traslado reservado al apartamento» al itinerario' },
                    { at: '2026-11-30T12:52:23.670Z', text: 'Diego añadió «Traslado reservado al aeropuerto» al itinerario' },
                    { at: '2026-11-30T12:52:25.601Z', text: 'Antonio añadió «Señal de la reserva de cena con fado (el resto se paga allí)» (50,00\u00a0€)' },
                    { at: '2026-11-30T12:52:26.416Z', text: 'Antonio añadió «Cena con fado en Alfama (señal pagada, el resto allí)» al itinerario' },
                    { at: '2026-11-30T12:52:26.823Z', text: 'Antonio añadió «Cena libre (cada uno lo suyo)» al itinerario' },
                ],
                last: { payer: 'euozqy4r', currency: 'EUR', among: null },
                rates: {},
            },
        ],
        users: [
            { id: 'wlqhp50r', name: 'Antonio', guest: true },
            { id: 'r31ob6xb', name: 'Lucía', guest: true },
            { id: 'tekgxbp2', name: 'Marcos', guest: true },
            { id: 'xqw6nass', name: 'Sara', guest: true },
            { id: '5mdpyqnj', name: 'Diego', guest: true },
        ],
        session: null,
    };
}
