import { importesFacturaPdf } from "./factura-real.js";
import { iniciarCostes } from "./costes-vista.js";
import { diasMadrid } from "./precios-historicos.js";
import { MODO_DEMO, datosEjemplo } from "./demo.js";
import { resumenCotejo } from "./cotejo-vista.js";
import { leerXlsx } from "./xlsx.js";
import {
  ROLES, detectarRoles, unidadDeCabecera, construirSerie, energiaKwh,
  repartoPorPeriodo, resumenPorDia, claveDia, periodoTarifa,
  serializarSerie, deserializarSerie,
  coberturaPeriodo, resumirContador,
} from "./datos.js";
import { textoDelPdf, interpretarFactura, revisarFactura, lecturasFrenteAFacturado, periodoFactura, cotejarFactura, diagnosticoCotejo, diferenciaEnergia } from "./factura.js";
import { barrasApiladas, barrasAgrupadas, mapaCalor, COLORES } from "./graficas.js";
import { leerHistorico, guardarMes, borrarMes, importarHistorico, exportarTodo, analizarHistorico, mesDominante, mesDeFactura, nombreMes, leerCurvas, guardarCurva, leerSerie, guardarSerie } from "./historico.js";
import { hayNube, urlNube, claveMaestra, configurarNube, bajarDeNube, subirANube, sincronizarPronto, pedirNube } from "./nube.js";
import * as datadis from "./datadis.js";
import { iniciarAhora, pintarAhora, leerTarifaCostes } from "./ahora.js";
import { iniciarInforme } from "./informe.js";
import { sincronizarContratoInforme } from "./contrato-energia.js";
import { htmlIcono, htmlFuente } from "./iconos.js";
import { pintarRelato } from "./relato-vista.js";
import { htmlRegla, htmlCifra } from "./lectura.js";
import { modeloAnual, pintarAnual, resaltarMes, htmlLecturaAnual, htmlLeyendaAnual } from "./anual.js";

const $ = (id) => document.getElementById(id);
const estado = { demo: MODO_DEMO ? datosEjemplo() : null, cabeceras: [], filas: [], roles: [], unidades: [], serie: null, dias: [], factura: null, mesFactura: null, mesComparacion: null };
let revisionCostes = 0;
let costes = null;
const refrescarCostes = ({ datos = false, fecha = null, mes = null } = {}) => {
  if (datos) revisionCostes++;
  if (fecha) costes?.ponerDia(fecha,true);
  if (mes) costes?.ponerMes(mes);
  costes?.refrescar();
};

const numero = (valor, decimales = 1) =>
  Number.isFinite(valor) ? valor.toLocaleString("es-ES", { minimumFractionDigits: decimales, maximumFractionDigits: decimales }) : "—";

function avisar(mensaje) {
  const aviso = $("aviso");
  aviso.textContent = mensaje || "";
  aviso.hidden = !mensaje;
}

// --- Entrada de ficheros ---------------------------------------------------

function conectarZona(zonaId, entradaId, alRecibir) {
  const zona = $(zonaId);
  const entrada = $(entradaId);
  entrada.addEventListener("change", () => entrada.files[0] && alRecibir(entrada.files[0]));
  ["dragenter", "dragover"].forEach((evento) =>
    zona.addEventListener(evento, (e) => {
      e.preventDefault();
      zona.classList.add("encima");
    })
  );
  ["dragleave", "drop"].forEach((evento) =>
    zona.addEventListener(evento, (e) => {
      e.preventDefault();
      zona.classList.remove("encima");
    })
  );
  zona.addEventListener("drop", (e) => {
    const fichero = e.dataTransfer?.files?.[0];
    if (fichero) alRecibir(fichero);
  });
}

// La exportación suele traer filas de encabezado antes de la tabla real.
function localizarCabecera(filas) {
  for (let i = 0; i < Math.min(filas.length, 20); i++) {
    const fila = filas[i] || [];
    const textos = fila.filter((c) => typeof c === "string" && c.trim().length > 1).length;
    const siguiente = filas[i + 1] || [];
    const datos = siguiente.filter((c) => typeof c === "number" || c instanceof Date).length;
    if (textos >= 2 && datos >= 1) return i;
  }
  return 0;
}

async function cargarDatos(fichero) {
  const marca = $("estadoDatos");
  marca.className = "estado";
  marca.textContent = "Leyendo…";
  try {
    const filas = await leerXlsx(await fichero.arrayBuffer());
    const indice = localizarCabecera(filas);
    estado.cabeceras = (filas[indice] || []).map((c) => String(c ?? "").trim());
    estado.filas = filas.slice(indice + 1).filter((f) => f && f.length);
    estado.unidades = estado.cabeceras.map(unidadDeCabecera);
    estado.roles = detectarRoles(estado.cabeceras);
    marca.textContent = `${fichero.name} · ${estado.filas.length.toLocaleString("es-ES")} registros`;
    pintarMapeo();
    recalcular();
  } catch (error) {
    marca.className = "estado error";
    marca.textContent = error.message;
  }
}

async function cargarFactura(fichero) {
  const marca = $("estadoFactura");
  marca.className = "estado";
  marca.textContent = "Leyendo el PDF…";
  try {
    const texto = await textoDelPdf(await fichero.arrayBuffer());
    if (texto.replace(/\s/g, "").length < 40) {
      throw new Error("El PDF no tiene texto (parece escaneado). Rellena los datos a mano.");
    }
    estado.factura = interpretarFactura(texto);
    estado.factura.texto = texto;
    estado.mesFactura = mesDeFactura(estado.factura) || mesDominante(estado.dias.map((d) => d.fecha));
    marca.textContent = `${fichero.name} · datos extraídos`;
    $("fechasFactura").hidden = Boolean(periodoFactura(estado.factura));
    pintarComparacion(true);
    pintarRevision();
    guardarSolo();
    pintarHistorico();
  } catch (error) {
    marca.className = "estado error";
    marca.textContent = error.message;
    estado.factura = estado.factura || { consumo: {}, precio: {}, texto: "" };
    estado.mesFactura ??= mesDominante(estado.dias.map((d) => d.fecha));
    $("detalleFactura").open = true;
    $("fechasFactura").hidden = false;
    pintarComparacion();
  }
}

// --- Mapeo de columnas -----------------------------------------------------

function pintarMapeo() {
  const cuerpo = $("tablaMapeo").querySelector("tbody");
  cuerpo.textContent = "";
  const primeraFila = estado.filas[0] || [];

  estado.cabeceras.forEach((cabecera, i) => {
    if (!cabecera && primeraFila[i] == null) return;
    const fila = document.createElement("tr");

    const celdaNombre = document.createElement("td");
    celdaNombre.textContent = cabecera || `Columna ${i + 1}`;
    const celdaMuestra = document.createElement("td");
    celdaMuestra.className = "muestra";
    const muestra = primeraFila[i];
    celdaMuestra.textContent = muestra instanceof Date ? muestra.toLocaleString("es-ES") : String(muestra ?? "");

    const celdaRol = document.createElement("td");
    const selector = document.createElement("select");
    selector.innerHTML = `<option value="">Ignorar</option>` +
      ROLES.map((rol) => `<option value="${rol.clave}">${rol.etiqueta}</option>`).join("");
    selector.value = estado.roles[i] || "";
    selector.addEventListener("change", () => {
      estado.roles[i] = selector.value || null;
    });
    celdaRol.appendChild(selector);

    fila.append(celdaNombre, celdaMuestra, celdaRol);
    cuerpo.appendChild(fila);
  });
  $("mapeo").hidden = false;
}

function leerFestivos() {
  const anio = estado.serie?.registros[0]?.instante.getFullYear() ?? new Date().getFullYear();
  const conjunto = new Set();
  for (const trozo of $("festivos").value.split(/[,;\s]+/)) {
    const partes = trozo.match(/^(\d{1,2})[/-](\d{1,2})(?:[/-](\d{4}))?$/);
    if (!partes) continue;
    const fecha = new Date(Number(partes[3] || anio), Number(partes[2]) - 1, Number(partes[1]));
    conjunto.add(claveDia(fecha));
  }
  return conjunto;
}

// --- Cálculo y pintado -----------------------------------------------------

function recalcular() {
  if (!estado.filas.length) {
    if (estado.serie) {
      refrescarConSerie();
      guardarSolo();
      pintarHistorico();
      refrescarMesesContador();
    }
    return;
  }
  try {
    estado.serie = construirSerie(estado.filas, estado.roles, estado.unidades, {
      invertirRed: $("invertirRed").checked,
      invertirBateria: $("invertirBateria").checked,
    });
  } catch (error) {
    avisar(error.message);
    return;
  }
  const { registros } = estado.serie;
  if (!registros.length) {
    avisar("No se ha podido interpretar ninguna fila con fecha válida.");
    return;
  }
  avisar("");
  refrescarConSerie();
  guardarSolo();
  pintarHistorico();
}

// Todo lo que se pinta a partir de la serie, venga del fichero o del guardado.
function refrescarConSerie() {
  estado.festivos = leerFestivos();
  estado.dias = resumenPorDia(estado.serie.registros, estado.serie.unidadesRol);
  pintarFichas();
  pintarComparacion();
  prepararGraficas();
  const fecha = estado.dias.at(-1)?.clave;
  if (fecha) costes?.ponerDia(fecha);
  refrescarCostes({datos:true});
}

function actualizarFacturaGuardada(mes) {
  if (estado.factura && !estado.factura.restaurada) return;
  const f = leerHistorico().find((m) => m.mes === mes)?.factura;
  if (JSON.stringify(estado.factura?.resumenGuardado) === JSON.stringify(f)) return;
  if (Number.isFinite(f?.total)) {
    estado.factura = {
      ...f, consumo: { P1: f.P1, P2: f.P2, P3: f.P3 }, consumoTotal: f.total,
      total: f.importe, lecturas: f.lecturas || {}, precio: f.precio || {},
      restaurada: true, resumenGuardado: f,
    };
    estado.mesFactura = mes;
    $("estadoFactura").textContent = "Resumen guardado; carga el PDF para revisar también los importes.";
  } else if (estado.factura?.restaurada) {
    estado.factura = null;
    estado.mesFactura = null;
    $("estadoFactura").textContent = "No hay una factura verificada guardada para este mes.";
  } else return;
  estado.mesComparacion = null;
}

function totales(serie = estado.serie) {
  const { registros, unidadesRol } = serie;
  const kwh = (rol) => energiaKwh(registros, rol, unidadesRol[rol]);
  const consumo = kwh("consumo");
  return {
    produccion: kwh("produccion"),
    consumo,
    importada: kwh("importada"),
    exportada: kwh("exportada"),
    autoconsumo: kwh("autoconsumo"),
    carga: kwh("carga"),
    descarga: kwh("descarga"),
    cobertura: consumo > 0 ? kwh("autoconsumo") / consumo * 100 : 0,
  };
}

