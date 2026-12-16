import test from "node:test";
import assert from "node:assert/strict";
import { calcularCosteEnergia, inicioDiaMadrid } from "../js/coste-energia.js";
import { leerPvpc } from "../js/mercado-datos.js";
import { CONTRATO_FIJO, ORIGEN_INFORME_DOMESTICO, sincronizarContratoInforme } from "../js/contrato-energia.js";

test("la vigencia pasa de Plenitude a PVPC a medianoche de Madrid, sin sumar componentes de Octopus", () => {
  const antes = new Date(+inicioDiaMadrid("2027-01-03") - 3600000);
  const frontera = inicioDiaMadrid("2027-01-03");
  const args = {
    desde:antes, hasta:new Date(+frontera + 3600000), datadis:[antes,frontera].map(instante => ({ instante, consumo:1, real:true })),
    tarifa:{ cambioFijo:CONTRATO_FIJO, reguladaDesde:"2027-01-03", suplemento:.5, precioExcedentes:.1 },
    mercado:new Map([[+frontera,.4]]),
  };
  const sinPvpc = calcularCosteEnergia(args);
  assert.equal(sinPvpc.horasSinPrecio, 1);
  assert.equal(sinPvpc.costeSinImpuestos, null);
  const r = calcularCosteEnergia({ ...args, pvpc:new Map([[+frontera,.21]]) });
  assert.equal(r.metodoPrecio, "mixta");
  assert.deepEqual(r.filas.map(f => f.precioHora), [0.089992, 0.21]);
  assert.ok(Math.abs(r.costeSinImpuestos - (.089992 + .21)) < 1e-8);
});

test("PVPC usa solo indicador 1001 y mantiene ambas horas del cambio", () => {
  const valores = [["2026-10-25T02:00:00+02:00",100],["2026-10-25T02:00:00+01:00",160]].map(([datetime,value])=>({datetime,value}));
  const json = { included:[{ id:"600", attributes:{values:[{ ...valores[0],value:234 }]} },{ id:"1001", attributes:{ values:valores } }] };
  assert.deepEqual([...leerPvpc(json).values()], [.1,.16]);
});

test("la web migra una sola vez el propio informe, sin tocar sus otros ajustes", async () => {
  const req = [];
  let config = { activo:true, consentimiento:true, pushActivo:true, ubicacion:{ lat:1, lon:2 }, tarifa:{ tipo:"indexada", desde:"2026-09-01" } };
  const pedir = async (path, reqOpts) => {
    req.push([path, reqOpts?.method ?? "GET"]);
    if (reqOpts) config = JSON.parse(reqOpts.body);
    return { ok:true, json:async () => ({ config, guardado:Boolean(reqOpts) }) };
  };
  const contexto = { origen:ORIGEN_INFORME_DOMESTICO, fecha:"2026-12-16" };
  assert.equal(await sincronizarContratoInforme(pedir, { ...contexto, origen:"https://otro.example" }),false);
  assert.equal(await sincronizarContratoInforme(pedir, { ...contexto, modo:"regulada" }),false);
  assert.equal(req.length,0);
  assert.equal(await sincronizarContratoInforme(pedir, contexto),true);
  assert.deepEqual(config.ubicacion, { lat:1,lon:2 });
  assert.equal(config.pushActivo,true);
  assert.equal(config.tarifa.precio,.089992);
  assert.equal(await sincronizarContratoInforme(pedir, contexto),false);
  config.tarifa = { tipo:"plana", desde:"2027-01-01", precio:.2 };
  assert.equal(await sincronizarContratoInforme(pedir, contexto),false);
  assert.deepEqual(req.map(a=>a[1]), ["GET","PUT","GET","GET"]);
});
