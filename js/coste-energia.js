// Coste de flujos de red medidos en intervalos [desde, hasta). No toca
// localStorage, la red ni la batería; los precios ya vienen en EUR/kWh.
import { periodoTarifa } from "./datos.js";
import { INDEXADA_POR_DEFECTO } from "./mercado-datos.js";
import { IMPUESTO_ELECTRICO, IVA } from "./asesor/tarifa.js";

const HORA = 3_600_000;

const PERIODOS = ["P1", "P2", "P3"];
const madrid = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Europe/Madrid", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
});
const partesMadrid = (t) => Object.fromEntries(
  madrid.formatToParts(t).filter((p) => p.type !== "literal").map((p) => [p.type, Number(p.value)])
);
const marca = (t) => t instanceof Date || typeof t === "number" ? +t : typeof t === "string" ? Date.parse(t) : NaN;
const sueloHora = (t) => Math.floor(t / HORA) * HORA;
const energiaValida = (x) => Number.isFinite(x) && x >= 0;
const precioValido = (x) => Number.isFinite(x);
const fechaISO = (p) => `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;
export function claveDiaMadrid(instante) {
  const ms = marca(instante);
  return Number.isFinite(ms) ? fechaISO(partesMadrid(ms)) : null;
}

/** Medianoche peninsular para una fecha de calendario ISO, incluidos cambios CET/CEST. */
export function inicioDiaMadrid(fecha) {
  if (typeof fecha !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return null;
  const utc = Date.parse(`${fecha}T00:00:00Z`);
  if (!Number.isFinite(utc)) return null;
  for (const desplazamiento of [1, 2]) {
    const t = utc - HORA * desplazamiento;
    const p = partesMadrid(t);
    if (p.hour === 0 && p.minute === 0 && fechaISO(p) === fecha) return new Date(t);
  }
  return null;
}

// Normaliza la tarifa fija con vigencia, tanto si viene del contrato como de un ajuste.
export function validarCambioFijo(cambio) {
  if (!inicioDiaMadrid(cambio?.desde) ||
      ![cambio.precio, cambio.potenciaP1, cambio.potenciaP2].every(n => energiaValida(n) && n <= 10)) return null;
  const { desde, precio, potenciaP1, potenciaP2 } = cambio;
  return { desde, precio, potenciaP1, potenciaP2 };
}

// La fecha de calendario sigue las reglas 2.0TD originales, pero el reloj es
// el de Madrid, aunque el navegador esté en otro huso. Conservamos ambos
// instantes UTC de la hora repetida de octubre para importar sus dos precios.
export function periodoMadrid(instante, festivos = new Set()) {
  const t = marca(instante);
  if (!Number.isFinite(t)) return null;
  const p = partesMadrid(t);
  return periodoTarifa({
    getFullYear: () => p.year, getMonth: () => p.month - 1, getDate: () => p.day, getHours: () => p.hour,
    getDay: () => new Date(Date.UTC(p.year, p.month - 1, p.day)).getUTCDay(),
  }, festivos);
}

export const TARIFA_COSTE_ORIENTATIVA = Object.freeze({
  ...INDEXADA_POR_DEFECTO,
  peajes: Object.freeze({ ...INDEXADA_POR_DEFECTO.peajes }),
  impuestoElectrico: IMPUESTO_ELECTRICO,
  iva: IVA,
  precioExcedentes: null,
});
const opciones = (tarifa) => ({
  ...TARIFA_COSTE_ORIENTATIVA,
  ...tarifa,
  peajes: { ...TARIFA_COSTE_ORIENTATIVA.peajes, ...tarifa?.peajes },
});

const nuevaFila = (instante) => ({
  instante: new Date(instante), kwhComprados: null, kwhVertidos: null,
  horasConLectura: 0, horasConVertido: 0, estimada: false,
});

function curvaDeDatadis(datadis, desde, hasta) {
  const deduplicada = new Map();
  for (const p of datadis) {
    const t = marca(p?.instante);
    if (!Number.isFinite(t) || sueloHora(t) !== t || t + HORA <= desde || t >= hasta) continue;
    if (!energiaValida(p.consumo) && !energiaValida(p.vertido)) continue;
    const anterior = deduplicada.get(t);
    if (!anterior || (p.real === true && anterior.real !== true) ||
        (p.real === anterior.real && (marca(p.revision) || 0) >= (marca(anterior.revision) || 0))) {
      deduplicada.set(t, p);
    }
  }
  return new Map([...deduplicada].map(([t, p]) => {
    const fila = nuevaFila(t);
    const horas = (Math.min(t + HORA, hasta) - Math.max(t, desde)) / HORA;
    if (p.real !== true) fila.estimada = true;
    else if (energiaValida(p.consumo)) {
      fila.kwhComprados = p.consumo * horas;
      fila.horasConLectura = horas;
    }
    if (p.real === true && energiaValida(p.vertido)) {
      fila.kwhVertidos = p.vertido * horas;
      fila.horasConVertido = horas;
    }
    return [t, fila];
  }));
}

function curvaDeSolarMAN(serie, desde, hasta) {
  if (!serie?.registros?.length) return new Map();
  const unidades = serie.unidadesRol || {};
  const registros = new Map();
  for (const p of serie.registros) {
    const t = marca(p?.instante);
    if (!Number.isFinite(t) || !Number.isFinite(p.horas) || p.horas <= 0 ||
        t + p.horas * HORA <= desde || t >= hasta) continue;
    if (!(energiaValida(p.importada) && ["W", "kW", "kWh"].includes(unidades.importada)) &&
        !(energiaValida(p.exportada) && ["W", "kW", "kWh"].includes(unidades.exportada))) continue;
    registros.set(t, p);
  }
  const ordenados = [...registros].sort(([a], [b]) => a - b);
  const curva = new Map();
  const valorHora = (v, unidad, tramo, duracion) => unidad === "kWh" ? v * tramo / duracion :
    unidad === "W" ? v * tramo / 1000 : v * tramo;
  let compraHasta = desde, vertidoHasta = desde;
  for (const [t, p] of ordenados) {
    const fin = Math.min(t + p.horas * HORA, hasta);
    // Protege contra intervalos que se pisan. Una muestra posterior aporta solo
    // el tiempo no cubierto por lecturas ya contabilizadas de ese mismo flujo.
    const add = (campo, lectura, unidad, limite, claveHoras) => {
      if (!energiaValida(lectura) || !["W", "kW", "kWh"].includes(unidad)) return limite;
      let a = Math.max(desde, t, limite);
      while (a < fin) {
        const inicioHora = sueloHora(a);
        const b = Math.min(fin, inicioHora + HORA);
        const horas = (b - a) / HORA;
        if (!curva.has(inicioHora)) curva.set(inicioHora, nuevaFila(inicioHora));
        const fila = curva.get(inicioHora);
        fila[campo] = (fila[campo] ?? 0) + valorHora(lectura, unidad, horas, p.horas);
        fila[claveHoras] += horas;
        a = b;
      }
      return Math.max(limite, fin);
    };
    compraHasta = add("kwhComprados", p.importada, unidades.importada, compraHasta, "horasConLectura");
    vertidoHasta = add("kwhVertidos", p.exportada, unidades.exportada, vertidoHasta, "horasConVertido");
  }
  return curva;
}

const sinDatos = (horasEsperadas = 0) => ({
  fuente: null, horasEsperadas, horasConLectura: 0, horasConVertido: 0, horasEstimadas: 0,
  horasSinPrecio: 0, kwhComprados: null, kwhVertidos: null, costeSinImpuestos: null,
  costeConImpuestos: null, abonoExcedentes: null, importeMedioSinImpuestos: null,
  cobertura: 0, coberturaVertido: 0, precioCompleto: false, completo: false,
  porPeriodo: {}, costePorPeriodo: {}, filas: [], mayorGasto: null,
});

/**
 * Valora solo compra medible de red, incluyendo la carga con electricidad que
 * entró de la red, pero nunca el consumo de la vivienda ni la descarga de la
 * batería. El abono estimado por vertido es independiente, antes de impuestos:
 * no aplica topes ni saldos de contrato y no reconstruye una factura total.
 */
export function calcularCosteEnergia({
  desde, hasta, datadis = [], serie = null, mercado = new Map(), pvpc = new Map(), tarifa = {}, festivos = new Set(),
} = {}) {
  const inicio = marca(desde), fin = marca(hasta);
  if (!Number.isFinite(inicio) || !Number.isFinite(fin) || fin <= inicio) return sinDatos();
  const horasEsperadas = (fin - inicio) / HORA;
  const res = sinDatos(horasEsperadas);
  const t = opciones(tarifa);
  const fija = validarCambioFijo(t.cambioFijo);
  const cambio = fija ? +inicioDiaMadrid(fija.desde) : Infinity;
  const anterior = t.energia ? "fija" : "indexada";
  const regulada = +(inicioDiaMadrid(t.reguladaDesde) || Infinity);
  const finFija = Math.min(fin, regulada);
  res.metodoPrecio = inicio >= regulada ? "pvpc" : fin > regulada ? "mixta"
    : inicio >= cambio ? "fija-contrato" : fin > cambio ? "mixta" : anterior;
  if (finFija > Math.max(inicio, cambio) && energiaValida(t.potenciaContratadaKw)) {
    const dias = (Date.parse(claveDiaMadrid(finFija)) - Date.parse(claveDiaMadrid(Math.max(inicio, cambio)))) / 86400000;
    res.potenciaFija = dias * t.potenciaContratadaKw * (fija.potenciaP1 + fija.potenciaP2);
  }
  const factorFiscal = [t.impuestoElectrico, t.iva].every(energiaValida)
    ? (1 + t.impuestoElectrico) * (1 + t.iva) : null;
  let curva = curvaDeDatadis(datadis || [], inicio, fin);
  res.fuente = curva.size ? "Datadis" : null;
  if (!curva.size) {
    curva = curvaDeSolarMAN(serie, inicio, fin);
    if (curva.size) res.fuente = "SolarMAN";
  }
  if (!curva.size) return res;

  const porPeriodo = Object.fromEntries(PERIODOS.map((p) => [p, {
    kwhComprados: 0, horasConLectura: 0, horasSinPrecio: 0, costeSinImpuestos: 0, costeConImpuestos: null,
  }]));
  for (const [instante, fila] of [...curva].sort(([a], [b]) => a - b)) {
    const spot = mercado?.get(instante);
    const periodo = periodoMadrid(instante, festivos);
    const componente = t.peajes[periodo];
    const precioHora = instante >= regulada ? (pvpc.get(instante) ?? null) : instante >= cambio ? fija.precio : t.energia
      ? precioValido(t.energia[periodo]) ? t.energia[periodo] : null
      : [spot, t.suplemento, componente].every(precioValido) ? spot + t.suplemento + componente : null;
    const precioHoraConImpuestos = precioHora == null || factorFiscal == null ? null : precioHora * factorFiscal;
    const importe = fila.kwhComprados == null ? null : fila.kwhComprados === 0 ? 0
      : precioHora == null ? null : fila.kwhComprados * precioHora;
    const costeConImpuestos = importe == null || factorFiscal == null ? null : importe * factorFiscal;
    const faltaPrecio = fila.kwhComprados > 0 && importe === null;
    const item = { ...fila, periodo, usaMercado: instante < Math.min(cambio, regulada) && !t.energia, ...(instante >= regulada ? { usaPvpc:true } : {}), mercado: Number.isFinite(spot) ? spot : null, precioHora, precioHoraConImpuestos,
      costeSinImpuestos: importe, costeConImpuestos };
    res.filas.push(item);
    const p = porPeriodo[periodo];
    p.horasConLectura += fila.horasConLectura;
    if (fila.estimada) res.horasEstimadas += (Math.min(instante + HORA, fin) - Math.max(instante, inicio)) / HORA;
    if (fila.kwhComprados != null) {
      res.horasConLectura += fila.horasConLectura;
      res.kwhComprados = (res.kwhComprados ?? 0) + fila.kwhComprados;
      p.kwhComprados += fila.kwhComprados;
      if (faltaPrecio) {
        res.horasSinPrecio++;
        p.horasSinPrecio++;
      } else {
        res.costeSinImpuestos = (res.costeSinImpuestos ?? 0) + importe;
        p.costeSinImpuestos += importe;
        if (fila.kwhComprados > 0 && (res.mayorGasto === null || importe > res.mayorGasto.costeSinImpuestos)) res.mayorGasto = item;
      }
    }
    if (fila.kwhVertidos != null) {
      res.horasConVertido += fila.horasConVertido;
      res.kwhVertidos = (res.kwhVertidos ?? 0) + fila.kwhVertidos;
    }
  }
  res.cobertura = Math.min(1, res.horasConLectura / horasEsperadas);
  res.coberturaVertido = Math.min(1, res.horasConVertido / horasEsperadas);
  res.completo = (horasEsperadas - res.horasConLectura) * HORA < 1 && !res.horasEstimadas;
  res.precioCompleto = res.kwhComprados != null && res.horasSinPrecio === 0;
  if (!res.precioCompleto) {
    res.costeSinImpuestos = null;
    res.mayorGasto = null;
  }
  res.costeConImpuestos = res.costeSinImpuestos == null || factorFiscal == null ? null : res.costeSinImpuestos * factorFiscal;
  res.importeMedioSinImpuestos = res.precioCompleto && res.kwhComprados > 0 ? res.costeSinImpuestos / res.kwhComprados : null;
  res.abonoExcedentes = res.kwhVertidos == null ? null : res.kwhVertidos === 0 ? 0
    : fin <= Math.min(cambio, regulada) && precioValido(t.precioExcedentes) ? res.kwhVertidos * t.precioExcedentes : null;
  res.porPeriodo = porPeriodo;
  for (const p of Object.values(porPeriodo)) {
    if (!p.horasConLectura || p.horasSinPrecio) p.costeSinImpuestos = null;
    p.costeConImpuestos = p.costeSinImpuestos == null || factorFiscal == null ? null : p.costeSinImpuestos * factorFiscal;
  }
  res.costePorPeriodo = Object.fromEntries(PERIODOS.map((periodo) => [periodo, porPeriodo[periodo].costeSinImpuestos]));
  return res;
}