function pintarFichas() {
  const t = totales();
  const mes = mesDominante(estado.dias.map((d) => d.fecha));
  $("origenResumen").innerHTML =
    `${htmlFuente("solarman")} ${mes ? nombreMes(mes) : ""} · ${estado.dias.length} días medidos por tu instalación`;
  // Lectura (§5.3): «Comprado a la red» encabeza por CSS; el orden del DOM no cambia.
  const fichas = [
    ["Producción solar", t.produccion, "kWh", "c-sol"],
    ["Consumo de la casa", t.consumo, "kWh", "c-casa"],
    ["Comprado a la red", t.importada, "kWh", "c-red titular-lectura"],
    ["Vertido a la red", t.exportada, "kWh", "c-vertido"],
    ["Cubierto sin la red", t.cobertura, "%", "c-ratio"],
  ];
  $("fichas").innerHTML = fichas
    .map(([rotulo, valor, unidad, clase]) => htmlCifra({ rotulo, valor: numero(valor, unidad === "%" ? 0 : 1), unidad, clase }))
    .join("");
  $("resumen").hidden = false;
}

// --- Comparación con la factura -------------------------------------------

const CONCEPTOS = [
  { clave: "P1", etiqueta: "Comprado en punta (P1)" },
  { clave: "P2", etiqueta: "Comprado en llano (P2)" },
  { clave: "P3", etiqueta: "Comprado en valle (P3)" },
  { clave: "total", etiqueta: "Comprado en total" },
  { clave: "excedentes", etiqueta: "Vertido a la red" },
];

function valorFactura(clave) {
  const entrada = document.querySelector(`#tablaFactura input[data-clave="${clave}"]`);
  const valor = entrada ? parseFloat(entrada.value.replace(",", ".")) : NaN;
  return Number.isFinite(valor) ? valor : null;
}

// Al leer un PDF nuevo mandan sus cifras; si no, se respeta lo escrito a mano.
function pintarComparacion(refrescarFactura = false) {
  const mesSolarman = mesDominante(estado.dias.map((d) => d.fecha));
  if (!estado.demo) {
    if (estado.factura?.restaurada) actualizarFacturaGuardada(estado.mesFactura ?? mesSolarman);
    else if (!estado.factura && mesSolarman) actualizarFacturaGuardada(mesSolarman);
  }
  const leido = estado.factura;
  const conservar = !refrescarFactura && estado.facturaEnTabla === leido;
  const anteriores = conservar ? Object.fromEntries(CONCEPTOS.map((c) => [c.clave, valorFactura(c.clave)])) : {};
  estado.facturaEnTabla = leido;
  estado.mesComparacion = mesSolarman;
  if (!leido && !estado.serie) {
    pintarDesvios();
    return;
  }
  estado.festivos = leerFestivos();
  const previo = cotejarFactura(leido, estado.serie, curvasCotejo(), estado.festivos);
  const comparable = previo.periodoConocido && previo.coberturaSolarman?.completa ? previo.solarman : null;
  const deLaFactura = {
    P1: leido?.consumo?.P1 ?? null,
    P2: leido?.consumo?.P2 ?? null,
    P3: leido?.consumo?.P3 ?? null,
    total: leido?.consumoTotal ?? null,
    excedentes: leido?.excedentes ?? null,
  };

  const cuerpo = $("tablaFactura").querySelector("tbody");
  cuerpo.textContent = "";
  for (const concepto of CONCEPTOS) {
    const anterior = anteriores[concepto.clave];
    const valor = conservar && Object.hasOwn(anteriores, concepto.clave) ? anterior : deLaFactura[concepto.clave];
    const fila = document.createElement("tr");
    fila.className = concepto.clave === "total" ? "total" : "";
    fila.setAttribute("role", "row");
    fila.innerHTML =
      `<th role="rowheader" scope="row">${concepto.etiqueta}</th>` +
      `<td role="cell" class="numero" data-rotulo="Factura"><input type="number" step="0.01" min="0" inputmode="decimal" data-clave="${concepto.clave}" value="${valor ?? ""}" aria-label="${concepto.etiqueta} según la factura"> kWh</td>` +
      `<td role="cell" class="numero" data-rotulo="Solarman">${comparable ? `${numero(comparable[concepto.clave], 2)} kWh` : "—"}</td>` +
      `<td role="cell" class="numero" data-rotulo="Diferencia" data-desvio="${concepto.clave}"></td>` +
      `<td role="cell" class="regla" data-regla="${concepto.clave}"></td>`;
    cuerpo.appendChild(fila);
  }
  cuerpo.querySelectorAll("input").forEach((entrada) => {
    entrada.addEventListener("input", () => {
      if (estado.factura) estado.factura.restaurada = false;
      pintarDesvios();
    });
    entrada.addEventListener("change", guardarSolo);
  });

  $("textoFactura").textContent = leido?.texto || "";
  pintarOrigenComparacion(leido);
  $("comparacion").hidden = !leido;
  pintarDesvios();
}

const fechaCorta = (valor) => new Date(valor).toLocaleDateString("es-ES", { day: "numeric", month: "short" });

// Que se vea de qué periodo es cada columna y si no casan.
function curvasCotejo() {
  return estado.demo ? estado.demo.curva : [...leerCurvas().values()].flat();
}

function pintarOrigenComparacion(f) {
  const rango = periodoFactura(f);
  $("origenComparacion").textContent = rango
    ? `Del ${fechaCorta(rango.desde)} al ${fechaCorta(new Date(+rango.hasta - 1))}, ambos incluidos.`
    : "Sin fechas confirmadas: las cifras aún no se pueden cotejar.";
}

function pintarDesvios() {
  const facturado = Object.fromEntries(CONCEPTOS.map((c) => [c.clave, valorFactura(c.clave)]));
  const { cotejo, cobro, instalacion } = resumenCotejo(estado.factura, facturado, estado.serie, curvasCotejo(), estado.festivos);
  estado.cotejo = cotejo;
  const medido = cotejo.periodoConocido && cotejo.coberturaSolarman?.completa ? cotejo.solarman : null;
  for (const { clave } of CONCEPTOS) {
    const celda = document.querySelector(`#tablaFactura [data-desvio="${clave}"]`);
    const regla = document.querySelector(`#tablaFactura [data-regla="${clave}"]`);
    if (!celda || !regla) continue;
    if (!medido || facturado[clave] == null) {
      celda.textContent = "—";
      regla.replaceChildren();
      continue;
    }
    const { diferencia, relativo } = diferenciaEnergia(facturado[clave], medido[clave]);
    celda.textContent = `${diferencia > 0 ? "+" : ""}${numero(diferencia, 2)} kWh`;
    regla.innerHTML = htmlRegla(relativo);
  }
  const rango = cotejo.periodoConocido && cotejo.rango;
  const periodo = $("periodoCotejo");
  periodo.hidden = !rango;
  periodo.textContent = rango ? `${fechaCorta(rango.desde)} – ${fechaCorta(new Date(+rango.hasta - 1))} · ${rango.hasta.getFullYear()}` : "";
  for (const [id, [tono, texto]] of [["veredicto", cobro], ["veredictoInstalacion", instalacion]]) {
    $(id).className = `veredicto ${tono}`;
    $(id).textContent = texto;
  }
  refrescarCostes();
}

// El datalogger hace una foto cada pocos minutos: los picos cortos de compra y
// venta se le escapan aunque el contador sí los registre. Si su propio balance
// no cierra, sus kWh de red no sirven para acusar a nadie.
function notaMedicion() {
  const t = totales();
  const descuadre = t.produccion + t.importada + t.descarga - t.consumo - t.exportada - t.carga;
  const relativo = t.consumo > 0 ? (descuadre / t.consumo) * 100 : 0;
  if (Math.abs(relativo) < 5) return "";
  return (
    ` Ojo: los datos del datalogger no cuadran ni consigo mismos (bailan ${numero(Math.abs(descuadre))} kWh,` +
    ` un ${numero(Math.abs(relativo), 0)} % del consumo). Con una muestra cada ${estado.serie.pasoMinutos} minutos se pierden` +
    ` los picos cortos de compra y venta, así que aquí sus kWh de red son orientativos y el contador manda.`
  );
}

// --- Revisión interna de la factura ---------------------------------------

const euros = (valor) => (Number.isFinite(valor) ? `${numero(valor, 2)} €` : "—");

function pintarRevision() {
  const f = estado.factura;
  const seccion = $("revision");
  const puntos = f && !f.restaurada ? revisarFactura(f) : [];
  if (!puntos.length) {
    seccion.hidden = true;
    return;
  }
  seccion.hidden = false;

  const cuerpo = $("tablaRevision").querySelector("tbody");
  cuerpo.textContent = "";
  for (const punto of puntos) {
    const fila = document.createElement("tr");
    fila.innerHTML =
      `<td>${punto.concepto}</td>` +
      `<td class="numero">${numero(punto.esperado, 2)}</td>` +
      `<td class="numero">${numero(punto.segunFactura, 2)}</td>` +
      `<td class="numero ${punto.ok ? "desvio-bien" : "desvio-mal"}">${punto.ok ? "cuadra" : "no cuadra"}</td>`;
    cuerpo.appendChild(fila);
  }

  const fallos = puntos.filter((p) => !p.ok);
  const caja = $("veredictoRevision");
  caja.className = `veredicto ${fallos.length ? "mal" : "bien"}`;
  caja.textContent = fallos.length
    ? `${fallos.length} de ${puntos.length} operaciones extraídas no cuadran. Revisa las cifras contra el PDF antes de atribuirlo a un error de facturación.`
    : `Las ${puntos.length} operaciones comprobadas coinciden. Esto no valida el consumo ni las operaciones que no se hayan extraído.`;

  pintarLecturas(f);
  pintarAvisosFactura(f);
}

function pintarLecturas(f) {
  const filas = lecturasFrenteAFacturado(f);
  const caja = $("lecturas");
  if (!filas.length) {
    caja.textContent = "";
    return;
  }
  const total = filas.reduce((suma, fila) => suma + fila.diferencia, 0);
  const precio = f.precio.P1 ?? 0;
  caja.innerHTML =
    `<h3>Lecturas del contador impresas en la factura ${htmlFuente("factura")}</h3>` +
    `<p class="ayuda">Las dos columnas salen del PDF: lo que la factura dice que marcó el contador y lo que cobra. No es datadis.</p>` +
    `<div class="tabla-envoltorio"><table class="tabla">` +
    `<thead><tr><th>Periodo</th><th class="numero">Lectura</th><th class="numero">Facturado</th><th class="numero">Diferencia</th></tr></thead><tbody>` +
    filas
      .map(
        (fila) =>
          `<tr><td>${fila.periodo}${fila.estimada ? ` ${htmlIcono("i-aviso")} estimada` : ""}</td>` +
          `<td class="numero">${numero(fila.leido)} kWh</td>` +
          `<td class="numero">${numero(fila.facturado)} kWh</td>` +
          `<td class="numero ${fila.diferencia > 0 ? "desvio-mal" : ""}">${fila.diferencia > 0 ? "+" : ""}${numero(fila.diferencia)} kWh</td></tr>`
      )
      .join("") +
    `</tbody></table></div>` +
    `<p class="ayuda">${
      total > 0
        ? `Te han facturado ${numero(total)} kWh más de los que marcó el contador (${euros(total * precio)}). Pídeles explicación.`
        : total < 0
          ? `Te han facturado ${numero(-total)} kWh menos de los que marcó el contador: a tu favor.`
          : "Coincide con la lectura del contador."
    }</p>`;
}

