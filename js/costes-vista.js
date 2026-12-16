import { baseFacturaCompleta, estimarFacturaCompleta, facturaDelMes, importesFacturaPdf } from "./factura-real.js";
import { calcularCosteEnergia, inicioDiaMadrid } from "./coste-energia.js";
import { claveDia } from "./datos.js";
import { periodoFactura } from "./factura.js";
import { crearLectorMercado, diaMadrid, mercadoFicticio } from "./precios-historicos.js";

const HORA = 3600000;
const EUR = new Intl.NumberFormat("es-ES",{style:"currency",currency:"EUR"});
const num = new Intl.NumberFormat("es-ES",{maximumFractionDigits:2});
const fechaLarga = new Intl.DateTimeFormat("es-ES",{timeZone:"Europe/Madrid",dateStyle:"medium"});
const horaLarga = new Intl.DateTimeFormat("es-ES",{timeZone:"Europe/Madrid",hour:"2-digit",minute:"2-digit",timeZoneName:"shortOffset"});
const euros = (n) => Number.isFinite(n) ? EUR.format(n) : "—";
const kwh = (n) => Number.isFinite(n) ? `${num.format(n)} kWh` : "—";
const aproximado = (n) => Number.isFinite(n) ? `≈ ${euros(n)}` : "—";
const precioKwh = new Intl.NumberFormat("es-ES",{minimumFractionDigits:3,maximumFractionDigits:4});
const percent = (n) => `${num.format(n*100)} %`;
const mueveFecha = (d,n) => new Date(Date.parse(`${d}T00:00:00Z`) + n*86400000).toISOString().slice(0,10);

export function rangoCoste(tipo, valor, factura) {
  if (tipo === "Factura") {
    const p = periodoFactura(factura);
    return p ? {desde:inicioDiaMadrid(claveDia(p.desde)),hasta:inicioDiaMadrid(claveDia(p.hasta))} : null;
  }
  if (tipo === "Dia" && /^\d{4}-\d{2}-\d{2}$/.test(valor)) {
    const desde = inicioDiaMadrid(valor);
    return desde ? {desde,hasta:inicioDiaMadrid(mueveFecha(valor,1))} : null;
  }
  if (tipo === "Mes" && /^\d{4}-(0[1-9]|1[0-2])$/.test(valor)) {
    const [y,m] = valor.split("-").map(Number);
    return {desde:inicioDiaMadrid(`${valor}-01`),hasta:inicioDiaMadrid(new Date(Date.UTC(y,m,1)).toISOString().slice(0,10))};
  }
  return null;
}

function agruparFilas(filas, modo) {
  const salida = new Map();
  for (const f of filas) {
    const instante = new Date(f.instante);
    const clave = modo === "Dia" ? horaLarga.format(instante) : fechaLarga.format(instante);
    if (!salida.has(clave)) salida.set(clave,{compra:null,importe:null,ausente:false});
    const v = salida.get(clave);
    if (Number.isFinite(f.kwhComprados)) {
      v.compra = (v.compra ?? 0) + f.kwhComprados;
      if (f.costeConImpuestos == null) v.ausente = true;
      else v.importe = (v.importe ?? 0) + f.costeConImpuestos;
    }
  }
  return salida;
}

const TRAMOS = [["P1","Punta"],["P2","Llano"],["P3","Valle"]];

export function desgloseFactura(result,factura) {
  const validado = !factura?.periodoEditado && result.fuente === "Datadis" && result.completo && result.precioCompleto;
  return TRAMOS.map(([periodo,rotulo]) => {
    const linea = factura?.periodoEditado ? null : factura?.importeEnergia?.[periodo];
    // Si el PDF dibuja un tramo de 0 kWh sin importe, no hay una línea de gasto que verificar.
    const facturaEuros = Number.isFinite(linea) ? linea : !factura?.periodoEditado && factura?.consumo?.[periodo] === 0 ? 0 : null;
    const calculado = result.porPeriodo?.[periodo]?.costeSinImpuestos;
    return {periodo,rotulo,facturaEuros,calculado,diferencia: validado && Number.isFinite(facturaEuros) && Number.isFinite(calculado) ? calculado-facturaEuros : null};
  });
}

