// Informe diario: vista, ajustes y notificaciones push en el navegador.
// El servidor genera el informe a las 08:30 (Madrid) a partir del archivo de SolarMAN; aqui solo se
// lee con la clave maestra de siempre (misma puerta que el resto del Worker). El permiso de
// notificaciones se pide unicamente al pulsar "Activar".
import { INDEXADA_POR_DEFECTO } from "./mercado-datos.js";

const FECHA = /^\d{4}-\d{2}-\d{2}$/;
const SENALES = { solar: "Sol", casa: "Casa", compra: "Compra", venta: "Venta", carga: "Carga batería", descarga: "Descarga batería" };
const ESTADOS = { ok: ["ok", "Completo"], parcial: ["parcial", "Parcial"], sin_datos: ["fallo", "Sin datos"], error: ["fallo", "Error"] };
const ENTREGA = { enviado: "aviso enviado", pendiente: "aviso pendiente de reintento", fallido: "aviso no entregado", sin_vapid: "avisos sin configurar en el servidor", desactivado: "avisos desactivados", sin_suscripciones: "sin dispositivos suscritos", no_aplica: "" };

const escapar = (t) => String(t ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const numero = (t) => {
  const limpio = String(t ?? "").trim().replace(",", ".");
  return limpio === "" ? null : Number(limpio);
};

export function fechaDeHash(hash) {
  const m = /^#informe=(.+)$/.exec(hash || "");
  return m && FECHA.test(m[1]) ? m[1] : null;
}

const fechaLarga = (f) => (FECHA.test(f || "") ? new Date(`${f}T12:00:00Z`).toLocaleDateString("es-ES", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long", year: "numeric" }) : "");

/** Estado de lo necesario para recibir push. En iPhone: iOS 16.4+ y app instalada en la pantalla de inicio. */
export function capacidadPush({ ua = "", standalone = false, seguro = true, serviceWorker = true, notification = true, pushManager = true, permiso = "default" } = {}) {
  const r = (estado, mensaje) => ({ estado, mensaje });
  const ios = /iPhone|iPad|iPod/.test(ua);
  if (ios) {
    const v = /OS (\d+)[_.](\d+)/.exec(ua);
    if (v && (Number(v[1]) < 16 || (Number(v[1]) === 16 && Number(v[2]) < 4))) return r("version", "Las notificaciones web en iPhone necesitan iOS 16.4 o posterior. Actualiza el iPhone para activarlas.");
    if (!standalone) return r("instalar", "En iPhone hay que instalar la web: abre esta página en Safari, pulsa Compartir y elige «Añadir a pantalla de inicio». Después abre Solar Monitor desde ese icono y vuelve aquí (iOS 16.4 o posterior).");
  }
  if (!seguro || !serviceWorker || !notification || !pushManager) return r("sin_soporte", "Este navegador no permite notificaciones push de una web (hace falta HTTPS, service worker, Notification y PushManager). El informe se puede leer igualmente aquí.");
  if (permiso === "denied") return r("denegado", "Las notificaciones están bloqueadas para esta web. En el iPhone: Ajustes › Notificaciones › Solar Monitor (o Ajustes › Apps › Safari › Avisos) y permítelas; luego vuelve aquí y pulsa Activar.");
  return r("ok", permiso === "granted" ? "Permiso concedido." : "Aún no se ha pedido permiso: se pedirá solo cuando pulses Activar.");
}

export function claveABytes(b64url) {
  const limpio = b64url.replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(atob(limpio.padEnd(Math.ceil(limpio.length / 4) * 4, "=")), (c) => c.charCodeAt(0));
}

/** Convierte los valores crudos del formulario en el cuerpo que valida el servidor. */
export function configDeFormulario(v) {
  const consentimiento = v.consentimiento === true;
  const lat = numero(v.lat);
  const lon = numero(v.lon);
  const config = {
    consentimiento,
    activo: consentimiento && v.activo === true,
    pushActivo: consentimiento && v.pushActivo === true,
    ubicacion: lat === null && lon === null ? null : { lat, lon },
    tarifa: null,
  };
  if (v.tipo) {
    const t = { tipo: v.tipo === "indexada_ree" ? "indexada" : v.tipo, desde: v.desde || null, hasta: v.hasta || null, fuente: v.fuente || "" };
    if (v.tipo === "plana") t.precio = numero(v.precio);
    if (v.tipo === "periodos") Object.assign(t, { P1: numero(v.p1), P2: numero(v.p2), P3: numero(v.p3) });
    if (v.tipo === "indexada") {
      t.aceptaEstimacion = v.aceptaEstimacion === true;
      if (t.aceptaEstimacion) t.mediaHistorica = { P1: numero(v.p1), P2: numero(v.p2), P3: numero(v.p3) };
    }
    if (v.tipo === "indexada_ree") {
      t.aceptaEstimacion = v.aceptaEstimacion === true;
      t.mercado = { suplemento: numero(v.suplemento), peajes: {
        P1: numero(v.peajeP1), P2: numero(v.peajeP2), P3: numero(v.peajeP3),
      } };
    }
    config.tarifa = t;
  }
  return config;
}

// ---------------------------------------------------------------- Pintado

// Un canal con huecos nunca se muestra como 100 %.
const porcentaje = (c) => {
  const p = Math.round((c ?? 0) * 1000) / 10;
  return (c >= 1 ? 100 : Math.min(p, 99.9)).toLocaleString("es-ES");
};
const num = (n) => Number(n ?? 0).toLocaleString("es-ES", { maximumFractionDigits: 2 });
const trio = (t) => `sol ${num(t?.solar)} kWh · casa ${num(t?.casa)} kWh · compra ${num(t?.compra)} kWh`;

function htmlMes(mes) {
  if (!mes) return "";
  const comp = mes.comparable;
  const completos = mes.diasCompletos > 0 ? `${mes.diasCompletos} de ${mes.diasTranscurridos} días` : `sin días completos (0 de ${mes.diasTranscurridos} días)`;
  return `<section class="informe-bloque"><h4>Mes en curso</h4>
  <p>Acumulado observado de ${completos} con cobertura completa: ${trio(mes.actual)}. No es el mes completo ni una factura.</p>
  ${comp ? `<p>Frente a ${escapar(comp.mesAnteriorClave)}, solo en los mismos ${comp.diasIguales} días completos: ahora ${trio(comp.mesActual)}; antes ${trio(comp.mesAnterior)}.</p>` : ""}
  ${mes.aviso ? `<p class="ayuda">${escapar(mes.aviso)}</p>` : ""}</section>`;
}

function htmlComparacion(c) {
  if (!c?.metricas) return "";
  const filas = Object.entries(c.metricas).filter(([k]) => SENALES[k]).map(([k, m]) => `<li>${SENALES[k]}: hoy ${num(m.actual)} kWh frente a una mediana de ${num(m.referencia)} kWh (${m.difKwh >= 0 ? "+" : ""}${num(m.difKwh)} kWh${m.difPct === null || m.difPct === undefined ? "" : `, ${m.difPct >= 0 ? "+" : ""}${m.difPct} %`})</li>`).join("");
  return `<section class="informe-bloque"><h4>Frente a días parecidos</h4>
  <p class="ayuda">Mediana de días ${c.tipoDia === "finde" ? "de fin de semana o festivo" : "laborables"} con cobertura completa: ${(c.dias || []).map(escapar).join(", ")}.</p><ul>${filas}</ul></section>`;
}

const lista = (items) => (items.length ? `<ul>${items.map((i) => `<li>${escapar(i)}</li>`).join("")}</ul>` : "");

function htmlPrecios(p) {
  if (!p) return "";
  if (!p.horas?.length) return `<section class="informe-bloque"><h4>Precios de la luz</h4><p>Precios REE no disponibles. ${escapar(p.error || "Se reintentará su consulta; no se usan precios cero ni medias antiguas.")}</p></section>`;
  const dia = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Madrid", year: "numeric", month: "2-digit", day: "2-digit" });
  const hora = new Intl.DateTimeFormat("es-ES", { timeZone: "Europe/Madrid", hour: "2-digit", minute: "2-digit", timeZoneName: "shortOffset" });
  const precio = (v) => Number.isFinite(v) ? v.toLocaleString("es-ES", { minimumFractionDigits: 4, maximumFractionDigits: 4 }) : "—";
  const dias = new Map();
  for (const fila of p.horas) {
    const fecha = dia.format(fila[0]);
    if (!dias.has(fecha)) dias.set(fecha, []);
    dias.get(fecha).push(fila);
  }
  const modelo = p.tarifa?.mercado;
  return `<section class="informe-bloque"><h4>Precios de la luz</h4>
    <p>Mercado: REE, media de los cuatro cuartos de cada hora. Compra: estimación de Octopus Flexi, no precio contractual verificado.</p>
    <p class="ayuda">Consulta: ${escapar(p.consultado ? new Date(p.consultado).toLocaleString("es-ES", { timeZone: "Europe/Madrid" }) : "sin fecha")} (Madrid). ${escapar(p.tarifa?.fuente || "")}</p>
    ${modelo ? `<p class="ayuda">Supuestos sin impuestos: suplemento ${precio(modelo.suplemento)} €/kWh; peajes y cargos P1 ${precio(modelo.peajes.P1)}, P2 ${precio(modelo.peajes.P2)}, P3 ${precio(modelo.peajes.P3)} €/kWh. La compra estimada incluye impuesto eléctrico (5,1127 %) e IVA (21 %), no potencia ni alquiler.</p>` : ""}
    ${p.estado !== "disponible" ? '<p class="ayuda">Faltan precios de algunas horas solicitadas; no se rellenan con cero ni con medias históricas.</p>' : ""}
    ${[...dias].map(([fecha, filas]) => `<details ${fecha === p.hasta ? "open" : ""}><summary>${escapar(fechaLarga(fecha))} · ${filas.length} horas con precio</summary>
    <div class="tabla-envoltorio"><table class="tabla"><caption>Precios del ${escapar(fecha)} en €/kWh</caption><thead><tr><th scope="col">Hora Madrid</th><th scope="col">Mercado sin impuestos</th><th scope="col">Compra estimada con impuestos</th></tr></thead>
    <tbody>${filas.map(([t, spot, estimado]) => `<tr><th scope="row">${escapar(hora.format(t))}</th><td class="numero">${precio(spot)}</td><td class="numero">${precio(estimado)}</td></tr>`).join("")}</tbody></table></div></details>`).join("")}
    </section>`;
}

export function htmlInforme(i) {
  const [clase, rotulo] = ESTADOS[i.estado] || ["fallo", "Desconocido"];
  const cobertura = Object.entries(i.cobertura || {})
    .filter(([k]) => SENALES[k])
    .map(([k, c]) => `<li><span>${SENALES[k]}</span> <b>${porcentaje(c)} %</b></li>`)
    .join("");
  const coste = i.coste?.estado === "no_disponible" ? `Coste no disponible: ${i.coste.motivo ?? ""}` : i.coste ? `${i.coste.estado === "estimado" ? "Estimación del coste" : "Coste de la energía comprada"}${i.coste.parcial ? (i.coste.minimo === false ? ", solo datos observados" : ", al menos") : ""}: ≈ ${(i.coste.euros ?? 0).toLocaleString("es-ES", { minimumFractionDigits: 2 })} €${i.coste.aviso ? ` (${i.coste.aviso})` : ""}` : "";
  const hoy = i.hoy;
  const energia = (clave) => {
    const e = i.energia?.[clave];
    return Number.isFinite(e?.kwh) ? `${e.minimo ? "≥ " : ""}${num(e.kwh)} kWh` : "—";
  };
  const precio = Number.isFinite(i.coste?.euros) && i.coste.estado !== "no_disponible"
    ? `${i.coste.parcial && i.coste.minimo !== false ? "≥ " : "≈ "}${i.coste.euros.toLocaleString("es-ES", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`
    : "—";
  const formatoImporte = new Intl.NumberFormat("es-ES", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const formatoUnitario = new Intl.NumberFormat("es-ES", { minimumFractionDigits: 6, maximumFractionDigits: 6 });
  const costeBase = precio !== "—" && Number.isFinite(i.coste?.eurosSinImpuestos)
    ? `${i.coste.parcial && i.coste.minimo !== false ? "≥ " : "≈ "}${formatoImporte.format(i.coste.eurosSinImpuestos)} € sin impuestos`
    : "";
  const unitario = i.coste?.precioUnitario;
  const lineaTarifa = Number.isFinite(unitario?.sinImpuestos) && Number.isFinite(unitario?.conImpuestos)
    ? `Tarifa fija: ${formatoUnitario.format(unitario.sinImpuestos)} €/kWh sin impuestos · ${formatoUnitario.format(unitario.conImpuestos)} €/kWh con impuestos.`
    : "";
  const cifras = [["Consumiste", energia("casa")], ["Compraste", energia("compra")], ["Coste de energía", precio]];
  const relevante = (i.conclusiones || []).find((c) => c.tipo === "aviso") || (i.conclusiones || []).find((c) => c.tipo === "patron");
  return `
<header class="informe-cabecera">
  <h3>${escapar(fechaLarga(i.fecha) || i.fecha)}</h3>
  <p><span class="insignia insignia-${clase}">${rotulo}</span> <span class="insignia">${escapar(i.fuente?.nombre ?? "Fuente desconocida")}</span>${i.fuente?.datadis ? "" : ' <span class="insignia">Sin Datadis</span>'}</p>
  <dl class="informe-cifras">${cifras.map(([nombre, valor]) => `<div><dt>${nombre}</dt><dd>${valor}</dd></div>`).join("")}</dl>
  ${precio !== "—" ? `<p class="ayuda">${costeBase ? `${costeBase} · la cifra principal incluye impuestos. ` : ""}Solo energía comprada, no la factura completa.</p>` : ""}
  ${lineaTarifa ? `<p class="ayuda">${lineaTarifa}</p>` : ""}
  ${relevante ? `<p class="informe-observacion">${escapar(relevante.texto)}</p>` : ""}
</header>
<details class="por-horas informe-desglose"><summary>Ver desglose</summary>
<p class="ayuda">El servidor prepara el informe a partir de las 08:30 (Madrid). Generado el ${escapar(i.generado ? new Date(i.generado).toLocaleString("es-ES") : "—")}${i.actualizado ? ` · actualizado el ${escapar(new Date(i.actualizado).toLocaleString("es-ES"))}` : ""}${i.horasEsperadas ? ` · día de ${i.horasEsperadas} h` : ""}. ${escapar(i.fuente?.nota ?? "")}</p>
<section class="informe-bloque"><h4>Datos del día</h4>
  ${(i.conclusiones || []).filter((c) => c !== relevante).map((c) => `<p class="informe-${escapar(c.tipo)}">${escapar(c.texto)}</p>`).join("")}
  ${coste ? `<p>${escapar(coste)}</p>` : ""}
</section>
${htmlPrecios(i.precios)}
${htmlComparacion(i.comparacion)}
${htmlMes(i.mes)}
<section class="informe-bloque"><h4>Cobertura de datos</h4><ul class="informe-cobertura">${cobertura}</ul></section>
<section class="informe-bloque"><h4>Recomendación para hoy</h4>
  ${hoy ? `<p>${escapar(hoy.texto ?? "")}</p>${hoy.nota ? `<p class="ayuda">${escapar(hoy.nota)}</p>` : ""}${lista(hoy.recomendaciones?.slice(1) ?? [])}` : "<p>Sin recomendación para hoy.</p>"}
</section></details>`;
}

const formatoFecha = new Intl.DateTimeFormat("es-ES", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" });

export function htmlOpcionesInforme(informes) {
  return informes.map(({ fecha }) => `<option value="${escapar(fecha)}">${escapar(formatoFecha.format(new Date(`${fecha}T12:00:00Z`)))}</option>`).join("");
}

// ---------------------------------------------------------------- Push (dependencias inyectadas)

const mensajeDe = async (r) => (await r.json().catch(() => ({}))).error || `Error ${r.status}`;

// Endpoint del registro antiguo de este dispositivo mientras una rotacion de clave VAPID no termina.
export const CLAVE_PENDIENTE = "solar-informe-push-pendiente";
const mismaClave = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
const seguro = (f) => {
  try {
    return f();
  } catch {
    return null;
  }
};

export async function activarPush({ notification, registro, pedir, clave, almacen = null }) {
  if (notification.permission === "denied") return { estado: "denegado", mensaje: "Las notificaciones están bloqueadas en los ajustes del dispositivo." };
  const permiso = notification.permission === "granted" ? "granted" : await notification.requestPermission();
  if (permiso !== "granted") return { estado: "denegado", mensaje: "No se ha concedido el permiso de notificaciones." };
  const leer = () => seguro(() => almacen?.getItem(CLAVE_PENDIENTE)) || null;
  const guardar = (endpoint) => seguro(() => (endpoint ? almacen?.setItem(CLAVE_PENDIENTE, endpoint) : almacen?.removeItem(CLAVE_PENDIENTE)));

  const previa = await registro.pushManager.getSubscription();
  const esperada = claveABytes(clave);
  const actual = previa?.options?.applicationServerKey;
  const igual = !!actual && mismaClave(new Uint8Array(actual.buffer ?? actual), esperada);
  let viejo = leer();
  if (previa && igual) return registrar(previa, false);

  // Tras rotar la clave VAPID la suscripcion antigua ya no vale. Se apunta su endpoint antes de darla de
  // baja para poder reemplazarla en el servidor (sin gastar una plaza) aunque falle algun paso.
  if (previa) {
    const anterior = viejo;
    viejo = previa.endpoint;
    guardar(viejo);
    const baja = await Promise.resolve(previa.unsubscribe()).catch(() => false);
    if (!baja) {
      guardar(anterior);
      return { estado: "error", mensaje: "No se ha podido dar de baja la suscripción anterior de este dispositivo. Inténtalo de nuevo." };
    }
  }
  let sub;
  try {
    sub = await registro.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: esperada });
  } catch (e) {
    return { estado: "error", mensaje: `No se ha podido crear la suscripción: ${e?.message || "error del navegador"}. Al volver a pulsar Activar se reintentará y se limpiará el registro antiguo.` };
  }
  return registrar(sub, true);

  async function registrar(suscripcion, nueva) {
    const cuerpo = { suscripcion: suscripcion.toJSON() };
    if (viejo && viejo !== suscripcion.endpoint) cuerpo.reemplaza = viejo;
    const r = await pedir("/informe/suscripcion", { method: "PUT", body: JSON.stringify(cuerpo) });
    if (!r.ok) {
      const mensaje = await mensajeDe(r);
      if (nueva) await Promise.resolve(suscripcion.unsubscribe()).catch(() => {});
      return { estado: "error", mensaje };
    }
    guardar(null);
    return { estado: "activo", mensaje: "Notificaciones activadas en este dispositivo." };
  }
}

export async function desactivarPush({ registro, pedir, almacen = null }) {
  const sub = await registro.pushManager.getSubscription();
  const pendiente = seguro(() => almacen?.getItem(CLAVE_PENDIENTE)) || null;
  const endpoints = [...new Set([sub?.endpoint, pendiente].filter(Boolean))];
  if (!endpoints.length) return { estado: "inactivo", mensaje: "Este dispositivo no estaba suscrito." };
  for (const endpoint of endpoints) {
    const r = await pedir("/informe/suscripcion", { method: "DELETE", body: JSON.stringify({ endpoint }) });
    if (!r.ok) return { estado: "error", mensaje: `El servidor no ha podido quitar la suscripción: ${await mensajeDe(r)}` };
  }
  seguro(() => almacen?.removeItem(CLAVE_PENDIENTE));
  if (sub) await sub.unsubscribe();
  return { estado: "inactivo", mensaje: "Notificaciones desactivadas en este dispositivo." };
}

export async function probarPush({ registro, pedir }) {
  const sub = await registro.pushManager.getSubscription();
  if (!sub) return { estado: "sin_suscripcion", mensaje: "Primero activa las notificaciones en este dispositivo." };
  const r = await pedir("/informe/prueba", { method: "POST", body: JSON.stringify({ endpoint: sub.endpoint }) });
  return r.ok ? { estado: "enviada", mensaje: "Prueba enviada. La entrega depende del dispositivo y de la red; puede tardar." } : { estado: "error", mensaje: await mensajeDe(r) };
}

export async function generarPorFases({ pedir, esperar = (ms) => new Promise((r) => setTimeout(r, ms)), alProgreso = () => {} }) {
  const solicitud = await pedir("/informe/generar?fases=1", { method: "POST", body: "{}" });
  if (!solicitud.ok) return { estado: "error", mensaje: `No se ha podido preparar: ${await mensajeDe(solicitud)}` };
  const aceptada = await solicitud.json();
  if (["ok", "parcial"].includes(aceptada.estado)) return { estado: "generado", mensaje: "Informe generado." };
  if (aceptada.estado !== "preparando") return { estado: "error", mensaje: "El servidor no ha podido preparar un informe con datos. Consulta su estado e inténtalo de nuevo más tarde." };
  for (let i = 0; i < 12; i++) {
    alProgreso("Preparando el informe por fases… Puedes cerrar la página: el servidor continuará.");
    await esperar(2000);
    const r = await pedir("/informe/avanzar", { method: "POST", body: "{}" });
    if (!r.ok) return { estado: "error", mensaje: `La preparación no ha terminado: ${await mensajeDe(r)}` };
    const paso = await r.json();
    if ((paso.fase === "informe" && paso.resultado === "preparado") || paso.fase === "aviso" || paso.resultado === "completo") {
      return { estado: "generado", mensaje: "Informe preparado. Consulta su cobertura y los avisos sobre datos incompletos." };
    }
    if (paso.resultado === "agotado") return { estado: "error", mensaje: "La preparación se ha detenido tras varios fallos. Vuelve a pulsar Generar para reintentar." };
  }
  return { estado: "preparando", mensaje: "El servidor sigue preparando el informe. Vuelve a abrir esta pestaña en unos minutos." };
}

// ---------------------------------------------------------------- Enlace con la pagina

export function iniciarInforme({ $, pedirNube, hayNube, abrirPestana }) {
  let configCargada = null;
  let seleccionada = null;
  let informesGuardados = [];
  let fechas = [];
  let lectura = 0;
  let carga = 0;
  const pedir = (ruta, op) => pedirNube(ruta, op);
  const decir = (id, texto) => ($(id).textContent = texto);
  const valores = () => ({
    consentimiento: $("informeConsentimiento").checked,
    activo: $("informeActivo").checked,
    pushActivo: $("informePushActivo").checked,
    lat: $("informeLat").value,
    lon: $("informeLon").value,
    tipo: $("informeTipo").value,
    desde: $("informeDesde").value,
    hasta: $("informeHasta").value,
    fuente: $("informeFuente").value,
    precio: $("informePrecio").value,
    p1: $("informeP1").value,
    p2: $("informeP2").value,
    p3: $("informeP3").value,
    aceptaEstimacion: $("informeAcepta").checked,
    suplemento: $("informeSuplemento").value,
    peajeP1: $("informePeajeP1").value,
    peajeP2: $("informePeajeP2").value,
    peajeP3: $("informePeajeP3").value,
  });

  function mostrarTipo() {
    const t = $("informeTipo").value;
    $("informeCampoPlana").hidden = t !== "plana";
    $("informeCampoPeriodos").hidden = t !== "periodos" && !(t === "indexada" && $("informeAcepta").checked);
    $("informeCampoIndexada").hidden = t !== "indexada" && t !== "indexada_ree";
    $("informeCampoMercado").hidden = t !== "indexada_ree";
    $("informeCampoTarifa").hidden = !t;
  }

  function rellenar(c) {
    $("informeConsentimiento").checked = c.consentimiento;
    $("informeActivo").checked = c.activo;
    $("informePushActivo").checked = c.pushActivo;
    $("informeLat").value = c.ubicacion?.lat ?? "";
    $("informeLon").value = c.ubicacion?.lon ?? "";
    const t = c.tarifa;
    $("informeTipo").value = t?.mercado ? "indexada_ree" : t?.tipo ?? "";
    $("informeDesde").value = t?.desde ?? "";
    $("informeHasta").value = t?.hasta ?? "";
    $("informeFuente").value = t?.fuente ?? "";
    $("informePrecio").value = t?.precio ?? "";
    const p = t?.tipo === "indexada" ? t.mediaHistorica : t;
    $("informeP1").value = p?.P1 ?? "";
    $("informeP2").value = p?.P2 ?? "";
    $("informeP3").value = p?.P3 ?? "";
    $("informeAcepta").checked = t?.aceptaEstimacion === true;
    const mercado = t?.mercado ?? INDEXADA_POR_DEFECTO;
    $("informeSuplemento").value = mercado.suplemento;
    $("informePeajeP1").value = mercado.peajes.P1;
    $("informePeajeP2").value = mercado.peajes.P2;
    $("informePeajeP3").value = mercado.peajes.P3;
    mostrarTipo();
  }

  const entornoPush = () => ({
    notification: globalThis.Notification,
    registro: null,
    pedir,
    clave: configCargada?.vapid?.publica,
    almacen: seguro(() => globalThis.localStorage),
  });
  const registro = () => navigator.serviceWorker.ready;

  function capacidad() {
    return capacidadPush({
      ua: navigator.userAgent,
      standalone: navigator.standalone === true || matchMedia("(display-mode: standalone)").matches,
      seguro: window.isSecureContext,
      serviceWorker: "serviceWorker" in navigator,
      notification: "Notification" in window,
      pushManager: "PushManager" in window,
      permiso: "Notification" in window ? Notification.permission : "default",
    });
  }

  function pintarCapacidad() {
    const c = capacidad();
    decir("informeCapacidad", c.mensaje);
    const puede = c.estado === "ok" && configCargada?.vapid?.disponible;
    for (const id of ["informeActivarPush", "informeProbarPush", "informeQuitarPush"]) $(id).disabled = !puede;
    if (c.estado === "ok" && configCargada && !configCargada.vapid.disponible) decir("informeCapacidad", `${c.mensaje} El servidor aún no tiene claves VAPID: ${configCargada.vapid.error}`);
  }

  function pintarSelector() {
    const indice = fechas.findIndex((e) => e.fecha === seleccionada);
    $("informeIndice").hidden = !fechas.length;
    $("informeFecha").value = seleccionada ?? "";
    $("informeAnterior").disabled = indice < 0 || indice + 1 >= fechas.length;
    $("informeSiguiente").disabled = indice <= 0;
    const entrega = ENTREGA[fechas[indice]?.push?.estado] ?? "";
    $("informeEntrega").hidden = !entrega;
    decir("informeEntrega", entrega);
  }

  function prepararSelector(fecha) {
    // Conserva también el enlace de una notificación aunque el día ya no esté en el índice.
    fechas = fecha && !informesGuardados.some((e) => e.fecha === fecha)
      ? [...informesGuardados, { fecha }].sort((a, b) => b.fecha.localeCompare(a.fecha))
      : informesGuardados;
    $("informeFecha").innerHTML = htmlOpcionesInforme(fechas);
  }

  async function abrirFecha(fecha) {
    seleccionada = fecha;
    pintarSelector();
    const turno = ++lectura;
    const vista = $("informeVista");
    vista.setAttribute("aria-busy", "true");
    vista.innerHTML = '<p class="ayuda">Cargando informe…</p>';
    let html;
    try {
      const r = await pedir(`/informe/ver?fecha=${encodeURIComponent(fecha)}`);
      if (r.status === 404) html = `<p class="aviso">No hay informe del ${escapar(fecha)} todavía. Se genera cada día a las 08:30 (hora de Madrid) si el informe está activado; la entrega puede retrasarse.</p>`;
      else if (!r.ok) html = `<p class="aviso">No se ha podido leer el informe: ${escapar(await mensajeDe(r))}</p>`;
      else html = htmlInforme(await r.json());
    } catch (error) {
      html = `<p class="aviso">No se ha podido leer el informe: ${escapar(error.message)}</p>`;
    }
    // Al navegar deprisa, una respuesta antigua nunca reemplaza la fecha elegida.
    if (turno !== lectura) return;
    vista.innerHTML = html;
    vista.removeAttribute("aria-busy");
  }

  async function cargar() {
    const intento = ++carga;
    const vista = $("informeVista");
    if (!hayNube()) {
      ++lectura;
      vista.removeAttribute("aria-busy");
      vista.innerHTML = '<p class="aviso">Para ver los informes configura la dirección del Worker y la clave maestra en Ajustes (icono de la cabecera): es la misma puerta que usa el resto de la nube.</p>';
      $("informeIndice").hidden = true;
      $("informeAjustes").hidden = true;
      return;
    }
    $("informeAjustes").hidden = false;
    try {
      const [rc, ri] = await Promise.all([pedir("/informe/config"), pedir("/informe/indice")]);
      if (!rc.ok || !ri.ok) throw new Error(await mensajeDe(rc.ok ? ri : rc));
      const [config, { informes, trabajo }] = await Promise.all([rc.json(), ri.json()]);
      if (intento !== carga) return;
      configCargada = config;
      rellenar(configCargada.config);
      pintarCapacidad();
      if (trabajo?.estado === "error") decir("informeEstadoAjustes", `${trabajo.error} Pulsa Generar para reintentar.`);
      else if (trabajo?.estado === "preparando" && trabajo.fase !== "aviso") decir("informeEstadoAjustes", "El servidor está preparando el informe por fases.");
      informesGuardados = (informes ?? []).filter((e) => FECHA.test(e.fecha) && Number.isFinite(Date.parse(e.fecha)))
        .sort((a, b) => b.fecha.localeCompare(a.fecha));
      const fecha = fechaDeHash(location.hash) || (informesGuardados.some((e) => e.fecha === seleccionada) ? seleccionada : informesGuardados[0]?.fecha) || null;
      prepararSelector(fecha);
      if (fecha) await abrirFecha(fecha);
      else {
        ++lectura;
        seleccionada = null;
        pintarSelector();
        vista.removeAttribute("aria-busy");
        vista.innerHTML = `<p class="aviso">Todavía no hay ningún informe. ${configCargada.config.activo ? "El primero llegará tras las 08:30 (hora de Madrid)." : "El informe está desactivado: configúralo y actívalo abajo."}</p>`;
      }
    } catch (error) {
      if (intento !== carga) return;
      ++lectura;
      vista.removeAttribute("aria-busy");
      vista.innerHTML = `<p class="aviso">No se ha podido conectar con el servidor de informes: ${escapar(error.message)}</p>`;
    }
  }

  function navegar(fecha) {
    if (!fechas.some((e) => e.fecha === fecha)) return;
    if (fechaDeHash(location.hash)) history.replaceState(history.state, "", `#informe=${fecha}`);
    return abrirFecha(fecha);
  }
  function mover(delta) {
    const indice = fechas.findIndex((e) => e.fecha === seleccionada);
    if (indice >= 0) return navegar(fechas[indice + delta]?.fecha);
  }
  $("informeAnterior").addEventListener("click", () => mover(1));
  $("informeSiguiente").addEventListener("click", () => mover(-1));
  $("informeFecha").addEventListener("change", (e) => navegar(e.target.value));
  $("informeTipo").addEventListener("change", mostrarTipo);
  $("informeAcepta").addEventListener("change", mostrarTipo);

  $("informeGuardar").addEventListener("click", async () => {
    decir("informeEstadoAjustes", "Guardando…");
    try {
      const r = await pedir("/informe/config", { method: "PUT", body: JSON.stringify(configDeFormulario(valores())) });
      decir("informeEstadoAjustes", r.ok ? "Configuración guardada en el servidor." : `No se ha guardado: ${await mensajeDe(r)}`);
      if (r.ok) await cargar();
    } catch (error) {
      decir("informeEstadoAjustes", `No se ha guardado: ${error.message}`);
    }
  });

  $("informeUsarUbicacion").addEventListener("click", () => {
    if (!navigator.geolocation) return decir("informeEstadoAjustes", "Este navegador no da la ubicación; escribe latitud y longitud a mano.");
    navigator.geolocation.getCurrentPosition(
      (p) => {
        $("informeLat").value = p.coords.latitude.toFixed(2);
        $("informeLon").value = p.coords.longitude.toFixed(2);
        decir("informeEstadoAjustes", "Ubicación aproximada rellenada (2 decimales, unos 1 km). Pulsa Guardar.");
      },
      () => decir("informeEstadoAjustes", "No se ha podido obtener la ubicación; escribe latitud y longitud a mano."),
      { maximumAge: 600000, timeout: 10000 }
    );
  });

  $("informeGenerar").addEventListener("click", async () => {
    $("informeGenerar").disabled = true;
    decir("informeEstadoAjustes", "Preparando el informe de ayer…");
    try {
      const r = await generarPorFases({ pedir, alProgreso: (texto) => decir("informeEstadoAjustes", texto) });
      if (r.estado === "generado") await cargar();
      decir("informeEstadoAjustes", r.mensaje);
    } catch (error) {
      decir("informeEstadoAjustes", `No se ha podido generar: ${error.message}`);
    } finally {
      $("informeGenerar").disabled = false;
    }
  });

  const accionPush = (id, fn) =>
    $(id).addEventListener("click", async () => {
      decir("informeEstadoPush", "Un momento…");
      try {
        const r = await fn({ ...entornoPush(), registro: await registro() });
        decir("informeEstadoPush", r.mensaje);
      } catch (error) {
        decir("informeEstadoPush", `No se ha podido: ${error.message}`);
      }
      pintarCapacidad();
    });
  accionPush("informeActivarPush", activarPush);
  accionPush("informeQuitarPush", desactivarPush);
  accionPush("informeProbarPush", probarPush);

  navigator.serviceWorker?.addEventListener("message", (e) => {
    const fecha = e.data?.tipo === "abrir-informe" && FECHA.test(e.data.fecha || "") ? e.data.fecha : null;
    if (!fecha) return;
    seleccionada = fecha;
    abrirPestana(`informe=${fecha}`);
  });
  mostrarTipo();
  return { cargar, mostrar: cargar };
}
