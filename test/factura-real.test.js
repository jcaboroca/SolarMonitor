process.env.TZ="Europe/Madrid";
import { test } from "node:test";
import assert from "node:assert/strict";
import { facturaDelMes, importesFacturaPdf } from "../js/factura-real.js";

const factura = {
  comercializadora:"Octopus", desde:new Date(2026,8,1), hasta:new Date(2026,9,1),
  importeEnergia:{P1:10.52,P2:8.19,P3:21.03}, precio:{P1:.351,P2:.272,P3:.224},
  consumoTotal:151.32, importeExcedentes:-.64, energiaNeta:39.10, totalAPagar:66.08,
};

test("el importe facturado suma las líneas impresas, no un precio de mercado",()=>{
  const r=importesFacturaPdf(factura);
  assert.equal(r.compra,39.74);
  assert.equal(r.abono,-.64);
  assert.equal(r.neta,39.10);
  assert.equal(r.total,66.08);
  assert.equal(r.preciosTramo.P1,.351);
});
test("el importe se conserva tras guardar sin reconstruir datos ausentes",()=>{
  const importesPdf=JSON.parse(JSON.stringify(importesFacturaPdf(factura)));
  const guardada = {comercializadora:"Octopus",desde:factura.desde,hasta:factura.hasta,restaurada:true,importesPdf};
  assert.deepEqual(importesFacturaPdf(guardada),importesPdf);
  const vieja = {comercializadora:"Octopus",desde:factura.desde,hasta:factura.hasta,restaurada:true,
    importe:66.08,importeEnergia:factura.importeEnergia,total:151.32};
  assert.equal(importesFacturaPdf(vieja).total,66.08);
  assert.equal(importesFacturaPdf(vieja).abono,null);
});
test("un mes exacto no recibe una factura de otro periodo ni un subtotal incompleto",()=>{
  assert.equal(facturaDelMes([factura],"2026-09")?.compra,39.74);
  const parcial={...factura,desde:new Date(2026,8,4)};
  assert.equal(facturaDelMes([parcial],"2026-09"),null);
  assert.equal(facturaDelMes([factura],"2026-10"),null);
  assert.equal(importesFacturaPdf({...factura,importeEnergia:{P1:10.52,P2:8.19}}),null);
  assert.equal(importesFacturaPdf({...factura,periodoEditado:true}),null);
});

import { baseFacturaCompleta, estimarFacturaCompleta } from "../js/factura-real.js";
import { inicioDiaMadrid } from "../js/coste-energia.js";

const pdf = {
  ...factura, diasFacturados:30, importePotencia:{P1:5.86,P2:1.55},
  otros:{gestion:2.90,bonoSocial:.51,alquiler:.82}, tipoImpuesto:5.11,tipoIva:21,
  baseImpuesto:46.51,impuestoElectricidad:2.38,baseImponible:53.12,precioExcedentes:.04,
};
const rango = (a,b) => ({desde:inicioDiaMadrid(a),hasta:inicioDiaMadrid(b)});
const resultado = {completo:true,precioCompleto:true,costeSinImpuestos:36.81,kwhComprados:145,
  coberturaVertido:1,kwhVertidos:17.2};

test("una factura Octopus con desglose completo mantiene cargos impresos y recalcula los impuestos sin cobrar la energía dos veces",()=>{
  const doc = importesFacturaPdf(pdf);
  assert.equal(doc.cargos.potencia,7.41);
  assert.deepEqual(importesFacturaPdf({...factura,importesPdf:JSON.parse(JSON.stringify(doc))}),doc);
  const base = baseFacturaCompleta([pdf],rango("2026-09-01","2026-10-01"),doc);
  const e = estimarFacturaCompleta(base,{...resultado,coberturaVertido:0});
  assert.equal(e.abono,.64);
  assert.equal(e.neta,36.17);
  assert.equal(e.impuestoElectrico,2.23);
  assert.equal(e.iva,10.51);
  assert.equal(e.total,60.55);
});

test("prorratea el PDF anterior por días naturales y excluye periodos solapados o demasiado antiguos",()=>{
  const exacta = rango("2026-10-01","2026-11-01");
  const posterior = {...pdf,desde:new Date(2026,8,2),hasta:new Date(2026,9,2)};
  const antigua = {...pdf,desde:new Date(2026,7,2),hasta:new Date(2026,8,1)};
  const base = baseFacturaCompleta([posterior,antigua,pdf],exacta);
  assert.equal(base.dias,31); // octubre en Madrid tiene una hora extra; no altera los días facturados.
  assert.equal(base.diasOrigen,30);
  assert.equal(base.potencia,7.66);
  assert.equal(base.mismaFactura,false);
  assert.equal(baseFacturaCompleta([posterior,antigua],exacta),null);
  assert.equal(estimarFacturaCompleta(base,resultado).abono,.69);
  assert.equal(estimarFacturaCompleta(base,{...resultado,precioExcedentesAplicado:.05}).abono,.86);
});

test("no oculta fallos de lectura ni trata cargos o compensaciones desconocidos como cero",()=>{
  assert.equal(importesFacturaPdf({...pdf,baseImponible:55}).cargos,null);
  assert.equal(importesFacturaPdf({...pdf,otros:{gestion:2.90,alquiler:.82}}).cargos,null);
  assert.equal(importesFacturaPdf({...pdf,diasFacturados:29}).cargos,null);
  const base = baseFacturaCompleta([pdf],rango("2026-10-01","2026-11-01"));
  assert.match(estimarFacturaCompleta(base,{...resultado,completo:false}).motivo,/Faltan lecturas/);
  assert.match(estimarFacturaCompleta(base,{...resultado,coberturaVertido:.99}).motivo,/Falta la compensación/);
  assert.match(estimarFacturaCompleta({...base,precioExcedentes:null},resultado).motivo,/Falta la compensación/);
});

test("limita el abono a la energía sin reducir cargos fijos y aplica el mínimo doméstico",()=>{
  const base = baseFacturaCompleta([pdf],rango("2026-10-01","2026-11-01"));
  const v = estimarFacturaCompleta(base,{...resultado,costeSinImpuestos:.15,kwhComprados:500,kwhVertidos:20});
  assert.equal(v.abono,.15);
  assert.equal(v.neta,0);
  assert.equal(v.impuestoElectrico,.50);
  assert.ok(v.total>base.potencia);
});