function detalleHTML(result,tipo,factura) {
  const diario = [...agruparFilas(result.filas,tipo)].map(([nombre,f]) =>
    `<tr><th scope="row">${nombre}</th><td class="numero">${kwh(f.compra)}</td><td class="numero">${f.ausente ? "—" : aproximado(f.importe)}</td></tr>`).join("");
  const precioMedio = result.importeMedioSinImpuestos;
  const filas = tipo === "Factura" ? desgloseFactura(result,factura) : [];
  const totalComparado = filas.length && filas.every((p)=>Number.isFinite(p.diferencia)) ? filas.reduce((acc,p)=>acc+p.diferencia,0) : null;
  return `${filas.length ? `<details class="fold coste-detalle" open><summary>Comparar energía antes de impuestos</summary>
      <p class="ayuda">No compara el total de la factura. Las diferencias se muestran solo si Datadis y los precios cubren todo el periodo.</p>
      <table><thead><tr><th scope="col">Tramo</th><th scope="col" class="numero">Estimado</th><th scope="col" class="numero">En PDF</th><th scope="col" class="numero">Dif.</th></tr></thead><tbody>
      ${filas.map(({rotulo,calculado,facturaEuros,diferencia})=>`<tr><th scope="row">${rotulo}</th><td class="numero">${euros(calculado)}</td><td class="numero">${euros(facturaEuros)}</td><td class="numero">${euros(diferencia)}</td></tr>`).join("")}</tbody></table>
      ${Number.isFinite(totalComparado) ? `<p>Estimación menos factura: <strong>${euros(totalComparado)}</strong> en energía antes de impuestos. Una diferencia no prueba un error: el modelo Flexi es orientativo.</p>` : ""}</details>` : ""}
    ${diario ? `<details class="fold coste-detalle"><summary>${tipo==="Dia" ? "Ver por hora" : "Ver por día"}</summary><table>
    <thead><tr><th scope="col">${tipo==="Dia" ? "Hora" : "Día"}</th><th scope="col" class="numero">Comprado</th><th scope="col" class="numero">Estimado con impuestos</th></tr></thead>
    <tbody>${diario}</tbody></table></details>` : ""}
    <details class="fold coste-detalle"><summary>Cómo se calcula</summary>
    <p>Solo energía que cruzó el contador hacia casa, incluida la compra para cargar la batería. Al descargarla no se vuelve a cobrar.</p>
    <p>${result.metodoPrecio==="indexada" ? "Precio de mercado REE de cada hora + suplemento y peajes configurados" : "Precio configurado de cada tramo"}, más los impuestos configurados. Sin potencia, alquiler, descuentos ni saldo de la batería virtual.</p>
    ${Number.isFinite(precioMedio) ? `<p>Precio medio ponderado de compra antes de impuestos: ${precioKwh.format(precioMedio)} €/kWh.</p>` : ""}
    <p>El abono bruto de excedentes se muestra por separado; no aplica límites ni se resta de la factura estimada.</p></details>`;
}

function pintarFacturado(contenedor,doc,demo) {
  if (!doc) { contenedor.hidden = true; contenedor.replaceChildren(); return; }
  const pares = [["Total facturado",doc.total],["Compra antes de impuestos",doc.compra],
    ["Excedentes en la factura",doc.abono],["Energía neta en la factura",doc.neta]].filter(([,n])=>Number.isFinite(n));
  const tramos = TRAMOS.filter(([p])=>Number.isFinite(doc.preciosTramo[p]));
  contenedor.innerHTML = `<h4>${demo ? "Facturado en el PDF de ejemplo" : "Facturado según el PDF de Octopus"}</h4>
    <dl class="coste-kpis">${pares.map(([clave,n])=>`<div><dt>${clave}</dt><dd>${euros(n)}</dd></div>`).join("")}</dl>
    ${tramos.length ? `<p class="muted">Precios impresos por tramo: ${tramos.map(([p,nombre])=>`${nombre} ${precioKwh.format(doc.preciosTramo[p])} €/kWh`).join(" · ")}. Son valores del periodo facturado, no precios por hora.</p>` : ""}`;
  contenedor.hidden = false;
}

