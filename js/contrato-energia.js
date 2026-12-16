// Contrato de la instalación. Una versión publicada aplica desde su fecha a todos los dispositivos.
// El histórico anterior conserva sus propias tarifas, incluido Octopus Flexi (no es el PVPC).
export const CONTRATO_FIJO = Object.freeze({
  desde: "2026-12-15", precio: 0.089992, potenciaP1: 0.112498, potenciaP2: 0.112497,
});
// Cuando se confirme un contrato regulado, su fecha activa el modo PVPC en la web.
export const CONTRATO_REGULADO_DESDE = null;
export const ORIGEN_INFORME_DOMESTICO = "https://solar-monitor-nube.mundialisimo.workers.dev";

const tarifaInforme = Object.freeze({
  tipo: "plana", desde: CONTRATO_FIJO.desde, hasta: null, fuente: "Plenitude", precio: CONTRATO_FIJO.precio,
});

// Solo migra una tarifa antigua del propio informe, sin tocar ubicación, consentimiento, estado o push.
// Una tarifa más reciente se respeta. GET comprueba acceso y permite que reabrir la web sea idempotente.
export async function sincronizarContratoInforme(pedir, { origen, fecha, modo = "fija" }) {
  if (origen !== ORIGEN_INFORME_DOMESTICO || fecha < CONTRATO_FIJO.desde || modo !== "fija") return false;
  const r = await pedir("/informe/config");
  if (!r.ok) return false;
  const { config } = await r.json();
  if (!config?.consentimiento || !config?.activo) return false;
  const vigente = config.tarifa;
  if (vigente?.desde > tarifaInforme.desde || (vigente?.desde === tarifaInforme.desde
    && vigente.tipo === tarifaInforme.tipo && vigente.precio === tarifaInforme.precio && !vigente.hasta)) return false;
  const guardado = await pedir("/informe/config", { method:"PUT", body:JSON.stringify({ ...config, tarifa:tarifaInforme }) });
  if (!guardado.ok) return false;
  const salida = await guardado.json();
  return salida.guardado === true && salida.config?.tarifa?.precio === tarifaInforme.precio;
}
