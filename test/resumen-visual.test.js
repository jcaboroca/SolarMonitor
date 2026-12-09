import { test } from "node:test";
import assert from "node:assert/strict";
import { hitosHorizonte } from "../js/ahora.js";
import { htmlInforme } from "../js/informe.js";

const hora = (h, coste) => ({ inicio: new Date(Date.UTC(2026, 11, 9, h)), coste });

test("los hitos no confunden el mayor sol con el menor coste", () => {
  const linea = [hora(13, .12), hora(14, .25), hora(15, .55)];
  const solar = linea.map(({inicio}, i) => ({inicio, kwh: [1, 3, 0][i]}));
  const {minimo, maximo, pico} = hitosHorizonte(linea, solar);
  assert.deepEqual([minimo, maximo, pico], [linea[0], linea[2], linea[1]]);
});

test("sin sol o con empate de coste no inventa hitos", () => {
  const linea = [hora(13, 0), hora(14, .0001)];
  assert.deepEqual(hitosHorizonte(linea, []), { minimo:null, maximo:null, pico:null, mismoCoste:true });
  assert.equal(hitosHorizonte([], []).mismoCoste, false);
});

test("el informe conserva avisos, cobertura y comparativa fuera del resumen", () => {
  const h = htmlInforme({ fecha:"2026-12-08", estado:"parcial", energia:{casa:{kwh:8,minimo:true},compra:{kwh:0}}, coste:{estado:"estimado",euros:1.55,parcial:true}, cobertura:{casa:.8}, conclusiones:[{tipo:"aviso",texto:"Faltan datos."},{tipo:"dato",texto:"Batería 42 %."},{tipo:"patron",texto:"Pico a las 18 h."}] });
  const [resumen, desglose] = h.split('<details class="por-horas informe-desglose">');
  assert.match(resumen,/≥ 8 kWh/);
  assert.match(resumen,/0 kWh/);
  assert.match(resumen,/≥ 1,55 €/);
  assert.match(resumen,/Faltan datos\./);
  assert.doesNotMatch(resumen,/Pico a las 18 h/);
  assert.match(desglose,/Batería 42 %/);
  assert.match(desglose,/Cobertura de datos/);
  assert.doesNotMatch(desglose,/Faltan datos\./);
});

test("un día sin datos muestra guiones y no ceros ficticios", () => {
  const h = htmlInforme({ fecha:"2026-12-08", estado:"sin_datos", coste:{estado:"no_disponible"} });
  assert.equal(h.match(/<dd>—<\/dd>/g)?.length, 3);
  assert.doesNotMatch(h, /≈ 0,00/);
});
