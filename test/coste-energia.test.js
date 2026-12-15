import assert from "node:assert/strict";
import { test } from "node:test";
import {
  calcularCosteEnergia, claveDiaMadrid, inicioDiaMadrid, periodoMadrid, TARIFA_COSTE_ORIENTATIVA, validarCambioFijo,
} from "../js/coste-energia.js";

const HORA = 3_600_000;
const t = (texto) => new Date(texto);
const cerca = (real, esperado) => assert.ok(Math.abs(real - esperado) < 1e-8, `${real} != ${esperado}`);
const datadis = (instante, consumo, vertido = 0, real = true) => ({ instante, consumo, vertido, real });
const compra = (desde, horas, campos = {}) => ({ desde, hasta: new Date(+desde + horas * HORA), ...campos });

test("coste con la compra de red real: impuestos, media ponderada y crédito separado", () => {
  const desde = t("2026-12-04T03:00:00+01:00");
  const sig = new Date(+desde + HORA);
  const r = calcularCosteEnergia(compra(desde, 2, {
    datadis: [{ ...datadis(desde, 1.9, 0), descarga: 12, carga: 2, consumoCasa: 52 }, datadis(sig, 0.1, 0.4)],
    mercado: new Map([[+desde, 0.21146], [+sig, 0.2]]),
    tarifa: { precioExcedentes: 0.04 },
  }));
  assert.equal(r.fuente, "Datadis");
  assert.equal(r.completo, true);
  assert.equal(r.precioCompleto, true);
  cerca(r.kwhComprados, 2);
  cerca(r.kwhVertidos, 0.4);
  cerca(r.costeSinImpuestos, 1.9 * (0.21146 + 0.05 + 0.003) + 0.1 * (0.2 + 0.05 + 0.003));
  cerca(r.costeConImpuestos, r.costeSinImpuestos * (1 + TARIFA_COSTE_ORIENTATIVA.impuestoElectrico) * 1.21);
  cerca(r.abonoExcedentes, 0.016);
  cerca(r.importeMedioSinImpuestos, r.costeSinImpuestos / 2);
  assert.equal(r.mayorGasto.instante.getTime(), desde.getTime());
  assert.equal(r.filas[0].periodo, "P3");
  assert.equal(r.costePorPeriodo.P3, r.costeSinImpuestos);
});

test("curva de inversor parcial: cubre 92 % sin extrapolar y no suma la descarga", () => {
  const desde = inicioDiaMadrid("2026-12-04");
  const hasta = inicioDiaMadrid("2026-12-05");
  const registros = Array.from({ length: 22 * 12 }, (_, i) => ({
    instante: new Date(+desde + i * 5 * 60_000), horas: 1 / 12,
    importada: 350, exportada: 0, consumo: 1000, descarga: 600, carga: 1900,
  }));
  const r = calcularCosteEnergia({
    desde, hasta, serie: { registros, unidadesRol: { importada: "W", exportada: "W" } },
    mercado: new Map(Array.from({ length: 22 }, (_, i) => [+desde + i * HORA, 0.2])),
  });
  assert.equal(r.fuente, "SolarMAN");
  cerca(r.horasConLectura, 22);
  assert.equal(Math.round(r.cobertura * 100), 92);
  cerca(r.kwhComprados, 7.7);
  assert.equal(r.completo, false);
  assert.equal(r.precioCompleto, true);
  assert.ok(r.costeConImpuestos > 0);
});

test("no mezcla la curva del inversor con Datadis aunque falte lectura o sea estimada", () => {
  const desde = t("2026-12-04T03:00:00+01:00"), sig = new Date(+desde + HORA);
  const r = calcularCosteEnergia(compra(desde, 2, {
    datadis: [datadis(desde, 1, 0), datadis(sig, 88, 0, false)],
    serie: { registros: [{ instante: sig, horas: 1, importada: 4000 }], unidadesRol: { importada: "W" } },
    mercado: new Map([[+desde, 0.2], [+sig, 0.2]]),
  }));
  assert.equal(r.fuente, "Datadis");
  assert.equal(r.horasEstimadas, 1);
  assert.equal(r.horasConLectura, 1);
  assert.equal(r.kwhComprados, 1);
  assert.equal(r.filas[1].estimada, true);
  assert.equal(r.filas[1].costeConImpuestos, null);
  assert.equal(r.completo, false);
});

test("duplicados de Datadis: elige medición real y la fecha de revisión más reciente", () => {
  const desde = t("2026-12-04T03:00:00+01:00");
  const r = calcularCosteEnergia(compra(desde, 1, { datadis: [
    { ...datadis(desde, 3), revision: "2026-12-07" },
    { ...datadis(desde, 1), revision: "2026-12-05" },
    { ...datadis(desde, 80, 0, false), revision: "2026-12-08" },
  ], mercado: new Map([[+desde, 0]]) }));
  assert.equal(r.kwhComprados, 3);
  assert.equal(r.horasConLectura, 1);
});

test("sin precio en una hora con compra no publica un total ficticio", () => {
  const desde = t("2026-12-04T03:00:00+01:00"), sig = new Date(+desde + HORA);
  const r = calcularCosteEnergia(compra(desde, 2, {
    datadis: [datadis(desde, 1), datadis(sig, 2)], mercado: new Map([[+desde, 0.07]]),
  }));
  assert.equal(r.completo, true);
  assert.equal(r.precioCompleto, false);
  assert.equal(r.horasSinPrecio, 1);
  assert.equal(r.kwhComprados, 3);
  assert.equal(r.costeConImpuestos, null);
  assert.equal(r.mayorGasto, null);
  assert.equal(r.costePorPeriodo.P3, null);
  const sinCompra = calcularCosteEnergia(compra(desde, 1, { datadis: [datadis(desde, 0, 0.7)] }));
  assert.equal(sinCompra.costeConImpuestos, 0);
  assert.equal(sinCompra.abonoExcedentes, null);
});