function flujosBateria(serie,desde,hasta) {
  const salida = new Map();
  for (const rol of ["carga","descarga"]) {
    const unidad = serie?.unidadesRol?.[rol];
    if (!["kWh","W"].includes(unidad)) continue;
    let valor = 0, horas = 0;
    for (const p of serie.registros) {
      if (!Number.isFinite(p[rol]) || p[rol] < 0 || !Number.isFinite(p.horas) || p.horas <= 0) continue;
      const solape = Math.min(+p.instante + p.horas * HORA,+hasta) - Math.max(+p.instante,+desde);
      if (solape <= 0) continue;
      horas += solape/HORA;
      valor += unidad === "kWh" ? p[rol]*solape/(p.horas*HORA) : p[rol]/1000*solape/HORA;
    }
    if (horas > 0) salida.set(rol,{valor,parcial:horas < (+hasta-+desde)/HORA-0.01});
  }
  return salida;
}
function resumenFacturaCompleta(base, resultado) {
  const estimada = estimarFacturaCompleta(base,resultado);
  const origen = base ? (base.mismaFactura ? "Cargos e impuestos de la factura de este periodo."
    : `Referencia: factura del ${base.desdeOrigen} al ${mueveFecha(base.hastaOrigen,-1)}. Cargos diarios ajustados de ${base.diasOrigen} a ${base.dias} días. Se mantienen los tipos de impuesto de ese PDF.`) : "";
  const partidas = base ? [
    ["Potencia",base.potencia],["Gestión",base.gestion],["Bono social",base.bonoSocial],["Alquiler de contador",base.alquiler],
    ["Energía comprada sin impuestos",estimada.compra],["Compensación de excedentes",estimada.abono == null ? null : -estimada.abono],
    ["Impuesto eléctrico",estimada.impuestoElectrico],["IVA",estimada.iva],
  ].filter(([,n])=>Number.isFinite(n)) : [];
  return `<section class="coste-pdf" aria-label="Estimación de la factura completa">
    <h4>Factura completa estimada</h4>
    ${estimada.motivo ? `<p class="muted">${estimada.motivo}</p>` : `<dl class="coste-kpis"><div>
      <dt>Total estimado con impuestos</dt><dd>${aproximado(estimada.total)}</dd></div></dl>`}
    ${origen ? `<p class="muted">${origen}</p>` : ""}
    ${partidas.length ? `<details class="fold coste-detalle"><summary>Desglose de la factura estimada</summary>
      <dl class="coste-kpis">${partidas.map(([k,n])=>`<div><dt>${k}</dt><dd>${euros(n)}</dd></div>`).join("")}</dl>
      ${estimada.fuenteAbono ? `<p class="muted">Excedentes: ${estimada.fuenteAbono}. La compensación no supera el coste de la energía.</p>` : ""}</details>` : ""}
    ${estimada.motivo ? "" : `<p class="muted">No aplica saldo de Solar Wallet ni ajustes comerciales. El precio de compra sigue siendo estimado.</p>`}
  </section>`;
}
function pintarResultado(salida,result,tipo,factura,flujos,doc,base,tarifa) {
  const alcance = result.completo ? "" : " (parcial)";
  const kpis = [
    [`Energía estimada con impuestos${alcance}`,aproximado(result.costeConImpuestos)],
    [`Energía estimada sin impuestos${alcance}`,aproximado(result.costeSinImpuestos)],
    ["Comprado a la red",kwh(result.kwhComprados)],
    ["Vertido a la red",kwh(result.kwhVertidos)],
    ["Abono bruto de excedentes",aproximado(result.abonoExcedentes)],
  ];
  const pico = result.mayorGasto;
  const comparables = doc && result.fuente==="Datadis" && result.completo && result.precioCompleto && Number.isFinite(result.costeSinImpuestos);
  const desvio = comparables ? euros(result.costeSinImpuestos - doc.compra) : null;
  const contrato = ["fija-contrato","mixta","pvpc"].includes(result.metodoPrecio);
  const titulo = result.metodoPrecio === "mixta" ? "Energía antes y después del cambio de tarifa"
    : result.metodoPrecio === "pvpc" ? "Energía con mercado regulado (PVPC)" : contrato ? "Energía con tarifa fija" : result.metodoPrecio === "indexada" ? "Estimación con mercado REE" : "Estimación con la tarifa configurada";
  salida.innerHTML = `${tipo!=="Dia" && !contrato ? resumenFacturaCompleta(base,{...result,precioExcedentesAplicado:tarifa.precioExcedentes}) : ""}<h4>${titulo}</h4><p class="muted">Solo energía comprada de la red. No es el total de la factura: no incluye potencia, cuotas, alquiler ni compensación por excedentes.</p>
    ${contrato && Number.isFinite(result.potenciaFija) ? `<p>Potencia desde el cambio, antes de impuestos: <strong>${euros(result.potenciaFija)}</strong>. Los excedentes quedan pendientes de confirmar.</p>` : ""}<dl class="coste-kpis">${kpis.map(([nombre,valor]) => `<div><dt>${nombre}</dt><dd class="coste-cifra">${valor}</dd></div>`).join("")}</dl>
    ${comparables && tipo==="Mes" ? `<p class="coste-hallazgo">Antes de impuestos: ${aproximado(result.costeSinImpuestos)} estimados frente a ${euros(doc.compra)} facturados. Diferencia de la estimación: <strong>${desvio}</strong>.</p>` : ""}
    ${pico && tipo==="Dia" ? `<p class="coste-hallazgo">Mayor gasto: <strong>${horaLarga.format(new Date(pico.instante))}</strong> · ${kwh(pico.kwhComprados)} · ${aproximado(pico.costeConImpuestos)}.</p>` : ""}
    ${flujos.size && tipo!=="Factura" ? `<p class="muted">Batería según SolarMAN · ${[...flujos].map(([rol,{valor,parcial}])=>`${rol==="carga" ? "Carga" : "Descarga"}: ${kwh(valor)}${parcial ? " observados" : ""}`).join(" · ")}. Estos flujos no se vuelven a sumar al coste de red.</p>` : ""}
    ${result.coberturaVertido < 1 && result.kwhVertidos != null ? `<p class="muted">Vertido: ${percent(result.coberturaVertido)} del periodo observado.</p>` : ""}
    ${detalleHTML(result,tipo,factura)}`;
  salida.hidden = false;
}