function pintarAvisosFactura(f) {
  const avisos = [];

  if (f.excedentes != null && f.precioExcedentes != null) {
    const cobrado = f.excedentes * f.precioExcedentes;
    const alPrecioDeCompra = f.precio.P1 != null ? f.excedentes * f.precio.P1 : null;
    const linea =
      `Te compensan los excedentes a ${numero(f.precioExcedentes * 100, 4)} c€/kWh. ` +
      `Vertiste ${numero(f.excedentes)} kWh y te devolvieron ${euros(cobrado)}.`;
    if (f.precioExcedentes < 0.03) {
      avisos.push([
        "mal",
        `${linea} Es una tarifa de compensación muy baja: lo habitual está entre 5 y 10 c€/kWh.` +
          (alPrecioDeCompra ? ` A lo que tú pagas la luz, esos kWh valdrían ${euros(alPrecioDeCompra)}.` : ""),
      ]);
    } else {
      avisos.push(["bien", linea]);
    }
  }

  const excesos = ["P1", "P2"].filter(
    (p) => f.potenciaMaxima[p] != null && f.potenciaContratada[p] != null && f.potenciaMaxima[p] > f.potenciaContratada[p]
  );
  if (excesos.length) {
    avisos.push([
      "regular",
      `Has llegado a demandar ${excesos.map((p) => `${numero(f.potenciaMaxima[p], 2)} kW en ${p}`).join(" y ")} ` +
        `con ${numero(f.potenciaContratada.P1, 2)} kW contratados. No te lo penalizan en la factura, pero es lo que hace saltar el diferencial.`,
    ]);
  }

  if (Object.values(f.lecturas).some((l) => l?.estimada)) {
    avisos.push(["regular", "El PDF identifica alguna lectura como estimada. Comprueba en Datadis qué horas son reales o estimadas antes de interpretar el consumo."]);
  } else if (/^calculad/i.test(f.procedencia || "")) {
    avisos.push(["regular", "El PDF indica «Calculada» para las lecturas impresas. Eso no significa que el consumo horario sea estimado: la procedencia de cada hora se comprueba en Datadis."]);
  }

  $("avisosFactura").innerHTML = avisos
    .map(([tono, texto]) => `<p class="veredicto ${tono}">${texto}</p>`)
    .join("");
}

// --- Histórico mes a mes ---------------------------------------------------

function componerMes() {
  if (!estado.serie || !estado.dias.length) return null;
  const mes = mesDominante(estado.dias.map((d) => d.fecha));
  if (!mes) return null;
  const registros = estado.serie.registros.filter((p) => claveDia(p.instante).startsWith(mes));
  const dias = resumenPorDia(registros, estado.serie.unidadesRol);
  const t = totales({ ...estado.serie, registros });
  const reparto = repartoPorPeriodo(registros, "importada", estado.serie.unidadesRol.importada, estado.festivos);
  const [anio, numeroMes] = mes.split("-").map(Number);
  const f = estado.factura;
  const previo = leerHistorico().find((m) => m.mes === mes);
  const coincide = f ? (mesDeFactura(f) || estado.mesFactura) === mes : estado.mesComparacion === mes;
  const hayFactura = !f?.restaurada && coincide && (Boolean(f) || CONCEPTOS.some((c) => valorFactura(c.clave) != null));
  return {
    ...previo,
    ...(hayFactura ? { facturaPendiente: null } : {}),
    mes,
    dias: dias.length,
    desde: dias[0].fecha.toISOString(),
    hasta: dias[dias.length - 1].fecha.toISOString(),
    cobertura: coberturaPeriodo(registros, new Date(anio, numeroMes - 1, 1), new Date(anio, numeroMes, 1)),
    festivos: [...(estado.festivos || [])],
    medido: {
      ...reparto,
      total: t.importada,
      excedentes: t.exportada,
      produccion: t.produccion,
      consumo: t.consumo,
      carga: t.carga,
      descarga: t.descarga,
    },
    // Guardar el dia a dia permite reabrir el mes sin volver a cargar el fichero.
    detalle: dias.map((d) => [
      d.clave,
      +d.produccion.toFixed(2),
      +d.consumo.toFixed(2),
      +d.importada.toFixed(2),
      +d.exportada.toFixed(2),
    ]),
    factura: hayFactura
      ? {
          mes,
          desde: f?.desde ? new Date(f.desde).toISOString() : null,
          hasta: f?.hasta ? new Date(f.hasta).toISOString() : null,
          comercializadora: f?.comercializadora ?? null,
          procedencia: f?.procedencia ?? null,
          P1: valorFactura("P1"),
          P2: valorFactura("P2"),
          P3: valorFactura("P3"),
          total: valorFactura("total"),
          excedentes: valorFactura("excedentes"),
          lecturas: f?.lecturas ?? null,
          precioEnergia: f?.precio?.P1 ?? null,
          precioExcedentes: f?.precioExcedentes ?? null,
          importe: f?.totalAPagar ?? f?.total ?? null,
          importeEnergia: f?.importeEnergia ?? null,
          importesPdf: f ? importesFacturaPdf(f) : null,
          periodoEditado: Boolean(f?.periodoEditado),
          referencia: f?.referencia ?? null,
        }
      : (previo?.factura ?? {}),
    guardado: new Date().toISOString(),
  };
}

// Si hay un mes reconocible se guarda solo: olvidarse del boton no puede costar los datos.
function guardarSolo() {
  if (estado.demo) return;
  const mes = componerMes();
  let cambiado = Boolean(mes);
  if (mes) {
    guardarMes(mes);
    guardarSerie(mes.mes, serializarSerie(estado.serie));
  }
  // Una factura con periodo válido se archiva aunque no esté cargado SolarMAN.
  const f = estado.factura;
  const clave = mesDeFactura(f);
  if (clave && clave !== mes?.mes && !f.restaurada && valorFactura("total") != null) {
    const previo = leerHistorico().find((m) => m.mes === clave);
    guardarMes({ ...previo, guardado: new Date().toISOString(), mes: clave, dias: previo?.dias || 0, factura: {
      mes: clave, desde: new Date(f.desde).toISOString(), hasta: new Date(f.hasta).toISOString(),
      comercializadora: f.comercializadora, importe: f.totalAPagar ?? f.total,
      importeEnergia: f.importeEnergia ?? null,
      importesPdf: importesFacturaPdf(f),
      periodoEditado: Boolean(f.periodoEditado),
      lecturas: f.lecturas ?? null, precioEnergia: f.precio?.P1 ?? null,
      precioExcedentes: f.precioExcedentes ?? null, referencia: f.referencia ?? null,
      procedencia: f.procedencia ?? null,
      ...Object.fromEntries(CONCEPTOS.map(({ clave: campo }) => [campo, valorFactura(campo)])),
    }});
    cambiado = true;
  }
  if (cambiado) sincronizarGuardado();
}

function sincronizarGuardado() {
  sincronizarPronto((error) => {
    const mensaje = error ? `No se ha podido subir: ${error.message}` : "Sincronizado";
    marcarNube(mensaje);
    if (error) avisar(mensaje);
    else {
      pintarHistorico();
      refrescarMesesContador();
    }
  });
}

function pintarHistorico() {
  const meses = estado.demo ? estado.demo.meses : leerHistorico();
  pintarMesConsumo(meses);
  const hayDatos = Boolean(estado.serie);
  $("historico").hidden = !meses.length && !hayDatos;
  $("guardarMes").disabled = !hayDatos;

  const { filas, avisos } = analizarHistorico(meses);
  const cuerpo = $("tablaHistorico").querySelector("tbody");
  aparcarDetalle();
  cuerpo.textContent = "";

  for (const fila of filas) {
    const tr = document.createElement("tr");
    const celda = (rotulo, instalacion, contador, factura) => {
      const aparte = [];
      if (Number.isFinite(instalacion)) aparte.push(`casa ${numero(instalacion, 0)}`);
      if (Number.isFinite(factura)) aparte.push(`factura ${numero(factura, 0)}`);
      const principal = [contador, factura, instalacion].find((v) => Number.isFinite(v));
      return (
        `<td role="cell" class="numero dato" data-rotulo="${rotulo}"><b>${principal == null ? "—" : numero(principal, 0)}</b>` +
        (aparte.length ? `<small class="fuentes">${aparte.join(" · ")}</small>` : "") +
        `</td>`
      );
    };
    const c = fila.contador;
    const periodo = periodoFactura(fila.factura);
    const [anio, mes] = fila.mes.split("-").map(Number);
    const parcial = periodo && (+periodo.desde !== +new Date(anio, mes - 1, 1) || +periodo.hasta !== +new Date(anio, mes, 1));
    const sello = (c?.horas && c.estimadas === c.horas ? ` <span class="sello">estimado</span>` : "") +
      (parcial ? ` <span class="sello">factura parcial</span>` : "") +
      (fila.facturaPendiente ? ` <span class="sello">factura pendiente</span>` : "");
    const produccion = Number.isFinite(fila.medido?.produccion) ? `${numero(fila.medido.produccion, 0)} kWh` : "—";
    tr.innerHTML =
      `<th role="rowheader" scope="row" class="mes"><span class="mes-nombre">${nombreMes(fila.mes)}</span>${sello}<small class="mes-dias">${fila.dias} días · ${fila.cobertura ? `${numero(fila.cobertura.porcentaje, 1)} % registrado` : "cobertura solar sin verificar"}</small></th>` +
      `<td role="cell" class="numero" data-rotulo="Producido">${produccion}</td>` +
      celda("Comprado", fila.medido?.total, fila.contador?.total, fila.factura?.total) +
      celda("Vertido", fila.medido?.excedentes, fila.contador?.vertido, fila.factura?.excedentes) +
      `<td role="cell" class="numero" data-rotulo="Importe">${euros(fila.factura?.importe)}</td>` +
      `<td role="cell" class="numero borrar-celda"><button type="button" class="borrar" data-borrar="${fila.mes}" aria-label="Borrar ${nombreMes(fila.mes)}" title="Borrar ${nombreMes(fila.mes)}">${htmlIcono("i-cerrar")}</button></td>`;
    tr.dataset.mes = fila.mes;
    tr.setAttribute("role", "row");
    tr.tabIndex = 0;
    cuerpo.appendChild(tr);
  }

  cuerpo.querySelectorAll("[data-mes]").forEach((tr) => {
    const abrir = () => pintarDetalleMes(tr.dataset.mes);
    tr.addEventListener("click", (evento) => {
      if (!evento.target.closest("[data-borrar]")) abrir();
    });
    tr.addEventListener("keydown", (evento) => {
      if (evento.key === "Enter" || evento.key === " ") {
        evento.preventDefault();
        abrir();
      }
    });
  });

  cuerpo.querySelectorAll("[data-borrar]").forEach((boton) => {
    boton.disabled = MODO_DEMO;
    boton.addEventListener("click", () => {
      if (MODO_DEMO) return;
      borrarMes(boton.dataset.borrar);
      pintarHistorico();
      refrescarMesesContador();
      sincronizarGuardado();
    });
  });

  $("avisosHistorico").innerHTML = avisos.map(([tono, texto]) => `<p class="veredicto ${tono}">${texto}</p>`).join("");
  pintarGraficaHistorico(filas);
  pintarAnualHistorico(meses);
  // La fila ampliada sigue abierta, con los datos al día, si su mes sigue guardado.
  if (mesAbierto && filas.some((f) => f.mes === mesAbierto)) pintarDetalleMes(mesAbierto, false);
  else cerrarDetalle();
}