test("conserva un precio negativo y la tarifa fija no exige precios del mercado", () => {
  const desde = t("2026-12-04T03:00:00+01:00");
  const curva = [datadis(desde, 2)];
  const r = calcularCosteEnergia(compra(desde, 1, { datadis: curva, mercado: new Map([[+desde, -0.07]]) }));
  assert.ok(r.costeConImpuestos < 0);
  const fija = calcularCosteEnergia(compra(desde, 1, {
    datadis: curva, tarifa: { energia: { P1: 0.2, P2: 0.1, P3: 0.08 }, impuestoElectrico: 0, iva: 0 },
  }));
  assert.equal(fija.metodoPrecio, "fija");
  assert.equal(fija.costeConImpuestos, 0.16);
  assert.equal(fija.precioCompleto, true);
});

test("conserva 23/25 horas del cambio horario y clasifica Madrid desde cualquier huso", () => {
  assert.equal(+inicioDiaMadrid("2026-03-30") - +inicioDiaMadrid("2026-03-29"), 23 * HORA);
  const desde = inicioDiaMadrid("2026-10-25"), hasta = inicioDiaMadrid("2026-10-26");
  assert.equal(claveDiaMadrid(desde), "2026-10-25");
  const curva = Array.from({ length: 25 }, (_, i) => datadis(new Date(+desde + i * HORA), 1));
  const precios = new Map(curva.map(({ instante }, i) => [+instante, i * 0.01]));
  const r = calcularCosteEnergia({ desde, hasta, datadis: curva, mercado: precios });
  assert.equal(r.horasEsperadas, 25);
  assert.equal(r.completo, true);
  assert.equal(r.filas[2].precioHora, 0.02 + 0.05 + 0.003);
  assert.equal(r.filas[3].precioHora, 0.03 + 0.05 + 0.003);
  assert.equal(periodoMadrid(t("2026-12-04T09:00:00Z")), "P1");
  assert.equal(periodoMadrid(t("2026-12-04T09:00:00Z"), new Set(["2026-12-04"])), "P3");
  assert.equal(inicioDiaMadrid("2026-02-31"), null);
});

test("reparte SolarMAN al cruzar el cambio de precio y no duplica intervalos solapados", () => {
  const desde = t("2026-12-04T03:00:00+01:00"), sig = new Date(+desde + HORA);
  const r = calcularCosteEnergia(compra(desde, 2, {
    serie: { unidadesRol: { importada: "kWh" }, registros: [
      { instante: new Date(+desde + HORA / 2), horas: 1, importada: 2 },
      { instante: new Date(+sig + HORA / 4), horas: 0.5, importada: 1 },
    ] },
    mercado: new Map([[+desde, 0.01], [+sig, 0.1]]),
  }));
  cerca(r.kwhComprados, 2.5);
  cerca(r.horasConLectura, 1.25);
  assert.equal(r.filas[0].kwhComprados, 1);
  assert.equal(r.filas[1].kwhComprados, 1.5);
  assert.equal(r.kwhVertidos, null);
  assert.equal(r.abonoExcedentes, null);
});

test("el cambio de contrato aplica a medianoche de Madrid, conserva el tramo antiguo y suprime el abono no confirmado", () => {
  const antes = t("2026-04-04T21:00:00Z");
  const despues = t("2026-04-04T22:00:00Z");
  const cambioFijo = { desde: "2026-04-05", precio: .101234, potenciaP1: .08, potenciaP2: .1 };
  const tarifa = { energia: { P1: .27, P2: .27, P3: .27 }, precioExcedentes: .05, cambioFijo, potenciaContratadaKw: 4 };
  const datos = [datadis(antes, 1, 1), datadis(despues, 2, 1)];
  const anterior = calcularCosteEnergia(compra(antes, 1, { datadis: datos, tarifa }));
  cerca(anterior.costeSinImpuestos, .27);
  cerca(anterior.abonoExcedentes, .05);
  const mixta = calcularCosteEnergia(compra(antes, 2, { datadis: datos, tarifa }));
  assert.equal(mixta.metodoPrecio, "mixta");
  cerca(mixta.costeSinImpuestos, .27 + 2 * .101234);
  assert.equal(mixta.abonoExcedentes, null);
  const dia = calcularCosteEnergia(compra(despues, 24, { datadis: datos, tarifa }));
  assert.equal(dia.metodoPrecio, "fija-contrato");
  cerca(dia.potenciaFija, .72);
});

test("un día bajo contrato fijo no requiere precios REE aunque la tarifa anterior fuera indexada", () => {
  const desde = inicioDiaMadrid("2026-04-05");
  const cambioFijo = { desde: "2026-04-05", precio: .1, potenciaP1: .08, potenciaP2: .1 };
  const r = calcularCosteEnergia(compra(desde, 1, { datadis: [datadis(desde, 4)], tarifa: { cambioFijo } }));
  assert.equal(r.filas[0].usaMercado, false);
  assert.equal(r.precioCompleto, true);
  cerca(r.costeSinImpuestos, .4);
  assert.equal(validarCambioFijo({ ...cambioFijo, desde: "2026-02-31" }), null);
  assert.equal(validarCambioFijo({ ...cambioFijo, precio: null }), null);
});
