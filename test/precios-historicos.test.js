import { test } from "node:test";
import assert from "node:assert/strict";
import { crearLectorMercado, diasMadrid } from "../js/precios-historicos.js";
import { desgloseFactura, rangoCoste } from "../js/costes-vista.js";
import { inicioDiaMadrid } from "../js/coste-energia.js";

function respuesta(desde,hasta,omitir=false) {
  const values=[];
  for(let t=+desde,i=0;t<+hasta;t+=900000,i++) if (!omitir || i!==2)
    values.push({datetime:new Date(t).toISOString(),value:t===+desde ? 0 : -20});
  return Response.json({included:[{type:"Precio mercado spot",attributes:{values}}]});
}
test("el lector consulta exclusivamente fechas y conserva las 25 horas de octubre", async () => {
  const d=inicioDiaMadrid("2026-10-25"), h=inicioDiaMadrid("2026-10-26");
  const urls = [];
  const lector=crearLectorMercado(async url=>{urls.push(url);return respuesta(d,h);});
  const m=await lector(d,h);
  assert.equal(m.size,25);
  assert.equal(m.get(+d),-.015);
  await lector(d,h);
  assert.equal(urls.length,1);
  assert.match(urls[0],/start_date=2026-10-25T00:00&end_date=2026-10-25T23:59/);
});
test("no se utilizan horas sin cuartos suficientes y se vuelven a consultar", async () => {
  const d=inicioDiaMadrid("2026-03-29"), h=inicioDiaMadrid("2026-03-30");
  let llamadas=0;
  const lector=crearLectorMercado(async()=>respuesta(d,h,++llamadas===1));
  assert.equal((await lector(d,h)).size,22);
  assert.equal((await lector(d,h)).size,23);
  assert.equal(llamadas,2);
});
test("peticiones mensuales acotadas y sin atribuir euros si no responde REE", async () => {
  const d=inicioDiaMadrid("2026-11-01"), h=inicioDiaMadrid("2026-12-01");
  const urls=[];
  const lector=crearLectorMercado(async url=>{urls.push(url);return new Response(null,{status:503});});
  assert.equal((await lector(d,h)).size,0);
  assert.equal(urls.length,5);
  assert.equal(diasMadrid(d,h).length,30);
});
test("los límites de selección son reales, no días fijos de 24 horas", () => {
  let r = rangoCoste("Dia","2026-10-25");
  assert.equal((+r.hasta-+r.desde)/3600000,25);
  assert.equal(rangoCoste("Dia","2026-02-31"),null);
  r = rangoCoste("Mes","2026-10");
  assert.equal((+r.hasta-+r.desde)/3600000,745);
});
test("solo compara euros impresos si la compra completa viene de Datadis", ()=>{
  const f={ importeEnergia:{P1:1,P2:2}, consumo:{P3:0} };
  const b={fuente:"Datadis",completo:true,precioCompleto:true,porPeriodo:{P1:{costeSinImpuestos:1.5},P2:{costeSinImpuestos:2},P3:{costeSinImpuestos:0}}};
  assert.deepEqual(desgloseFactura(b,f).map(p=>p.diferencia),[.5,0,0]);
  assert.deepEqual(desgloseFactura({...b,completo:false},f).map(p=>p.diferencia),[null,null,null]);
  assert.deepEqual(desgloseFactura({...b,fuente:"SolarMAN"},f).map(p=>p.diferencia),[null,null,null]);
});
