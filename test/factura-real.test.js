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
