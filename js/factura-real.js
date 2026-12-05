import { periodoFactura } from "./factura.js";
import { claveDiaMadrid } from "./coste-energia.js";

const TRAMOS = ["P1","P2","P3"];
const valido = Number.isFinite;
const cifra = (n) => valido(n) ? n : null;
const redondear = (n) => Math.round(n*100)/100;

const noNegativo = (n) => valido(n) && n >= 0;
const CARGOS = ["potencia","gestion","bonoSocial","alquiler","tipoImpuesto","tipoIva"];
const validarCargos = (raw) => CARGOS.every((k)=>noNegativo(raw?.[k])) &&
    raw.tipoImpuesto <= 100 && raw.tipoIva <= 100
  ? Object.fromEntries(CARGOS.map((k)=>[k,raw[k]])) : null;
const diasEntre = (a,b) => (Date.parse(b)-Date.parse(a))/86400000;

function extraerCargos(f, compra, dias) {
  const partes = [f.importePotencia?.P1,f.importePotencia?.P2];
  if (!partes.every(noNegativo) || !Number.isInteger(dias) || dias < 1 ||
      (f.diasFacturados != null && f.diasFacturados !== dias)) return null;
  const potencia = redondear(partes[0]+partes[1]);
  const cargos = validarCargos({...f.otros,potencia,tipoImpuesto:f.tipoImpuesto,tipoIva:f.tipoIva});
  if (!cargos) return null;
  // No proyectar un PDF con otros ajustes, tipos de IVA mezclados o bases
  // que no se explican con el desglose doméstico que sabemos reproducir.
  const cerca = (a,b) => Math.abs(a-b) <= .035;
  const neta = f.energiaNeta;
  const {gestion,bonoSocial,alquiler} = cargos;
  if (![neta,f.baseImpuesto,f.impuestoElectricidad,f.baseImponible].every(noNegativo) ||
      !cerca(potencia+neta,f.baseImpuesto) ||
      !cerca(potencia+neta+gestion+bonoSocial+alquiler+f.impuestoElectricidad,f.baseImponible) ||
      !cerca(Math.max(0,compra-Math.abs(f.importeExcedentes ?? 0)),neta)) return null;
  return cargos;
}

export function importesFacturaPdf(f) {
  if (f?.comercializadora !== "Octopus" || f.periodoEditado || !periodoFactura(f)) return null;
  // Estos valores salen de las líneas del PDF, nunca del modelo ni de multiplicar
  // por un precio unitario impreso, que puede estar redondeado.
  const snapshot = f.importesPdf;
  const importesTramo = Object.fromEntries(TRAMOS.map((k) => [
    k,
    cifra(snapshot?.importesTramo?.[k] ?? f.importeEnergia?.[k])
  ]));
  if (!TRAMOS.every((k)=>valido(importesTramo[k]))) return null;
  const desdePdf = snapshot?.desde ?? new Date(f.desde).toISOString();
  const hastaPdf = snapshot?.hasta ?? new Date(f.hasta).toISOString();
  if (+new Date(desdePdf) !== +new Date(f.desde) || +new Date(hastaPdf) !== +new Date(f.hasta)) return null;
  const fuente = snapshot ?? f;
  const total = cifra(snapshot ? snapshot.total : f.totalAPagar ?? (!f.restaurada ? f.total : f.importe));
  const preciosTramo = Object.fromEntries(TRAMOS.map((k)=>[k,cifra(snapshot?.preciosTramo?.[k] ?? f.precio?.[k])]));
  const compra = redondear(TRAMOS.reduce((a,k)=>a+importesTramo[k],0));
  const dias = diasEntre(clave(new Date(desdePdf)),clave(new Date(hastaPdf)));
  const cargos = snapshot ? validarCargos(snapshot.cargos) : extraerCargos(f,compra,dias);
  return {
    desde:desdePdf, hasta:hastaPdf, importesTramo, preciosTramo, total, compra, cargos,
    abono: cifra(snapshot ? snapshot.abono : f.importeExcedentes),
    neta:cifra(snapshot ? snapshot.neta : f.energiaNeta),
    kwh:cifra(fuente.kwh ?? (!f.restaurada ? f.consumoTotal : null)),
    precioExcedentes:cifra(fuente.precioExcedentes),
  };
}

// Conversión explícita del calendario del PDF (la app guarda sus fechas como ISO local).
const clave = (d) => [d.getFullYear(), d.getMonth()+1, d.getDate()].map((x,i)=>i===0?String(x):String(x).padStart(2,"0")).join("-");
export function facturaDelMes(activas, mes) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(mes)) return null;
  const [a,m] = mes.split("-").map(Number);
  const primer = clave(new Date(a,m-1,1));
  const siguiente = clave(new Date(a,m,1));
  for (const f of activas || []) {
    const p = periodoFactura(f);
    if (!p || clave(p.desde)!==primer || clave(p.hasta)!==siguiente) continue;
    const resumen=importesFacturaPdf(f);
    if (resumen) return resumen;
  }
  return null;
}

