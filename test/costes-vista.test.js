process.env.TZ = "Europe/Madrid";
import { test } from "node:test";
import assert from "node:assert/strict";
import { iniciarCostes } from "../js/costes-vista.js";
import { calcularCosteEnergia, inicioDiaMadrid } from "../js/coste-energia.js";
import { datosEjemplo } from "../js/demo.js";
import { mercadoFicticio } from "../js/precios-historicos.js";

test("la vista mensual distingue factura, estimación con impuestos y base sin impuestos", () => {
  const nodos = new Map(), eventos = new Map();
  const $ = (id) => {
    if (!nodos.has(id)) nodos.set(id,{
      hidden:id==="panel-cuadra",dataset:{},innerHTML:"",
      addEventListener:(nombre,fn)=>eventos.set(id+":"+nombre,fn),
      replaceChildren() { this.innerHTML = ""; },
    });
    return nodos.get(id);
  };
  const docPrevio = globalThis.document;
  globalThis.document = {addEventListener() {}};
  try {
    const {factura,curva,serie,facturas} = datosEjemplo();
    const vista = iniciarCostes({$,demo:true,contexto:()=>({factura,datadis:curva,serie,facturasGuardadas:facturas})});
    vista.ponerMes("2026-11");
    vista.refrescar();
    const desde = inicioDiaMadrid("2026-11-01"), hasta = inicioDiaMadrid("2026-12-01");
    const mercado = mercadoFicticio(desde,hasta);
    const tarifa = { suplemento:.05,peajes:{P1:.097,P2:.029,P3:.003},precioExcedentes:.04,indexada:true };
    const coste = calcularCosteEnergia({desde,hasta,datadis:curva,mercado,tarifa});
    assert.ok(coste.costeConImpuestos > coste.costeSinImpuestos);
    const formato = new Intl.NumberFormat("es-ES",{style:"currency",currency:"EUR"});
    const estimado = $("costeSalidaMes").innerHTML, facturado = $("costeFacturadoMes").innerHTML;
    assert.equal($("costeSalidaMes").hidden,false);
    assert.match(estimado,/Total estimado con impuestos/);
    assert.match(estimado,/Cargos e impuestos de la factura de este periodo/);
    assert.match(estimado,/Compensación de excedentes/);
    assert.ok(estimado.includes(`<dt>Energía estimada con impuestos</dt><dd class="coste-cifra">≈ ${formato.format(coste.costeConImpuestos)}`));
    assert.ok(estimado.includes(`<dt>Energía estimada sin impuestos</dt><dd class="coste-cifra">≈ ${formato.format(coste.costeSinImpuestos)}`));
    assert.ok(facturado.includes(`<dt>Total facturado</dt><dd>${formato.format(facturas[0].totalAPagar)}`));
    vista.ponerMes("2026-12");
    eventos.get("costeFechaMes:change")();
    assert.equal($("costeFacturadoMes").hidden,true);
    assert.match($("costeSalidaMes").innerHTML,/Energía estimada con impuestos \(parcial\)/);
    assert.match($("costeSalidaMes").innerHTML,/ajustados de 30 a 31 días/);
    assert.match($("costeSalidaMes").innerHTML,/No se extrapola el consumo/);
    assert.doesNotMatch($("costeSalidaMes").innerHTML,/Total estimado con impuestos/);
  } finally {
    if (docPrevio === undefined) delete globalThis.document;
    else globalThis.document = docPrevio;
  }
});