export function iniciarCostes({$, contexto, cargarSerie, demo=false, leerTarifa}) {
  const leerMercado = crearLectorMercado();
  const leerPvpc = crearLectorMercado(undefined, { regulado:true });
  const tokens = {Dia:0,Mes:0,Factura:0};
  const firmas = {};
  const tipos = Object.keys(tokens);
  const ayer = demo ? "2026-12-05" : mueveFecha(diaMadrid.format(new Date()),-1);
  $("costeFechaDia").value = ayer;
  $("costeFechaMes").value = ayer.slice(0,7);
  const valor = (t) => t === "Factura" ? null : $(`costeFecha${t}`).value;
  const mostrarEstado = (t,msg) => { $(`costeEstado${t}`).textContent = msg; };
  function visibleTipo() {
    if (!$("panel-cuadra").hidden) return "Factura";
    if ($("panel-consumo").hidden) return null;
    return $("panel-meses").hidden ? "Dia" : "Mes";
  }
  async function calcular(tipo, forzado=false) {
    const ctx = contexto();
    const r = rangoCoste(tipo,valor(tipo),ctx.factura);
    const boton = $(`calcular${tipo}`);
    const salida = $(`costeSalida${tipo}`);
    const facturas = [ctx.factura,...(ctx.facturasGuardadas || [])];
    const doc = tipo==="Factura" ? importesFacturaPdf(ctx.factura)
      : tipo==="Mes" ? facturaDelMes(facturas,valor(tipo)) : null;
    let base = tipo!=="Dia" && r ? baseFacturaCompleta(facturas,r,doc) : null;
    if (tipo!=="Dia") pintarFacturado($(`costeFacturado${tipo}`),doc,demo);
    const tarifa = demo ? { suplemento:.05,peajes:{P1:.097,P2:.029,P3:.003},precioExcedentes:.04,indexada:true } : leerTarifa();
    const cambio = inicioDiaMadrid(tarifa.cambioFijo?.desde);
    if (r && cambio && r.hasta > cambio) base = null; // No copiar cargos de Octopus al nuevo contrato.
    // ID de factura no se comparte fuera del navegador; solo distingue cambios locales.
    const firma = r ? JSON.stringify([+r.desde,+r.hasta,tarifa,ctx.revision,ctx.factura?.importeEnergia,doc,base]) : null;
    if (!forzado && firma && firmas[tipo] === firma) return;
    firmas[tipo] = firma;
    const turno = ++tokens[tipo];
    boton.disabled = !r;
    salida.hidden = true;
    if (!r) {
      mostrarEstado(tipo,tipo==="Factura" ? "Carga una factura o introduce sus fechas para estimar la energía." : "Selecciona un periodo válido.");
      return;
    }
    const args = {...r,datadis:ctx.datadis,serie:ctx.serie,tarifa,festivos:ctx.festivos};
    try {
      mostrarEstado(tipo,"Comprobando lecturas y precios…");
      let resultado = calcularCosteEnergia(args);
      if (!demo && resultado.fuente !== "Datadis" && !resultado.completo) {
        const serieRemota = await cargarSerie(r,ctx.serie);
        if (serieRemota) args.serie = serieRemota;
        resultado = calcularCosteEnergia(args);
      }
      if (turno !== tokens[tipo]) return;
      if (!resultado.fuente) {
        mostrarEstado(tipo,"Sin curva para este periodo. Carga SolarMAN o añade las lecturas del contador en Factura.");
        if (tipo!=="Dia" && !(cambio && r.hasta > cambio)) { salida.innerHTML = resumenFacturaCompleta(base,resultado); salida.hidden = false; }
        return;
      }
      const consultar = (indicador, lector) => {
        const horas = resultado.filas.filter(f => f[indicador] && f.kwhComprados > 0);
        if (!horas.length) return undefined;
        const inicio = horas[0].instante;
        const fin = new Date(+horas.at(-1).instante + HORA);
        return demo ? mercadoFicticio(inicio,fin) : lector(inicio,fin);
      };
      if (resultado.filas.some(f => (f.usaMercado || f.usaPvpc) && f.kwhComprados > 0)) {
        const precios = [consultar("usaMercado",leerMercado), consultar("usaPvpc",leerPvpc)];
        [args.mercado, args.pvpc] = demo ? precios : await Promise.all(precios);
        resultado = calcularCosteEnergia(args);
      }
      if (turno !== tokens[tipo]) return;
      const fuente = resultado.fuente === "Datadis" ? "Datadis · contador" : "SolarMAN · inversor";
      const partes = [demo ? `Ejemplo ficticio · ${fuente}` : fuente,`Compra medida: ${percent(resultado.cobertura)} del periodo`];
      if (resultado.horasEstimadas) partes.push(`${num.format(resultado.horasEstimadas)} h estimadas excluidas`);
      if (resultado.horasSinPrecio) partes.push(`Sin importe: faltan ${resultado.horasSinPrecio} precios horarios`);
      if (!resultado.completo && resultado.precioCompleto) partes.push("Importe parcial, sin extrapolar");
      const etiqueta = `${fechaLarga.format(r.desde)}${tipo==="Dia" ? "" : ` a ${fechaLarga.format(new Date(+r.hasta-1))}`}`;
      mostrarEstado(tipo,`${etiqueta} · ${partes.join(" · ")}.`);
      pintarResultado(salida,resultado,tipo,ctx.factura,flujosBateria(args.serie,r.desde,r.hasta),doc,base,tarifa);
    } catch (error) {
      if (turno === tokens[tipo]) mostrarEstado(tipo,`No se pudo calcular. ${error.message}`);
    }
  }
  for(const t of tipos) {
    $(`calcular${t}`).addEventListener("click",()=>calcular(t,true));
    if (t!=="Factura") $(`costeFecha${t}`).addEventListener("change",()=>{
      $(`costeFecha${t}`).dataset.elegido="1";
      calcular(t);
    });
  }
  document.addEventListener("tarifa-configurada",()=> {
    const t=visibleTipo();
    if(t) calcular(t,true);
  });
  return {
    refrescar:()=>{const t=visibleTipo();if(t) calcular(t);},
    ponerDia:(clave,forzar=false)=>{
      if (!clave || (!forzar && $("costeFechaDia").dataset.elegido)) return;
      $("costeFechaDia").value=clave;
      if (forzar) $("costeFechaDia").dataset.elegido="1";
    },
    ponerMes:(mes)=>{
      if (mes) $("costeFechaMes").value=mes;
    }
  };
}