function pintarMesConsumo(meses = estado.demo?.meses || leerHistorico()) {
  const opciones = meses.filter((m) => m.detalle?.length || m.contador?.horas).sort((a,b) => b.mes.localeCompare(a.mes));
  const menu = $("mesConsumo");
  const anterior = menu.value;
  menu.replaceChildren(...opciones.map((m) => new Option(nombreMes(m.mes), m.mes)));
  if (opciones.some((m) => m.mes === anterior)) menu.value = anterior;
  const m = opciones.find((o) => o.mes === menu.value);
  $("consumoMes").hidden = !m;
  if (!m) return;
  const oficial = m.contador?.horas && !m.contador.estimadas && m.contador.cobertura?.completa;
  const kwhCompra = oficial ? m.contador.total : m.medido?.total;
  const cifras = [
    ["Consumo de la casa", m.medido?.consumo, "SolarMAN"],
    ["Comprado a la red", kwhCompra, oficial ? "Datadis" : "SolarMAN"],
    ["Producción solar", m.medido?.produccion, "SolarMAN"],
  ];
  $("cifrasMesConsumo").innerHTML = cifras.map(([nombre, valor, fuente]) =>
    `<div class="lectura"><dt>${nombre}</dt><dd>${numero(valor)} <small>kWh</small></dd><small>${Number.isFinite(valor) ? fuente : "Sin dato"}</small></div>`).join("");
  const cubierto = m.cobertura?.porcentaje;
  $("notaMesConsumo").textContent = !m.detalle?.length ? "Sin curva SolarMAN para dibujar el consumo diario."
    : `Gráfica de SolarMAN. ${Number.isFinite(cubierto) ? `${numero(cubierto, 1)} % del mes registrado.` : "Cobertura mensual sin verificar."}`;
  if (!m.detalle?.length) {
    $("graficaMesConsumo").parentElement.hidden = true;
    $("leyendaMesConsumo").hidden = true;
    return;
  }
  $("graficaMesConsumo").parentElement.hidden = false;
  $("leyendaMesConsumo").hidden = false;
  const datos = new Map(m.detalle.map((d) => [Number(d[0].slice(-2)), d]));
  const [a, mes] = m.mes.split("-").map(Number);
  const dias = Array.from({ length: new Date(a, mes, 0).getDate() }, (_, i) => i + 1);
  const series = [
    { nombre:"Casa", color: COLORES.produccion, valores:dias.map((dia) => datos.get(dia)?.[2] ?? null) },
    { nombre:"Comprado", color: COLORES.importada, valores:dias.map((dia) => datos.get(dia)?.[3] ?? null) }
  ];
  leyenda("leyendaMesConsumo", series.map(({nombre, color}) => [nombre, color]));
  barrasAgrupadas($("graficaMesConsumo"), { etiquetas: dias.map(String), series });
}

// El año en rayos (§5.4): solo con dos o más meses medidos del mismo año.
function pintarAnualHistorico(meses) {
  const modelo = modeloAnual(meses);
  $("bloqueAnual").hidden = !modelo;
  if (!modelo) return;
  pintarAnual($("anual"), modelo);
  $("lecturaAnual").innerHTML = htmlLecturaAnual(modelo);
  $("leyendaAnual").innerHTML = htmlLeyendaAnual(modelo);
  resaltarMes($("anual"), mesAbierto);
}

// #detalleMes se despliega como fila ampliada bajo su mes; fuera de la tabla espera aparcado.
let mesAbierto = null;

function aparcarDetalle() {
  const caja = $("detalleMes");
  const fila = caja.closest("tr");
  if (fila) {
    $("tablaHistorico").closest(".tabla-envoltorio").after(caja);
    fila.remove();
  }
}

function cerrarDetalle() {
  aparcarDetalle();
  $("detalleMes").hidden = true;
  mesAbierto = null;
  marcarFilaActiva(null);
}

function marcarFilaActiva(mes) {
  for (const tr of $("tablaHistorico").querySelectorAll("tbody tr[data-mes]")) {
    const activa = tr.dataset.mes === mes;
    tr.classList.toggle("activa", activa);
    if (activa) tr.setAttribute("aria-current", "true");
    else tr.removeAttribute("aria-current");
  }
  resaltarMes($("anual"), mes);
}

// Reabre un mes ya guardado sin volver a cargar el xlsx ni el PDF.
function pintarDetalleMes(mes, desplazar = true) {
  const fila = leerHistorico().find((m) => m.mes === mes);
  const caja = $("detalleMes");
  const filaTabla = $("tablaHistorico").querySelector(`tbody tr[data-mes="${mes}"]`);
  if (!fila) {
    cerrarDetalle();
    return;
  }
  aparcarDetalle();
  if (filaTabla) {
    const ampliada = document.createElement("tr");
    ampliada.className = "fila-detalle";
    ampliada.setAttribute("role", "row");
    const celda = document.createElement("td");
    celda.setAttribute("role", "cell");
    celda.colSpan = filaTabla.cells.length;
    celda.append(caja);
    ampliada.append(celda);
    filaTabla.after(ampliada);
  }
  mesAbierto = mes;
  marcarFilaActiva(mes);
  caja.hidden = false;

  const c = fila.contador;
  const sello = c?.horas && c.estimadas === c.horas ? ` <span class="sello">estimado</span>` : "";
  const ficha = (rotulo, valor, unidad, clase) =>
    Number.isFinite(valor) ? htmlCifra({ rotulo, valor: numero(valor, 1), unidad, clase }) : "";

  const conceptos = [
    ["Comprado en punta (P1)", fila.medido?.P1, c?.P1, fila.factura?.P1],
    ["Comprado en llano (P2)", fila.medido?.P2, c?.P2, fila.factura?.P2],
    ["Comprado en valle (P3)", fila.medido?.P3, c?.P3, fila.factura?.P3],
    ["Comprado en total", fila.medido?.total, c?.total, fila.factura?.total],
    ["Vertido a la red", fila.medido?.excedentes, c?.vertido, fila.factura?.excedentes],
  ];
  const dato = (valor, rotulo) => `<td role="cell" class="numero" data-rotulo="${rotulo}">${Number.isFinite(valor) ? `${numero(valor)} kWh` : "—"}</td>`;

  const faltan = [];
  if (!Number.isFinite(fila.medido?.total)) faltan.push("el fichero del datalogger");
  if (!Number.isFinite(fila.factura?.total)) faltan.push("la factura");
  const cotejo = cotejarFactura(fila.factura, null, [...leerCurvas().values()].flat(), new Set(fila.festivos || []));
  const diagnostico = diagnosticoCotejo(fila.factura || {}, cotejo);

  const clave = (nombre, color) => `<span><i style="background:${color}"></i>${nombre}</span>`;
  caja.innerHTML =
    `<div class="detalle-cabeza">` +
    `<h3 class="detalle-mes">${nombreMes(fila.mes)}${sello}</h3>` +
    `<p class="ayuda">${fila.dias} días con registros${fila.cobertura ? ` · ${numero(fila.cobertura.horas, 1)} de ${numero(fila.cobertura.esperadas, 0)} horas de Solarman` : " · cobertura horaria de Solarman sin verificar"}${fila.guardado ? ` · última actualización ${new Date(fila.guardado).toLocaleDateString("es-ES")}` : ""}.` +
    (faltan.length ? ` Falta cargar ${faltan.join(" y ")} de este mes.` : "") +
    (periodoFactura(fila.factura) ? ` La factura cubre del ${fechaCorta(fila.factura.desde)} al ${fechaCorta(new Date(+periodoFactura(fila.factura).hasta - 1))}; los otros totales son del mes y pueden no cubrir el mismo tramo.` : " El periodo de la factura no está verificado.") +
    (fila.facturaPendiente ? ` ${fila.facturaPendiente}` : "") +
    (fila.notaDatos ? ` ${fila.notaDatos}` : "") +
    `</p><p class="veredicto ${diagnostico.tono}">${diagnostico.mensaje}</p></div>` +
    `<div class="lectura-cifras detalle-cifras">` +
    ficha(`Producción solar ${htmlIcono("i-sol")}`, fila.medido?.produccion, "kWh", "c-sol") +
    ficha(`Consumo de la casa ${htmlIcono("i-sol")}`, fila.medido?.consumo, "kWh", "c-casa") +
    ficha(`Comprado ${htmlIcono("i-contador")} datadis`, c?.total, "kWh", "c-red") +
    ficha(`Vertido ${htmlIcono("i-contador")} datadis`, c?.vertido, "kWh", "c-vertido") +
    ficha(`Importe ${htmlIcono("i-documento")}`, fila.factura?.importe, "€", "c-importe") +
    `</div>` +
    `<div class="detalle-cuerpo">` +
    `<div class="tabla-envoltorio"><table class="tabla detalle-tabla" role="table">` +
    `<thead role="rowgroup"><tr role="row"><th role="columnheader">Concepto</th><th role="columnheader" class="numero">${htmlFuente("solarman")}</th><th role="columnheader" class="numero">${htmlFuente("datadis")}</th><th role="columnheader" class="numero">${htmlFuente("factura")}</th></tr></thead><tbody role="rowgroup">` +
    conceptos
      .map(
        ([etiqueta, propio, contador, factura]) =>
          `<tr role="row"><th role="rowheader" scope="row">${etiqueta}</th>${dato(propio, "Solarman")}${dato(contador, "datadis")}${dato(factura, "Factura")}</tr>`
      )
      .join("") +
    `</tbody></table></div>` +
    (fila.detalle?.length
      ? `<div class="detalle-grafica"><h4>Día a día, según tu instalación</h4>` +
        `<div class="leyenda">${clave("Producción", COLORES.produccion)}${clave("Comprado", COLORES.importada)}${clave("Vertido", COLORES.exportada)}</div>` +
        `<div class="lienzo medio"><canvas id="detalleDiario"></canvas></div></div>`
      : "") +
    `</div>`;

  if (fila.detalle?.length) {
    barrasAgrupadas($("detalleDiario"), {
      etiquetas: fila.detalle.map(([clave]) => clave.slice(-2)),
      series: [
        { nombre: "Producción", color: COLORES.produccion, valores: fila.detalle.map((d) => d[1]) },
        { nombre: "Comprado", color: COLORES.importada, valores: fila.detalle.map((d) => d[3]) },
        { nombre: "Vertido", color: COLORES.exportada, valores: fila.detalle.map((d) => d[4]) },
      ],
    });
  }
  if (desplazar) {
    const quieto = matchMedia("(prefers-reduced-motion: reduce)").matches;
    caja.scrollIntoView({ behavior: quieto ? "auto" : "smooth", block: "nearest" });
  }
}