/** Datos del mismo periodo; si no existen, solo del periodo anterior inmediato.
 * No usa una factura que incorpore días futuros ni una de hace varios meses. */
export function baseFacturaCompleta(facturas, rango, exacta) {
  if (!rango) return null;
  const desde = claveDiaMadrid(rango.desde), hasta = claveDiaMadrid(rango.hasta);
  const primerDia = new Date(`${desde}T00:00:00Z`);
  if (!Number.isFinite(+primerDia)) return null;
  const limite = new Date(Date.UTC(primerDia.getUTCFullYear(),primerDia.getUTCMonth()-1,1)).toISOString().slice(0,10);
  const candidatos = (facturas ?? []).map(importesFacturaPdf).filter((d)=>d?.cargos).map((doc)=>({
    doc, desde:clave(new Date(doc.desde)), hasta:clave(new Date(doc.hasta)),
  }));
  const fuenteExacta = exacta?.cargos ? {doc:exacta,desde,hasta}
    : candidatos.find((c)=>c.desde===desde && c.hasta===hasta);
  const fuente = fuenteExacta ?? candidatos
    .filter((c)=>c.hasta>limite && c.hasta<=desde)
    .sort((a,b)=>b.hasta.localeCompare(a.hasta) || b.desde.localeCompare(a.desde))[0];
  if (!fuente) return null;
  const dias = diasEntre(desde,hasta), diasOrigen = diasEntre(fuente.desde,fuente.hasta);
  if (!Number.isInteger(dias) || dias < 1 || !Number.isInteger(diasOrigen) || diasOrigen < 1) return null;
  const proporcion = dias/diasOrigen;
  const {potencia,gestion,bonoSocial,alquiler,tipoImpuesto,tipoIva} = fuente.doc.cargos;
  return {desdeOrigen:fuente.desde,hastaOrigen:fuente.hasta,dias,diasOrigen,
    mismaFactura:Boolean(fuenteExacta),potencia:redondear(potencia*proporcion),gestion:redondear(gestion*proporcion),
    bonoSocial:redondear(bonoSocial*proporcion),alquiler:redondear(alquiler*proporcion),
    tipoImpuesto,tipoIva,precioExcedentes:fuente.doc.precioExcedentes,
    facturaActual:exacta ?? fuenteExacta?.doc ?? null};
}

/** Total doméstico estimado, antes de aplicar saldo comercial de Solar Wallet.
 * El abono simplificado no puede superar el término de energía (RD 244/2019, art. 14).
 * El mínimo doméstico del impuesto eléctrico es 1 €/MWh (Ley 38/1992, art. 99). */
export function estimarFacturaCompleta(base, resultado) {
  if (!base) return {motivo:"Carga el PDF de Octopus de este periodo o del mes anterior para obtener los cargos fijos y los impuestos."};
  if (!resultado?.completo || !resultado.precioCompleto || !valido(resultado.costeSinImpuestos) || !noNegativo(resultado.kwhComprados)) {
    return {motivo:"Faltan lecturas o precios de compra para el periodo completo. No se extrapola el consumo."};
  }
  const doc = base.facturaActual;
  let bruto = doc && valido(doc.abono) ? Math.abs(doc.abono) : null;
  let fuenteAbono = bruto != null ? "Importe del PDF de este periodo" : null;
  if (bruto == null && doc && doc.neta === doc.compra) {
    bruto = 0;
    fuenteAbono = "Sin compensación aplicada en el PDF de este periodo";
  }
  if (bruto == null && resultado.coberturaVertido >= 1-1e-8 && noNegativo(resultado.kwhVertidos)) {
    const precio = noNegativo(resultado.precioExcedentesAplicado) ? resultado.precioExcedentesAplicado : base.precioExcedentes;
    if (resultado.kwhVertidos === 0 || noNegativo(precio)) {
      bruto = redondear(resultado.kwhVertidos * (precio ?? 0));
      fuenteAbono = resultado.kwhVertidos === 0 ? "Sin vertido medido" :
        noNegativo(resultado.precioExcedentesAplicado) ? "Vertido medido × precio configurado" :
        base.mismaFactura ? "Vertido medido × precio del PDF de este periodo" : "Vertido medido × precio del PDF anterior";
    }
  }
  if (bruto == null) return {motivo:"Falta la compensación del PDF, o bien el vertido completo y su precio. No se cuenta como cero."};
  const compra = redondear(resultado.costeSinImpuestos);
  const abono = redondear(Math.min(bruto,Math.max(0,compra)));
  const neta = redondear(compra-abono);
  const impuestoElectrico = redondear(Math.max(resultado.kwhComprados/1000,(base.potencia+neta)*base.tipoImpuesto/100));
  const antesIva = redondear(neta+base.potencia+base.gestion+base.bonoSocial+base.alquiler+impuestoElectrico);
  const iva = redondear(antesIva*base.tipoIva/100);
  return {total:redondear(antesIva+iva),compra,abono,neta,impuestoElectrico,antesIva,iva,fuenteAbono};
}