function pintarGraficaHistorico(filas) {
  const lienzo = $("graficaHistorico").parentElement;
  lienzo.hidden = filas.length < 2;
  $("leyendaHistorico").hidden = filas.length < 2;
  if (filas.length < 2) return;

  // Cada fuente lleva el color de su etiqueta de procedencia; la factura (dinero) va en --texto-2.
  leyenda("leyendaHistorico", [
    ["Comprado según tu instalación", COLORES.produccion],
    ["Comprado según el contador", COLORES.carga],
    ["Comprado según la factura", COLORES.importe],
  ]);
  barrasAgrupadas($("graficaHistorico"), {
    etiquetas: filas.map((f) => f.mes),
    series: [
      { nombre: "Instalación", color: COLORES.produccion, valores: filas.map((f) => f.medido?.total ?? null) },
      { nombre: "Contador", color: COLORES.carga, valores: filas.map((f) => f.contador?.total ?? null) },
      { nombre: "Factura", color: COLORES.importe, valores: filas.map((f) => f.factura?.total ?? null) },
    ],
  });
}

// --- Gráficas --------------------------------------------------------------

function prepararGraficas() {
  const selector = $("selectorDia");
  selector.innerHTML = estado.dias
    .map((dia) => `<option value="${dia.clave}">${dia.fecha.toLocaleDateString("es-ES", { weekday: "short", day: "numeric", month: "short" })}</option>`)
    .join("");
  if (estado.dias.length) selector.value = estado.dias.at(-1).clave;
  $("graficas").hidden = false;
  pintarDia();
  pintarMes();
}

function leyenda(elemento, entradas) {
  $(elemento).innerHTML = entradas.map(([nombre, color]) => `<span><i style="background:${color}"></i>${nombre}</span>`).join("");
}

// El día se cuenta como relato (§5.5): momentos, escenario fijo y vista compacta viven en relato-vista.js.
function pintarDia() {
  const clave = $("selectorDia").value;
  const registros = estado.serie.registros.filter((p) => claveDia(p.instante) === clave);
  if (!registros.length) return;
  pintarRelato({ clave, registros, serie: estado.serie, festivos: estado.festivos });
}

function pintarMes() {
  leyenda("leyendaMes", [
    ["Cubierto por el sol y la batería", COLORES.produccion],
    ["Comprado a la red", COLORES.importada],
  ]);
  barrasApiladas($("graficaMes"), {
    etiquetas: estado.dias.map((dia) => String(dia.fecha.getDate())),
    capas: [
      { nombre: "Autoconsumo", color: COLORES.produccion, valores: estado.dias.map((d) => d.autoconsumo) },
      { nombre: "Red atribuida a la casa", color: COLORES.importada, valores: estado.dias.map((d) => Math.max(0, d.consumo - d.autoconsumo)) },
    ],
  });

  const { unidadesRol } = estado.serie;
  const indicePorDia = new Map(estado.dias.map((dia, i) => [dia.clave, i]));
  const matriz = estado.dias.map(() => new Array(24).fill(null));
  for (const punto of estado.serie.registros) {
    const fila = indicePorDia.get(claveDia(punto.instante));
    if (fila === undefined) continue;
    const kwh = unidadesRol.importada === "kWh" ? punto.importada || 0 : ((punto.importada || 0) * punto.horas) / 1000;
    if (punto.horas > 0) matriz[fila][punto.instante.getHours()] = (matriz[fila][punto.instante.getHours()] ?? 0) + kwh;
  }
  mapaCalor($("graficaCalor"), { dias: estado.dias.map((d) => d.clave), matriz });
}

// --- Contador (datadis) ----------------------------------------------------

const contador = { suministros: [], curvas: leerCurvas() };

function refrescarMesesContador() {
  // Traer de la nube o restaurar una copia mete curvas nuevas en disco: hay que releerlas.
  contador.curvas = estado.demo ? agruparPorMes(estado.demo.curva) : leerCurvas();
  const descargados = [...contador.curvas.keys()].sort();
  const elegido = $("mesContador").value;
  const opciones = descargados.map((m) => `<option value="${m}">${nombreMes(m)}</option>`).join("");
  const mes = descargados.includes(elegido) ? elegido : descargados[descargados.length - 1] ?? "";
  for (const id of ["mesContador", "mesContadorDia"]) {
    $(id).innerHTML = opciones;
    $(id).value = mes;
  }
  pintarCurvaContador();
  revisionCostes++;
  pintarComparacion();
}

function marcaDatadis(texto, tono = "") {
  const marca = $("estadoDatadis");
  marca.className = `estado ${tono}`;
  marca.textContent = texto;
}

function suministroElegido() {
  return contador.suministros[Number($("suministroDatadis").value)] || null;
}

async function entrarEnDatadis(evento) {
  evento.preventDefault();
  const clave = $("claveDatadis").value;
  marcaDatadis("Entrando en datadis…");
  try {
    await datadis.entrar($("nifDatadis").value, clave);
    $("claveDatadis").value = "";
    contador.suministros = await datadis.suministros();
    if (!contador.suministros.length) throw new Error("Datadis no devuelve ningún suministro a tu nombre.");
    $("suministroDatadis").innerHTML = contador.suministros
      .map((s, i) => `<option value="${i}">${s.cups} · ${s.direccion || s.distribuidora || ""}</option>`)
      .join("");
    const hoy = new Date();
    $("hastaDatadis").value = `${hoy.getFullYear()}-${String(hoy.getMonth() + 1).padStart(2, "0")}`;
    $("desdeDatadis").value = `${hoy.getFullYear() - 1}-${String(hoy.getMonth() + 1).padStart(2, "0")}`;
    sugerirPeriodoDatadis();
    $("descargaDatadis").hidden = false;
    marcaDatadis(`Dentro · ${contador.suministros.length} suministro${contador.suministros.length === 1 ? "" : "s"}`);
    pintarContrato();
  } catch (error) {
    marcaDatadis(error.message, "error");
  }
}

async function pintarContrato() {
  const suministro = suministroElegido();
  const caja = $("contratoDatadis");
  if (!suministro) return;
  caja.innerHTML = "<p class='ayuda'>Consultando el contrato…</p>";
  try {
    const lista = await datadis.contratos(suministro.cups, suministro.codigoDistribuidora);
    if (!lista.length) {
      caja.innerHTML = "<p class='ayuda'>Datadis no devuelve detalle de contrato para este suministro.</p>";
      return;
    }
    caja.innerHTML =
      `<h3>Cómo está dado de alta tu suministro</h3>` +
      `<div class="tabla-envoltorio"><table class="tabla"><thead><tr>` +
      `<th>Desde</th><th>Hasta</th><th>Comercializadora</th><th class="numero">Potencia</th><th>Autoconsumo</th>` +
      `</tr></thead><tbody>` +
      lista
        .map(
          (c) =>
            `<tr><td>${c.desde || "—"}</td><td>${c.hasta || "—"}</td><td>${c.comercializadora || "—"}</td>` +
            `<td class="numero">${Array.isArray(c.potencia) ? c.potencia.join(" / ") : c.potencia ?? "—"} kW</td>` +
            `<td>${c.autoconsumo ?? "—"}</td></tr>`
        )
        .join("") +
      `</tbody></table></div>` +
      `<details class="crudo"><summary>Ver todo lo que devuelve datadis</summary><pre>${JSON.stringify(lista.map((c) => c.crudo), null, 2)}</pre></details>`;
  } catch (error) {
    caja.innerHTML = `<p class="veredicto mal">${error.message}</p>`;
  }
}

function resumirCurva(registros) {
  return resumirContador(registros, estado.festivos || new Set());
}

function anotarContador(mes, resumen) {
  const previo = leerHistorico().find((m) => m.mes === mes);
  guardarMes({ dias: resumen.dias, medido: {}, factura: {}, ...previo, mes, contador: resumen });
}

async function bajarDeDatadis() {
  const suministro = suministroElegido();
  if (!suministro) return;
  const meses = datadis.mesesEntre($("desdeDatadis").value, $("hastaDatadis").value);
  if (!meses.length) {
    marcaDatadis("El mes inicial es posterior al final.", "error");
    return;
  }
  $("bajarDatadis").disabled = true;
  let bajados = 0;
  let corte = null;
  for (const tramo of porAnios(meses)) {
    const desde = tramo[0];
    const hasta = tramo[tramo.length - 1];
    const rotulo = desde === hasta ? desde : `${desde} → ${hasta}`;
    marcaDatadis(`Bajando ${rotulo}…`);
    try {
      const curva = await conEspera(rotulo, () =>
        datadis.curvaHoraria(suministro.cups, suministro.codigoDistribuidora, desde, hasta, suministro.tipoPunto));
      for (const [clave, puntos] of agruparPorMes(curva)) {
        guardarCurva(clave, puntos);
        const guardados = leerCurvas().get(clave);
        contador.curvas.set(clave, guardados);
        anotarContador(clave, resumirCurva(guardados));
        bajados++;
      }
    } catch (error) {
      corte = { mes: desde, motivo: error.message };
      break;
    }
    await pausa(1000);
  }
  $("bajarDatadis").disabled = false;
  if (corte) {
    marcaDatadis(
      `${corte.motivo} Se cortó en ${corte.mes} y van ${bajados} meses guardados. ` +
        `Pon ${corte.mes.replace("/", "-")} en «desde» y dale otra vez para seguir.`,
      "error",
    );
  } else if (bajados) {
    const sinDatos = meses.length - bajados;
    const nota = sinDatos > 0 ? ` · ${sinDatos} sin datos en datadis` : "";
    marcaDatadis(`Listo · ${bajados} mes${bajados === 1 ? "" : "es"} del contador${nota}`);
  } else {
    marcaDatadis("Datadis no ha devuelto datos de ningún mes de ese rango.", "error");
  }
  if (bajados) sincronizarGuardado();
  pintarHistorico();
  refrescarMesesContador();
}

// Datadis no sirve mas de un anio por peticion, asi que se pide a trozos de doce meses.
function porAnios(meses) {
  const tramos = [];
  for (let desde = 0; desde < meses.length; desde += 12) tramos.push(meses.slice(desde, desde + 12));
  return tramos;
}

function agruparPorMes(curva) {
  const meses = new Map();
  for (const punto of curva) {
    const clave = `${punto.instante.getFullYear()}-${String(punto.instante.getMonth() + 1).padStart(2, "0")}`;
    if (!meses.has(clave)) meses.set(clave, []);
    meses.get(clave).push(punto);
  }
  return meses;
}

const pausa = (ms) => new Promise((seguir) => setTimeout(seguir, ms));

// Datadis corta a las pocas peticiones seguidas y su ventana dura minutos, no segundos.
async function conEspera(rotulo, intento) {
  const esperas = [60, 120, 240];
  for (let vuelta = 0; ; vuelta++) {
    try {
      return await intento();
    } catch (error) {
      if (!error.limitado || vuelta >= esperas.length) throw error;
      for (let resto = esperas[vuelta]; resto > 0; resto--) {
        marcaDatadis(`Datadis va saturado. Reintento ${rotulo} en ${resto} s…`);
        await pausa(1000);
      }
    }
  }
}

// Un contador que compensa bien nunca registra entrada y salida a la vez en la misma hora.
function analizarSolape(curva) {
  const dias = new Map();
  let horas = 0;
  let kwh = 0;
  for (const punto of curva) {
    const clave = claveDia(punto.instante);
    if (!dias.has(clave)) dias.set(clave, { clave, matriz: new Array(24).fill(null), kwh: 0 });
    const dia = dias.get(clave);
    const solape = Math.min(punto.consumo, punto.vertido);
    dia.matriz[punto.instante.getHours()] += solape;
    dia.kwh += solape;
    kwh += solape;
    if (solape >= 0.05) horas++;
  }
  return { dias: [...dias.values()].sort((a, b) => a.clave.localeCompare(b.clave)), horas, kwh };
}

// El primer día que se descuelga y ya no vuelve: ahí cambió algo.
function diaDelCambio(dias) {
  for (let i = 0; i < dias.length; i++) {
    if (dias[i].kwh < 1) continue;
    const siguientes = dias.slice(i + 1, i + 6);
    if (siguientes.filter((d) => d.kwh >= 1).length >= Math.min(3, siguientes.length)) return dias[i];
  }
  return null;
}

function pintarCurvaContador() {
  const mes = $("mesContador").value;
  const curva = contador.curvas.get(mes);
  $("solapeContador").hidden = !curva;
  if (!curva) {
    $("cotejoContador").hidden = true;
    return;
  }

  const { dias, horas, kwh } = analizarSolape(curva);
  const cambio = diaDelCambio(dias);
  const total = curva.reduce((suma, p) => suma + p.consumo, 0);
  const resumen = leerHistorico().find((m) => m.mes === mes)?.contador;
  const inventado = Boolean(resumen?.horas) && resumen.estimadas === resumen.horas;
  const solape =
    kwh < 2
      ? `<p class="veredicto bien">En las horas disponibles de ${nombreMes(mes)} el solape de compra y vertido es de ${numero(kwh, 1)} kWh. ` +
        `No hay un solape horario significativo en esta curva.</p>`
      : inventado
        ? `<p class="veredicto regular">Hay ${numero(kwh, 1)} kWh en ${horas} horas con energía entrando y saliendo a la vez. ` +
          `Como las horas están estimadas, este patrón no permite diagnosticar el contador.</p>`
        : `<p class="veredicto regular">En ${nombreMes(mes)} hay <b>${numero(kwh, 1)} kWh</b> de solape de compra y vertido en ${horas} horas publicadas. ` +
          `Una curva horaria no prueba que los flujos fueran simultáneos ni que exista un cobro indebido. Comprueba el tipo de curva y su balance neto antes de reclamar.` +
          `</p>`;
  $("veredictoSolape").innerHTML = panelEstimado(mes) + solape;

  mapaCalor($("mapaSolape"), { dias: dias.map((d) => d.clave), matriz: dias.map((d) => d.matriz) });

  const porDia = new Map();
  for (const punto of curva) {
    const clave = claveDia(punto.instante);
    if (!porDia.has(clave)) porDia.set(clave, { compra: 0, vertido: 0 });
    porDia.get(clave).compra += punto.consumo;
    porDia.get(clave).vertido += punto.vertido;
  }

  const propios = estado.dias?.length ? estado.dias : [];
  const mismoMes = propios.length && mesDominante(propios.map((d) => d.fecha)) === mes;
  pintarDiasImposibles(porDia, mismoMes ? propios : []);

  $("cotejoContador").hidden = !mismoMes;
  if (!mismoMes) return;

  const etiquetas = propios.map((d) => String(d.fecha.getDate()));
  const serie = (rol, campo) => [
    { nombre: "Instalación", color: COLORES.descarga, valores: propios.map((d) => d[rol]) },
    { nombre: "Contador", color: COLORES.importada, valores: propios.map((d) => porDia.get(d.clave)?.[campo] ?? null) },
  ];
  leyenda("leyendaDiaria", [["Tu instalación", COLORES.descarga], ["El contador", COLORES.importada]]);
  barrasAgrupadas($("compraDiaria"), { etiquetas, series: serie("importada", "compra") });
  barrasAgrupadas($("vertidoDiario"), { etiquetas, series: serie("exportada", "vertido") });
}

// Datadis marca cada hora como medida o estimada: un mes estimado entero no es una lectura.
function panelEstimado(mes) {
  const meses = leerHistorico();
  const fila = meses.find((m) => m.mes === mes);
  const c = fila?.contador;
  if (!c?.horas) return "";

  const nadaEstimado = !c.estimadas;
  const todoEstimado = c.estimadas === c.horas;
  const porcentaje = (c.estimadas / c.horas) * 100;
  // Se redondea solo la parte estimada y la real se saca de ella: asi las dos suman 100.
  const casiNada = porcentaje > 0 && porcentaje < 1;
  const cifraEstimado = casiNada ? "<1%" : `${Math.round(porcentaje)}%`;
  const cifraReal = casiNada ? ">99%" : `${100 - Math.round(porcentaje)}%`;
  const enMeses = (clave) => Number(clave.slice(0, 4)) * 12 + Number(clave.slice(5, 7));
  // A igual distancia gana el mes posterior: refleja la instalación tal y como está hoy.
  const referencia = meses
    .filter((m) => m.mes !== mes && m.contador?.horas && !m.contador.estimadas && m.contador.dias >= 28)
    .sort((a, b) => {
      const cerca = Math.abs(enMeses(a.mes) - enMeses(mes)) - Math.abs(enMeses(b.mes) - enMeses(mes));
      return cerca || enMeses(b.mes) - enMeses(a.mes);
    })[0];

  const cifras = [[numero(c.total, 0), "kWh de la curva disponible"]];
  if (Number.isFinite(fila.medido?.total)) cifras.push([numero(fila.medido.total, 0), "kWh midió tu casa"]);
  // El mes de contraste solo hace falta para juzgar uno estimado.
  if (referencia && !nadaEstimado) cifras.push([numero(referencia.contador.total, 0), `kWh en ${nombreMes(referencia.mes)}, con lectura real`]);

  const pie = nadaEstimado
    ? `de las horas disponibles son reales: ${c.horas} horas publicadas.`
    : todoEstimado
      ? `de las ${c.horas} horas disponibles están estimadas; no son lecturas reales.`
      : `de las horas disponibles están estimadas: ${c.estimadas} de ${c.horas}.`;

  return (
    `<div class="titular ${nadaEstimado ? "bien" : todoEstimado ? "mal" : "regular"}">` +
    `<p class="titular-etiqueta">${nombreMes(mes)} en tu contador</p>` +
    `<div class="titular-par">` +
    `<div class="estimado"><b>${cifraEstimado}</b><small>estimado</small></div>` +
    `<div class="real"><b>${cifraReal}</b><small>lectura real</small></div>` +
    `</div>` +
    `<p class="titular-pie">${pie} ${c.cobertura ? `Cobertura: ${numero(c.cobertura.horas, 0)} de ${numero(c.cobertura.esperadas, 0)} horas del mes.` : "Cobertura mensual sin verificar."}</p>` +
    `<div class="titular-cifras">` +
    cifras.map(([valor, pie]) => `<div><b>${valor}</b><small>${pie}</small></div>`).join("") +
    `</div></div>`
  );
}

// Nadie puede verter más de lo que genera: si un día se dispara, ese dato está mal.
function pintarDiasImposibles(porDia, propios) {
  const caja = $("diasImposibles");
  const vertidos = [...porDia.values()].map((d) => d.vertido).sort((a, b) => a - b);
  const centro = vertidos[Math.floor(vertidos.length / 2)] || 0;
  const produccion = new Map(propios.map((d) => [d.clave, d.produccion]));

  const sospechosos = [];
  for (const [clave, dia] of porDia) {
    const techo = produccion.get(clave);
    const razones = [];
    if (techo != null && dia.vertido > techo * 1.2 + 2) {
      razones.push(`Solarman registró ${numero(techo, 1)} kWh de producción, con cobertura que debe comprobarse`);
    }
    if (centro > 0 && dia.vertido > centro * 4) {
      razones.push(`el resto de días del mes rondan ${numero(centro, 1)} kWh`);
    }
    if (razones.length) sospechosos.push({ clave, dia, razones });
  }
  caja.hidden = !sospechosos.length;
  if (!sospechosos.length) return;

  caja.innerHTML =
    `<p class="veredicto regular">Hay ${sospechosos.length} días con diferencias o vertido elevado que conviene revisar. ` +
    `No demuestran por sí solos un error: comprueba cobertura, batería y calidad de la curva.</p>` +
    `<ul class="lista-avisos">` +
    sospechosos
      .map(
        ({ clave, dia, razones }) =>
          `<li><b>${clave}</b>: el contador apuntó <b>${numero(dia.vertido, 1)} kWh vertidos</b> y ${numero(dia.compra, 1)} comprados, ` +
          `cuando ${razones.join(" y ")}.</li>`
      )
      .join("") +
    `</ul>`;
}

// --- Arranque --------------------------------------------------------------

conectarZona("soltarDatos", "ficheroDatos", cargarDatos);
conectarZona("soltarFactura", "ficheroFactura", cargarFactura);
$("recalcular").addEventListener("click", recalcular);

$("guardarMes").addEventListener("click", () => {
  const registro = componerMes();
  if (!registro) return;
  guardarMes(registro);
  sincronizarGuardado();
  pintarHistorico();
  avisar(`Guardado ${nombreMes(registro.mes)}. Cuando tengas varios meses, la tabla enseña cuál se sale del patrón.`);
});

$("exportarHistorico").addEventListener("click", () => {
  const blob = new Blob([exportarTodo()], { type: "application/json" });
  const enlace = document.createElement("a");
  enlace.href = URL.createObjectURL(blob);
  enlace.download = `solar-monitor-${new Date().toISOString().slice(0, 10)}.json`;
  enlace.click();
  URL.revokeObjectURL(enlace.href);
});

$("ficheroHistorico").addEventListener("change", async (evento) => {
  const fichero = evento.target.files[0];
  if (!fichero) return;
  try {
    const r = importarHistorico(await fichero.text());
    pintarHistorico();
    refrescarMesesContador();
    avisar(`Copia restaurada: ${r.nuevos} meses nuevos y ${r.fusionados} completados. Lo que ya tenías no se ha perdido.`);
  } catch (error) {
    avisar(`No se ha podido leer la copia: ${error.message}`);
  }
  evento.target.value = "";
});

function marcarNube(mensaje) {
  const sello = $("estadoNube");
  sello.textContent = mensaje ?? (hayNube() ? "activa" : "sin configurar");
  sello.classList.toggle("apagada", !hayNube());
}

$("guardarNube").addEventListener("click", () => {
  configurarNube($("urlNube").value, $("claveNube").value);
  aplicarContratoAlInforme();
  marcarNube();
  avisar(hayNube() ? "Sincronización configurada. Pega esta misma clave en tus otros dispositivos." : "Sincronización desactivada.");
});

$("subirNube").addEventListener("click", async () => {
  if (!hayNube()) return avisar("Antes hay que rellenar la dirección del Worker y la clave maestra.");
  marcarNube("subiendo…");
  try {
    const r = await subirANube();
    pintarHistorico();
    refrescarMesesContador();
    marcarNube("activa");
    avisar(`Histórico subido y cifrado (${Math.round(r.bytes / 1024)} kB).`);
  } catch (error) {
    marcarNube(`error: ${error.message}`);
    avisar(`No se ha podido subir: ${error.message}`);
  }
});

$("bajarNube").addEventListener("click", async () => {
  if (!hayNube()) return avisar("Antes hay que rellenar la dirección del Worker y la clave maestra.");
  marcarNube("bajando…");
  try {
    const r = await bajarDeNube();
    marcarNube("activa");
    restaurarSerie();
    pintarHistorico();
    refrescarMesesContador();
    avisar(r.vacio ? "En la nube todavía no hay nada guardado." : `Traído de la nube: ${r.nuevos} meses nuevos y ${r.fusionados} completados.`);
  } catch (error) {
    marcarNube(`error: ${error.message}`);
    avisar(`No se ha podido traer: ${error.message}`);
  }
});

if (!MODO_DEMO) {
  $("urlNube").value = urlNube();
  $("claveNube").value = claveMaestra();
  marcarNube();
}

// Al abrir, lo de la nube se funde con lo de este navegador antes de pintar nada.
if (!MODO_DEMO && hayNube()) {
  bajarDeNube()
    .then((r) => {
      if (!r.vacio && (r.nuevos || r.fusionados)) {
        restaurarSerie();
        pintarHistorico();
        refrescarMesesContador();
      }
      marcarNube("activa");
    })
    .catch((error) => marcarNube(`error: ${error.message}`));
}

// El ultimo mes se recupera del navegador para no tener que rearrastrar el .xlsx.
let serieEnPantalla = null;

function restaurarSerie() {
  const guardado = leerSerie();
  // Un fichero recien cargado manda sobre lo guardado.
  if (!guardado || `${guardado.mes}:${guardado.guardado}` === serieEnPantalla || estado.filas.length) return;
  const serie = deserializarSerie(guardado.serie);
  if (!serie) return;
  estado.serie = serie;
  serieEnPantalla = `${guardado.mes}:${guardado.guardado}`;
  const mes = leerHistorico().find((m) => m.mes === guardado.mes);
  $("festivos").value = (mes?.festivos || []).map((f) => f.split("-").reverse().join("/")).join(", ");
  refrescarConSerie();
  $("estadoDatos").textContent = `${nombreMes(guardado.mes)} · guardado en este navegador`;
}

if (estado.demo) {
  estado.serie = estado.demo.serie;
  estado.factura = estado.demo.factura;
  estado.mesFactura = mesDeFactura(estado.factura);
  $("estadoFactura").textContent = "Factura ficticia de ejemplo";
  $("estadoDatos").textContent = "Serie SolarMAN de ejemplo";
  refrescarConSerie();
} else {
  restaurarSerie();
  if (!estado.factura) {
    const ultima = leerHistorico().filter(({factura}) => Number.isFinite(factura?.total) && periodoFactura(factura))
      .sort((a,b) => +new Date(b.factura.hasta) - +new Date(a.factura.hasta))[0];
    if (ultima) actualizarFacturaGuardada(ultima.mes);
  }
}
pintarHistorico();
refrescarMesesContador();
$("accesoDatadis").addEventListener("submit", entrarEnDatadis);
$("suministroDatadis").addEventListener("change", pintarContrato);
$("bajarDatadis").addEventListener("click", bajarDeDatadis);
// Los dos selectores de mes del contador viven en pestanas distintas pero mandan lo mismo.
for (const id of ["mesContador", "mesContadorDia"]) {
  $(id).addEventListener("change", (evento) => {
    $(id === "mesContador" ? "mesContadorDia" : "mesContador").value = evento.target.value;
    pintarCurvaContador();
  });
}
$("selectorDia").addEventListener("change", () => {
  pintarDia();
  refrescarCostes({fecha:$("selectorDia").value});
});
$("diaAnterior").addEventListener("click", () => moverDia(-1));
$("diaSiguiente").addEventListener("click", () => moverDia(1));

function moverDia(paso) {
  const selector = $("selectorDia");
  const indice = selector.selectedIndex + paso;
  if (indice < 0 || indice >= selector.options.length) return;
  selector.selectedIndex = indice;
  pintarDia();
  refrescarCostes({fecha:selector.value});
}

let temporizador;
window.addEventListener("resize", () => {
  if (!estado.serie) return;
  clearTimeout(temporizador);
  temporizador = setTimeout(() => {
    pintarDia();
    pintarMes();
  }, 150);
});

// --- Curva archivada por el Worker -------------------------------------------

// Mismas cabeceras que el Excel de Solarman: asi pasa por el mismo camino.
const CABECERAS_SOLARMAN = [
  "Hora actualizada", "Potencia de producción(W)", "Potencia de consumo(W)", "Poder adquisitivo(W)",
  "Potencia de alimentación(W)", "Potencia de carga(W)", "Poder de descarga(W)", "SoC(%)",
];

async function prepararDesdeSolarman() {
  if (MODO_DEMO || !hayNube()) return;
  try {
    const respuesta = await pedirNube("/solarman/curva");
    if (!respuesta.ok) return;
    const meses = Object.entries(await respuesta.json()).sort(([a], [b]) => b.localeCompare(a));
    if (!meses.length) return;
    $("mesSolarman").replaceChildren(
      ...meses.map(([mes, dias]) => {
        const opcion = document.createElement("option");
        opcion.value = mes;
        opcion.textContent = `${nombreMes(mes)} (${dias} días)`;
        return opcion;
      })
    );
    $("desdeSolarman").hidden = false;
  } catch {
    // Sin conexión con la nube la tarjeta simplemente no aparece.
  }
}

const archivoParaCostes = new Map();
async function leerArchivoSolarMAN(mes) {
  if (MODO_DEMO || !hayNube()) return null;
  if (archivoParaCostes.has(mes)) return archivoParaCostes.get(mes);
  const pendiente = (async () => {
    try {
      const respuesta = await pedirNube(`/solarman/curva?mes=${encodeURIComponent(mes)}`);
      if (!respuesta.ok) return null;
      const { dias } = await respuesta.json();
      const f = Object.keys(dias || {}).sort().flatMap((dia) =>
        dias[dia].map(([t,...valores]) => [new Date(t*1000),...valores.map((v)=>v ?? "")]));
      return f.length ? construirSerie(f,detectarRoles(CABECERAS_SOLARMAN),CABECERAS_SOLARMAN.map(unidadDeCabecera)) : null;
    } catch { return null; }
  })();
  archivoParaCostes.set(mes,pendiente);
  pendiente.then((r)=>{ if (!r) archivoParaCostes.delete(mes); });
  return pendiente;
}

async function serieParaCostes({desde,hasta}, propia) {
  if (MODO_DEMO || !hayNube()) return propia;
  const meses = [...new Set(diasMadrid(desde,hasta).map(d=>d.slice(0,7)))];
  const series = [];
  for(let i=0;i<meses.length;i+=3) {
    series.push(...(await Promise.all(meses.slice(i,i+3).map(leerArchivoSolarMAN))).filter(Boolean));
  }
  if (!series.length) return propia;
  const base = propia ?? series[0];
  const compatibles = series.filter(s=>JSON.stringify(s.unidadesRol)===JSON.stringify(base.unidadesRol));
  const map = new Map(compatibles.flatMap(s=>s.registros).map(r=>[+r.instante,r]));
  // Al combinar intervalos solo se toma un punto por instante, con prioridad para
  // el Excel cargado por la persona. El cálculo recorta el periodo y mide los huecos.
  for(const r of propia?.registros || []) map.set(+r.instante,r);
  const registros = [...map.values()].sort((a,b)=>a.instante-b.instante);
  return registros.length ? {...base,registros} : propia;
}

async function traerDeSolarman() {
  const marca = $("estadoSolarman");
  const mes = $("mesSolarman").value;
  marca.className = "estado";
  marca.textContent = "Trayendo…";
  try {
    const respuesta = await pedirNube(`/solarman/curva?mes=${encodeURIComponent(mes)}`);
    if (!respuesta.ok) throw new Error(`La nube ha respondido ${respuesta.status}.`);
    const { dias } = await respuesta.json();
    const filas = Object.keys(dias)
      .sort()
      .flatMap((dia) => dias[dia].map(([t, ...valores]) => [new Date(t * 1000), ...valores.map((v) => v ?? "")]));
    estado.cabeceras = CABECERAS_SOLARMAN;
    estado.filas = filas;
    estado.unidades = CABECERAS_SOLARMAN.map(unidadDeCabecera);
    estado.roles = detectarRoles(CABECERAS_SOLARMAN);
    marca.textContent = `${nombreMes(mes)} · ${filas.length.toLocaleString("es-ES")} registros de Solarman`;
    $("estadoDatos").textContent = "";
    pintarMapeo();
    recalcular();
  } catch (error) {
    marca.className = "estado error";
    marca.textContent = error.message;
  }
}

$("traerSolarman").addEventListener("click", traerDeSolarman);
prepararDesdeSolarman();

// --- Pestañas --------------------------------------------------------------

const PESTANAS = ["ahora", "consumo", "cuadra"];
function aplicarContratoAlInforme() {
  if (MODO_DEMO || !hayNube()) return;
  const fecha = new Intl.DateTimeFormat("sv-SE", { timeZone:"Europe/Madrid", year:"numeric", month:"2-digit", day:"2-digit" }).format(new Date());
  const { reguladaDesde } = leerTarifaCostes();
  void sincronizarContratoInforme(pedirNube, {
    origen:urlNube(), fecha, modo:reguladaDesde && fecha >= reguladaDesde ? "regulada" : "fija",
  }).catch(() => { /* El informe sigue disponible; al reabrir la web se reintenta. */ });
}
aplicarContratoAlInforme();

const informe = iniciarInforme({ $, pedirNube, hayNube, abrirPestana });
let consumoVista = "dia";
let cargandoInforme = false;
function cargarInforme() {
  if (MODO_DEMO) {
    $("informeVista").textContent = "En el modo de ejemplo no se conecta al servidor. En tu cuenta, aquí se abre el informe diario.";
    return;
  }
  if (!cargandoInforme && $("informePlegado").open) {
    cargandoInforme = true;
    const ruta = location.hash;
    Promise.resolve(informe.cargar()).finally(() => {
      cargandoInforme = false;
      if (location.hash !== ruta && location.hash.startsWith("#informe=")) cargarInforme();
    });
  }
}
function repintarPanel(nombre) {
  if (nombre === "ahora") { pintarAhora(); cargarInforme(); }
  if (nombre === "cuadra") { pintarDesvios(); pintarCurvaContador(); }
  if (nombre === "consumo") {
    if (consumoVista === "meses") pintarHistorico();
    else if (estado.serie) { pintarDia(); pintarMes(); }
  }
  refrescarCostes();
}

function refrescarVacios() {
  $("panel-dia").querySelector(".vacio").hidden = !$("graficas").hidden;
  $("panel-meses").querySelector(".vacio").hidden = !$("historico").hidden;
}

function abrirPestana(ruta, guardarEnUrl = true) {
  const sub = (ruta || "").split("=")[0];
  const nombre = ["dia","meses"].includes(sub) ? "consumo"
    : sub === "datos" ? "cuadra" : sub === "informe" ? "ahora"
    : PESTANAS.includes(sub) ? sub : "ahora";
  if (sub === "dia" || sub === "meses") consumoVista = sub;
  for (const vista of ["dia","meses"]) {
    $(`panel-${vista}`).hidden = vista !== consumoVista;
    $(`pestana-${vista}`).setAttribute("aria-pressed", String(vista === consumoVista));
  }
  for (const otra of PESTANAS) {
    const activa = otra === nombre;
    $(`pestana-${otra}`).setAttribute("aria-selected", String(activa));
    $(`pestana-${otra}`).tabIndex = activa ? 0 : -1;
    $(`panel-${otra}`).hidden = !activa;
  }
  if (sub === "datos") $("fuentesPlegado").open = true;
  if (sub === "informe") $("informePlegado").open = true;
  if (guardarEnUrl) history.replaceState(null, "", `#${nombre === "consumo" ? consumoVista : ruta || nombre}`);
  repintarPanel(nombre);
  refrescarVacios();
}

for (const nombre of PESTANAS) $(`pestana-${nombre}`).addEventListener("click", () => abrirPestana(nombre));
for (const modo of ["dia","meses"]) $(`pestana-${modo}`).addEventListener("click", () => abrirPestana(modo));
$("mesConsumo").addEventListener("change", () => {
  pintarMesConsumo();
  refrescarCostes({mes:$("mesConsumo").value});
});
$("informePlegado").addEventListener("toggle", cargarInforme);
$("detalleFactura").addEventListener("toggle", () => { if ($("detalleFactura").open) pintarCurvaContador(); });
$("habitosPlegado").addEventListener("toggle", () => {
  if ($("habitosPlegado").open && estado.serie) { pintarMes(); pintarCurvaContador(); }
});
$("archivoPlegado").addEventListener("toggle", () => { if ($("archivoPlegado").open) pintarHistorico(); });
document.querySelector(".lista-pestanas").addEventListener("keydown", (evento) => {
  const paso = { ArrowLeft: -1, ArrowRight: 1 }[evento.key];
  if (!paso && !["Home","End"].includes(evento.key)) return;
  evento.preventDefault();
  const actual = PESTANAS.findIndex((n) => $(`pestana-${n}`).getAttribute("aria-selected") === "true");
  const destino = PESTANAS[evento.key === "Home" ? 0 : evento.key === "End" ? PESTANAS.length-1 : (actual + paso + PESTANAS.length) % PESTANAS.length];
  abrirPestana(destino);
  $(`pestana-${destino}`).focus();
});
window.addEventListener("hashchange", () => { if (location.hash !== "#contenido") abrirPestana(location.hash.slice(1), false); });
const vigilante = new MutationObserver(refrescarVacios);
for (const id of ["graficas","historico"]) vigilante.observe($(id), { attributes:true, attributeFilter:["hidden"] });

function sugerirPeriodoDatadis() {
  const periodo = periodoFactura(estado.factura);
  if (!periodo) return;
  $("desdeDatadis").value = claveDia(periodo.desde).slice(0,7);
  $("hastaDatadis").value = claveDia(new Date(+periodo.hasta - 1)).slice(0,7);
}
function enfocarFuente(id) {
  if ($("ajustes").open) $("ajustes").close();
  abrirPestana("datos");
  if (!$("descargaDatadis").hidden) { sugerirPeriodoDatadis(); $("desdeDatadis").focus(); }
  else $(id).focus();
}
$("irContador").addEventListener("click", () => enfocarFuente("nifDatadis"));
$("ajustesContador").addEventListener("click", () => enfocarFuente("nifDatadis"));
$("irSolar").addEventListener("click", () => $("ficheroDatos").click());
$("abrirAjustes").addEventListener("click", () => $("ajustes").showModal());
$("ajustesInforme").addEventListener("click", () => {
  $("ajustes").close();
  abrirPestana("informe");
  $("informePlegado").querySelector("summary").focus();
});
$("facturaManual").addEventListener("click", () => {
  estado.factura ||= { consumo: {}, precio: {}, texto: "" };
  const rango = periodoFactura(estado.factura);
  $("facturaDesde").value = rango ? claveDia(rango.desde) : "";
  $("facturaHasta").value = rango ? claveDia(new Date(+rango.hasta - 1)) : "";
  $("detalleFactura").open = true;
  $("fechasFactura").hidden = false;
  pintarComparacion();
  $("facturaDesde").focus();
});
$("guardarCifrasFactura").addEventListener("click", () => {
  const marca = $("guardadoFactura");
  if (MODO_DEMO) { marca.textContent = "Es un ejemplo; no se guarda en tu histórico."; return; }
  if (!periodoFactura(estado.factura) || valorFactura("total") == null) {
    marca.textContent = "Indica las fechas y los kWh de compra total antes de guardar.";
    return;
  }
  estado.factura.restaurada = false;
  try {
    guardarSolo();
    pintarHistorico();
    marca.textContent = "Cifras guardadas en este navegador.";
  } catch (error) {
    marca.textContent = `No se han guardado: ${error.message}`;
  }
});
$("fechasFactura").addEventListener("submit", (e) => {
  e.preventDefault();
  const desde = $("facturaDesde").value;
  const hasta = $("facturaHasta").value;
  if (hasta < desde) { avisar("El último día no puede ser anterior al primero."); return; }
  const leer = (dia) => new Date(...dia.split("-").map((n, i) => +n - (i === 1 ? 1 : 0)));
  const fin = leer(hasta);
  if (estado.factura.comercializadora === "Octopus") fin.setDate(fin.getDate() + 1);
  const periodoAnterior = periodoFactura(estado.factura);
  if (estado.factura.importeEnergia && (!periodoAnterior || +leer(desde) !== +new Date(estado.factura.desde) || +fin !== +new Date(estado.factura.hasta))) {
    estado.factura.periodoEditado = true;
  }
  Object.assign(estado.factura, { desde: leer(desde), hasta: fin, restaurada:false });
  estado.mesFactura = mesDeFactura(estado.factura);
  avisar("");
  pintarComparacion();
  guardarSolo();
  pintarHistorico();
});

function cambiarModoEjemplo() {
  const url = new URL(location.href);
  if (MODO_DEMO) url.searchParams.delete("demo"); else url.searchParams.set("demo","1");
  location.assign(url.href);
}
$("demoToggle").addEventListener("click", cambiarModoEjemplo);
$("abrirDemo").addEventListener("click", cambiarModoEjemplo);
if (MODO_DEMO) {
  $("barraEjemplo").hidden = false;
  $("abrirDemo").hidden = true;
  $("demoToggle").textContent = "Salir del ejemplo";
  document.querySelector(".preview-strip > p").textContent = "Datos ficticios · sin conexiones";
  for (const id of ["soltarFactura","soltarDatos","accesoDatadis","descargaDatadis","desdeSolarman","informeAjustes","nubePlegada","formAsesor"]) $(id).inert = true;
  for (const id of ["irContador","irSolar","ajustesContador","guardarMes","ficheroHistorico","tokenSolarman","vincularSolarman"]) $(id).disabled = true;
}
costes = iniciarCostes({
  $,
  contexto:()=>({
    serie:estado.serie, datadis:curvasCotejo(), factura:estado.factura,
    facturasGuardadas:estado.demo ? estado.demo.facturas : leerHistorico().map(m=>m.factura).filter(Boolean),
    festivos:estado.festivos, revision:revisionCostes,
  }),
  cargarSerie:serieParaCostes,
  demo:MODO_DEMO,
  leerTarifa:leerTarifaCostes,
});
if (estado.dias.length) costes.ponerDia(estado.dias.at(-1).clave);
$("costeFechaDia").addEventListener("change",()=>{
  const selector=$("selectorDia");
  const dia=$("costeFechaDia").value;
  if ([...selector.options].some(o=>o.value===dia)) {
    selector.value=dia;
    pintarDia();
  }
});
$("costeFechaMes").addEventListener("change",()=>{
  const selector=$("mesConsumo");
  const mes=$("costeFechaMes").value;
  if ([...selector.options].some(o=>o.value===mes)) {
    selector.value=mes;
    pintarMesConsumo();
  }
});
iniciarAhora({ visible: () => !$("panel-ahora").hidden });
abrirPestana(location.hash.slice(1), false);
document.fonts?.ready.then(() => {
  const abierta = PESTANAS.find((nombre) => !$(`panel-${nombre}`).hidden);
  if (abierta && abierta !== "ahora") repintarPanel(abierta);
});
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => navigator.serviceWorker.register("./sw.js").catch(() => {}));
}
