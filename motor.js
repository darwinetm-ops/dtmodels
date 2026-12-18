// ══════════════════════════════════════════════════════════════════════
// motor.js — Motor de cálculo único de DT Models
// Lo usan nuevo_modelo.html (asistente) y modelo_financiero.html (visor).
// Cualquier cambio en la lógica financiera se hace AQUÍ, una sola vez.
//
// calcEngine(get): `get(id)` devuelve el valor (texto) de un campo del asistente
// por su id (c-monto, pl-ing-3, s-mb-0, _deuda…) o undefined si no existe.
// No toca el DOM: es una función pura de sus entradas.
// ══════════════════════════════════════════════════════════════════════

// Lee un número; usa el valor por defecto SOLO si el campo está vacío o no es número.
function numOr(get, id, def){
  const raw = get(id)
  if(raw === undefined || raw === null || String(raw).trim() === '') return def
  const v = parseFloat(raw)
  return isNaN(v) ? def : v
}

// ══════════════════════════════════════════════════════════════════════
// DEUDA — cronograma mensual único para créditos nuevos y vigentes
//
// Tipos de amortización:
//   'abono'        abono constante a capital tras la gracia (intereses sobre saldo)
//   'cuota'        cuota fija (sistema francés) tras la gracia
//   'bullet'       solo intereses; todo el capital al vencimiento
//   'revolvente'   línea que se renueva: solo intereses durante todo el horizonte,
//                  el saldo se mantiene (cupos rotativos, líneas C/P que renuevan)
//   'sin_servicio' deuda sin servicio en el horizonte (p. ej. préstamo de socios
//                  subordinado): no paga intereses ni capital, pero cuenta como deuda
// ══════════════════════════════════════════════════════════════════════
const TIPOS_AMORT = {
  abono:        'Abono constante',
  cuota:        'Cuota fija',
  bullet:       'Bullet (capital al final)',
  revolvente:   'Revolvente / renovable',
  sin_servicio: 'Sin servicio (subordinada)',
}

// Cronograma mensual de un crédito sobre la línea de tiempo del modelo.
// L = {monto, tasa (decimal anual N.A.), plazo (meses), gracia (meses), tipo, offset (mes del
// modelo en que se desembolsa: 0 = enero del primer año proyectado)}.
// Devuelve arreglos de nMonths: interes, capital, saldoIni (tras el desembolso) y saldoFin.
function scheduleLoan(L, nMonths){
  const int = Array(nMonths).fill(0), cap = Array(nMonths).fill(0)
  const saldoIni = Array(nMonths).fill(0), saldoFin = Array(nMonths).fill(0)
  const monto  = Math.max(parseFloat(L.monto) || 0, 0)
  const r      = (parseFloat(L.tasa) || 0) / 12
  const tipo   = TIPOS_AMORT[L.tipo] ? L.tipo : 'abono'
  const offset = Math.max(parseInt(L.offset) || 0, 0)
  const plazoIn = parseInt(L.plazo) || 0
  const sinPlazo = tipo === 'revolvente' || tipo === 'sin_servicio'
  const plazo  = sinPlazo ? Infinity : plazoIn
  const gracia = Math.min(Math.max(parseInt(L.gracia) || 0, 0), Math.max(plazoIn - 1, 0))
  if(monto <= 0 || (!sinPlazo && plazo <= 0)) return { int, cap, saldoIni, saldoFin }
  const nAmort = Math.max(plazo - gracia, 1)
  const abono  = monto / nAmort
  const cuotaF = r > 0 ? monto * r / (1 - Math.pow(1 + r, -nAmort)) : monto / nAmort
  let saldo = monto
  for(let m = offset, k = 1; m < nMonths && k <= plazo && saldo > 0.005; m++, k++){
    const intM = tipo === 'sin_servicio' ? 0 : saldo * r
    let capM = 0
    if(tipo === 'abono' && k > gracia)  capM = abono
    if(tipo === 'cuota' && k > gracia)  capM = cuotaF - intM
    if(tipo === 'bullet' && k === plazo) capM = saldo
    if(!sinPlazo && k === plazo)        capM = saldo      // el último mes cancela el saldo
    capM = Math.min(Math.max(capM, 0), saldo)
    saldoIni[m] = saldo; int[m] = intM; cap[m] = capM
    saldo -= capM
    saldoFin[m] = saldo
  }
  // Revolvente / sin servicio: el saldo sigue vigente hasta el final del horizonte (ya cubierto en el
  // bucle). Créditos con plazo: después de cancelar, saldo 0.
  return { int, cap, saldoIni, saldoFin }
}

// Agrega cronogramas mensuales en años del modelo (año 0 = meses 0–11)
function aggregateYears(scheds, nYears){
  const z = () => Array(nYears).fill(0)
  const intereses = z(), capital = z(), saldoFin = z(), saldoPico = z(), saldoProm = z()
  for(let y = 0; y < nYears; y++){
    for(let m = y*12; m < y*12 + 12; m++){
      let ini = 0
      scheds.forEach(s => { intereses[y] += s.int[m]; capital[y] += s.cap[m]; ini += s.saldoIni[m] })
      saldoPico[y] = Math.max(saldoPico[y], ini)
      saldoProm[y] += ini / 12
    }
    const mEnd = y*12 + 11
    scheds.forEach(s => { saldoFin[y] += s.saldoFin[mEnd] })
  }
  return { intereses, capital, saldoFin, saldoPico, saldoProm }
}

// ── Tabla mensual del crédito solicitado (para la tabla de amortización y exportes) ──
// Mismo cronograma que usa el motor. Para revolvente se muestran los meses del plazo (solo intereses).
function buildMonthlyTable(monto, tasa_na, plazo, gracia, tipo){
  const t = tipo || 'abono'
  const plazoT = parseInt(plazo) || 0
  if(t === 'revolvente' || t === 'sin_servicio'){
    const rows = []
    for(let m=1; m<=plazoT; m++){
      const intM = t === 'sin_servicio' ? 0 : monto * tasa_na/12
      rows.push({mes:m, saldoIni:monto, interes:intM, capital:0, cuota:intM, saldoFin:monto})
    }
    return rows
  }
  const s = scheduleLoan({monto, tasa:tasa_na, plazo:plazoT, gracia, tipo:t, offset:0}, plazoT)
  const rows = []
  for(let m=0; m<plazoT; m++){
    if(s.saldoIni[m] <= 0.005) break
    rows.push({mes:m+1, saldoIni:s.saldoIni[m], interes:s.int[m], capital:s.cap[m],
               cuota:s.int[m]+s.cap[m], saldoFin:s.saldoFin[m]})
  }
  return rows
}

// Crédito vigente → parámetros de scheduleLoan (tasa en % N.A., plazo restante en meses)
function deudaToLoan(row, offset){
  return { monto: parseFloat(row.saldo)||0, tasa: (parseFloat(row.tasa)||0)/100,
           plazo: parseInt(row.plazo)||0, gracia: parseInt(row.gracia)||0,
           tipo: row.tipo || 'cuota', offset: offset||0 }
}

// Cronograma de un crédito vigente agregado en años, contado desde su primer mes (vista previa del paso 4)
function scheduleDeuda(row, nYears){
  const a = aggregateYears([scheduleLoan(deudaToLoan(row, 0), nYears*12)], nYears)
  return { intereses: a.intereses, capital: a.capital }
}

// Suma de una lista de créditos existentes por año (vista previa del paso 4)
function scheduleDeudaRows(rows, nYears, offset){
  const scheds = (rows||[]).map(r => scheduleLoan(deudaToLoan(r, offset||0), nYears*12))
  const a = aggregateYears(scheds, nYears)
  const saldoIni = (rows||[]).reduce((s,r)=>s+(parseFloat(r.saldo)||0), 0)
  return { intereses: a.intereses, capital: a.capital, saldoIni }
}

// ══════════════════════════════════════════════════════════════════════
// CAPEX — depreciación por activo según su año de compra
// row = {valor, vida (años), metodo ('lineal'|'acelerada'|'suma_digitos'), anio}
//   anio = 'existente'  → activo que ya está en el balance: deprecia desde el año 1, sin salida de caja
//   anio = 'AAAA'       → compra en ese año: sale caja ese año y deprecia desde ese año
//   sin anio (modelos guardados antes) → compra en el primer año proyectado
// ══════════════════════════════════════════════════════════════════════
function depSchedule(valor, vida, metodo){
  const v = parseFloat(valor)||0, n = parseInt(vida)||0
  if(v <= 0 || n <= 0) return []
  if(metodo === 'suma_digitos'){
    const s = n*(n+1)/2
    return Array.from({length:n}, (_,k)=> v*(n-k)/s)
  }
  if(metodo === 'acelerada'){
    // Saldo decreciente al 150%, con cambio a línea recta cuando esta deprecia más
    const out = []; let libro = v
    for(let k=0;k<n;k++){
      const db = libro * 1.5 / n, sl = libro / (n-k)
      const d = k === n-1 ? libro : Math.max(db, sl)
      out.push(d); libro -= d
    }
    return out
  }
  return Array(n).fill(v/n)
}

function capexPorAnio(rows, anioIni, nYears){
  const dep = Array(nYears).fill(0), inversion = Array(nYears).fill(0)
  let ppeExistente = 0
  ;(rows||[]).forEach(r => {
    const valor = parseFloat(r.valor)||0
    if(valor <= 0) return
    let y0
    if(r.anio === 'existente'){ y0 = 0; ppeExistente += valor }
    else {
      const a = parseInt(r.anio)
      y0 = isNaN(a) ? 0 : a - anioIni
      if(y0 < 0) y0 = 0
      if(y0 < nYears) inversion[y0] += valor
    }
    depSchedule(valor, r.vida, r.metodo).forEach((d,k)=>{ if(y0+k < nYears) dep[y0+k] += d })
  })
  return { dep, inversion, ppeExistente }
}

// ── Referencia histórica: márgenes y crecimiento reales del P&L (años 1–3) ──
function getHistorico(get){
  const g = id => parseFloat(get(id))||0
  const ing = [1,2,3].map(y=>g(`pl-ing-${y}`))
  const y3 = { ing: ing[2], cv: g('pl-cv-3'), go: g('pl-go-3') }
  if(y3.ing <= 0) return null
  const mb    = (y3.ing - y3.cv) / y3.ing
  const opex  = y3.go / y3.ing
  // Crecimiento anual compuesto del histórico (año 1 → año 3)
  const cagr  = ing[0] > 0 ? Math.pow(ing[2]/ing[0], 1/2) - 1 : null
  return { mb, opex, ebitda: mb - opex, cagr }
}

// ── UMBRALES POR SECTOR (práctica de bancos y fondos de deuda) ──
// dscr: DSCR mínimo de aprobación · lev: Deuda financiera/EBITDA máxima · mEb: margen EBITDA típico [bajo, alto]
const SECTOR_UMBRALES = {
  'Agroindustrial':         { dscr:1.30, lev:3.0, mEb:[0.10,0.22] },
  'Ganadero / Pecuario':    { dscr:1.30, lev:3.0, mEb:[0.08,0.20] },
  'Manufacturero':          { dscr:1.25, lev:3.0, mEb:[0.08,0.15] },
  'Comercial':              { dscr:1.20, lev:2.5, mEb:[0.04,0.10] },
  'Servicios':              { dscr:1.25, lev:3.0, mEb:[0.10,0.20] },
  'Construcción':           { dscr:1.30, lev:3.0, mEb:[0.06,0.14] },
  'Energía':                { dscr:1.35, lev:3.5, mEb:[0.20,0.45] },
  'Tecnología':             { dscr:1.50, lev:2.0, mEb:[0.15,0.40] },
  'Logística / Transporte': { dscr:1.25, lev:3.0, mEb:[0.08,0.18] },
  'Turismo':                { dscr:1.35, lev:3.0, mEb:[0.10,0.25] },
  'Salud':                  { dscr:1.30, lev:3.0, mEb:[0.10,0.20] },
  'Otro':                   { dscr:1.30, lev:3.0, mEb:[0.08,0.20] },
}

// ── MOTOR ──
function calcEngine(get){
  const n = parseInt(get('s-horizonte'))||10
  const monto    = parseFloat(get('c-monto'))||0
  const tasa_na  = numOr(get, 'c-tasa', 14)/100
  const plazo    = parseInt(get('c-plazo'))||60
  const gracia   = parseInt(get('c-gracia'))||0
  const tipoCred = TIPOS_AMORT[get('c-tipo')] ? get('c-tipo') : 'abono'
  const isr      = numOr(get, 'c-isr', 35)/100
  // Umbrales del sector (DSCR mínimo, apalancamiento, margen típico)
  const sector = get('f-sector') || 'Otro'
  const U = SECTOR_UMBRALES[sector] || SECTOR_UMBRALES['Otro']
  // Línea de tiempo: el año 1 proyectado es el año del primer desembolso; el mes del desembolso
  // fija desde cuándo corre el servicio de la deuda (y el saldo "actual" de la deuda vigente).
  const fechaStr = String(get('c-fecha')||'')
  const anioIni  = parseInt(fechaStr.slice(0,4)) || new Date().getFullYear()
  const mesIni   = Math.min(Math.max(parseInt(fechaStr.slice(5,7)) || 1, 1), 12)
  const offset0  = mesIni - 1
  const nMeses   = n * 12
  // Fracción del año 1 que corre después del desembolso: las coberturas del año 1 comparan
  // el servicio de esos meses con la caja de esos mismos meses (no con la del año completo).
  const fAnio    = Array.from({length:n}, (_,i)=> i===0 ? (12-offset0)/12 : 1)
  // Supuesto por año con valor por defecto: `${id}-${i}` si existe y no está vacío; si no, el
  // del último año con dato; si no, el campo único `id`.
  const porAnio = (id, i, def) => {
    for(let k=i; k>=0; k--){
      const v = get(`${id}-${k}`)
      if(v!==undefined && v!==null && String(v).trim()!=='' && !isNaN(parseFloat(v))) return parseFloat(v)
    }
    return numOr(get, id, def)
  }
  // PPE: valor de la tabla Capex. Si no hay tabla, la depreciación usa la histórica del último año
  // (antes suponía que el crédito compraba activos: PPE = monto ÷ 10 años).
  const ppe      = parseFloat(get('s-ppe'))||0
  const depHist  = parseFloat(get('pl-dep-3'))||0
  const ppeVida  = parseInt(get('s-ppe-vida'))||10
  const inicioIng= 1 // field removed — single disbursement assumed

  // Base revenue from last historical year — raw value, no multiplier
  const baseIng = parseFloat(get('pl-ing-3'))||0
  const baseIng2 = baseIng > 0 ? baseIng : 0

  // Build projections
  const ingresos=[], costos=[], opex=[], ebitda=[], depreciacion=[], otrosIng=[], gfVig=[]
  let ingActual = baseIng2
  // Supuesto del año i: usa el valor de ese año si existe (el visor permite hasta 10 años);
  // si no, el del año 5 (el asistente captura 5 años).
  const sup = (k, i, def) => porAnio(k, i, def)
  // Tabla de activos (Capex) por año de compra
  let capexRows = []
  try{ capexRows = JSON.parse(get('_capex') || '[]') || [] }catch(e){ capexRows = [] }
  const CX = capexPorAnio(capexRows, anioIni, n)
  const hayCapexTabla = capexRows.some(r => (parseFloat(r.valor)||0) > 0)
  for(let i=0;i<n;i++){
    const gIng  = sup('s-ing',  i, 10)/100
    const gMB   = sup('s-mb',   i, 40)/100
    const gOpex = sup('s-opex', i, 20)/100
    // Ingreso absoluto del año (calculadora del visor) o crecimiento sobre el año anterior
    const ingAbs = parseFloat(get(`p-ing-${i}`))||0
    ingActual = ingAbs > 0 ? ingAbs : ingActual*(1+gIng)
    // Ramp-up: if inicio > 1 month, first year partial
    const ramp = inicioIng <= 1 ? 1 : (i===0 ? 0 : i===1 ? 0.5 : 1)
    const ing = ingActual * ramp
    const cv  = ing * (1 - gMB)
    const op  = ing * gOpex
    // Depreciación: valor del visor si existe; si no, la de la tabla de activos por año de compra;
    // sin tabla, la histórica del último año (o PPE ÷ vida en modelos antiguos).
    const capexDepTotal = parseFloat(get('s-ppe-dep-total')) || 0
    const depAbs = get(`p-dep-${i}`)
    const dep = (depAbs!==undefined && String(depAbs).trim()!=='') ? (parseFloat(depAbs)||0)
              : hayCapexTabla ? CX.dep[i]
              : capexDepTotal > 0 ? capexDepTotal : (ppe > 0 && ppeVida > 0 ? ppe / ppeVida : depHist)
    otrosIng.push(parseFloat(get(`p-oi-${i}`))||0)      // otros ingresos no operacionales (visor)
    gfVig.push(parseFloat(get(`p-gfvig-${i}`))||0)      // intereses de deuda vigente sin tabla (visor)
    ingresos.push(ing)
    costos.push(cv)
    opex.push(op)
    depreciacion.push(dep)
    ebitda.push(ing - cv - op)
  }

  // ── DEUDA: cronograma MENSUAL sobre la línea de tiempo del modelo ──
  // · Crédito solicitado: se desembolsa en el mes de c-fecha, con su tipo de amortización.
  // · Tramos adicionales (_tramos): cada uno con su monto, tasa, plazo, gracia, tipo y fecha.
  // · Deuda vigente (_deuda): su saldo "actual" corre desde el mes del primer desembolso.
  const yToOffset = f => {
    const s = String(f||''); const a = parseInt(s.slice(0,4)), m = parseInt(s.slice(5,7))
    if(isNaN(a)) return offset0
    return Math.max((a - anioIni)*12 + ((isNaN(m)?1:m) - 1), 0)
  }
  const schedNuevo = scheduleLoan({monto, tasa:tasa_na, plazo, gracia, tipo:tipoCred, offset:offset0}, nMeses)
  let tramos = []
  try{ tramos = JSON.parse(get('_tramos') || '[]') || [] }catch(e){ tramos = [] }
  tramos = tramos.filter(t => (parseFloat(t.monto)||0) > 0)
  const schedTramos = tramos.map(t => scheduleLoan({
    monto: parseFloat(t.monto)||0, tasa: (parseFloat(t.tasa)||0)/100, plazo: parseInt(t.plazo)||0,
    gracia: parseInt(t.gracia)||0, tipo: t.tipo||'abono', offset: yToOffset(t.fecha)}, nMeses))
  let deudaRows = []
  try{ deudaRows = JSON.parse(get('_deuda') || '[]') || [] }catch(e){ deudaRows = [] }
  const schedVig = deudaRows.map(r => scheduleLoan(deudaToLoan(r, offset0), nMeses))

  const AN = aggregateYears([schedNuevo], n)                 // crédito solicitado
  const AT = aggregateYears(schedTramos, n)                  // tramos adicionales
  const AV = aggregateYears(schedVig, n)                     // deuda vigente
  const AA = aggregateYears([schedNuevo, ...schedTramos, ...schedVig], n)   // consolidado
  // Deuda que amortiza (base del LLCR) y deuda revolvente / sin servicio
  const esAmort = t => t !== 'revolvente' && t !== 'sin_servicio'
  const AM = aggregateYears([
    ...(esAmort(tipoCred) ? [schedNuevo] : []),
    ...schedTramos.filter((_,k)=>esAmort(tramos[k].tipo||'abono')),
    ...schedVig.filter((_,k)=>esAmort(deudaRows[k].tipo||'cuota')) ], n)
  const AR = aggregateYears([
    ...(!esAmort(tipoCred) ? [schedNuevo] : []),
    ...schedTramos.filter((_,k)=>!esAmort(tramos[k].tipo||'abono')),
    ...schedVig.filter((_,k)=>!esAmort(deudaRows[k].tipo||'cuota')) ], n)
  const interesesNuevo = AN.intereses, capitalNuevo = AN.capital
  // "Existente" para el cálculo del monto máximo = todo lo que no es el crédito solicitado
  const exIntereses = AV.intereses.map((v,i)=>v + AT.intereses[i] + gfVig[i])
  const exCapital   = AV.capital.map((v,i)=>v + AT.capital[i])
  const saldoVigente = deudaRows.reduce((s,r)=>s+(parseFloat(r.saldo)||0), 0)
  const montoTramos  = tramos.reduce((s,t)=>s+(parseFloat(t.monto)||0), 0)

  // ── DEUDA CONSOLIDADA: alimenta UAI/impuestos, DSCR, ICR, estrés, flujo de caja y balance ──
  const intereses = AA.intereses.map((v,i)=>v+gfVig[i])
  const capital   = AA.capital
  const servDeuda      = intereses.map((v,i)=>v+capital[i])
  const servDeudaNuevo = interesesNuevo.map((v,i)=>v+capitalNuevo[i])
  const servDeudaExist = exIntereses.map((v,i)=>v+exCapital[i])
  const saldoDeuda = AA.saldoFin            // saldo total al cierre de cada año
  const saldoPico  = AA.saldoPico           // saldo máximo dentro del año (tras desembolsos)
  const deudaInicial = saldoPico[0] || (monto + montoTramos + saldoVigente)
  // Desembolsos de crédito nuevo por año (flujo de financiación)
  const desembolsos = Array(n).fill(0)
  ;[{monto, f:offset0}, ...tramos.map(t=>({monto:parseFloat(t.monto)||0, f:yToOffset(t.fecha)}))]
    .forEach(d => { const y = Math.floor(d.f/12); if(y < n) desembolsos[y] += d.monto })

  const ebit = ebitda.map((e,i)=>e-depreciacion[i])
  const uai  = ebit.map((e,i)=>e+otrosIng[i]-intereses[i])
  // Impuesto con compensación de pérdidas fiscales: las pérdidas de un año reducen la base
  // gravable de los años siguientes (dentro del horizonte del modelo).
  const impuesto = []
  { let perd = 0
    uai.forEach(u => {
      if(u <= 0){ perd += -u; impuesto.push(0); return }
      const comp = Math.min(perd, u); perd -= comp
      impuesto.push((u - comp) * isr)
    }) }
  const uan  = uai.map((u,i)=>u-impuesto[i])
  // CFADS = EBITDA − ISR pagado − Capex mantenimiento − ΔKT (definición bancaria completa).
  // El Capex de expansión de la tabla de activos NO descuenta del CFADS (se financia aparte);
  // sí sale en el flujo de inversión.
  const isr_pago_wiz = impuesto
  const capexMantA = Array.from({length:n}, (_,i)=> porAnio('s-capex-mant', i, 0))
  const dktA       = Array.from({length:n}, (_,i)=> porAnio('s-dkt', i, 0))
  const capexMant  = capexMantA[0], dkt = dktA[0]          // compatibilidad (valor del año 1)
  const cfads = ebitda.map((e, i) => e - isr_pago_wiz[i] - capexMantA[i] - dktA[i])

  // ── ESTADO DE FLUJO DE CAJA PROYECTADO ──
  // Flujo Operativo = Utilidad Neta + Depreciación − ΔKT
  const efc_op = uan.map((u, i) => u + depreciacion[i] - dktA[i])
  // Flujo de Inversión = Capex de mantenimiento + compras de la tabla de activos en su año
  const ppeTot    = parseFloat(get('s-ppe'))||0
  const capexCruc = !hayCapexTabla && ppeTot > 0 && ppeVida > 0 ? ppeTot / Math.min(ppeVida, n) : 0
  const capexAnio = CX.inversion.map((v,i)=> v + (i === 0 ? capexCruc : 0))
  const efc_inv = uan.map((_, i) => -(capexMantA[i] + capexAnio[i]))
  // Flujo de Financiación = Desembolsos de crédito nuevo − Amortización de capital.
  // Los intereses ya restan en la utilidad neta (flujo operativo): no se vuelven a restar aquí.
  const efc_fin = capital.map((c, i) => desembolsos[i] - c)
  // Flujo Neto y Caja Acumulada
  const efc_neto = uan.map((_, i) => efc_op[i] + efc_inv[i] + efc_fin[i])
  // Caja acumulada = caja y bancos del último cierre real (b-caja) + flujos netos proyectados
  const cajaIni = numOr(get, 'b-caja', 0)
  let caja = cajaIni
  const efc_acum = efc_neto.map(v => { caja += v; return caja })
  const efc = { op: efc_op, inv: efc_inv, fin: efc_fin, neto: efc_neto, acum: efc_acum,
                dkt: dktA, capexMant: capexMantA, capex: capexAnio, desembolsos, cajaIni }

  // Ratios (el año 1 compara la caja de los meses con deuda contra el servicio de esos meses)
  const dscr = cfads.map((c,i)=>servDeuda[i]>0?+(c*fAnio[i]/servDeuda[i]).toFixed(3):null)
  const icr  = ebitda.map((e,i)=>intereses[i]>0?+(e*fAnio[i]/intereses[i]).toFixed(3):null)
  const mEbitda = ebitda.map((e,i)=>ingresos[i]>0?+(e/ingresos[i]).toFixed(3):0)
  // Cobertura EBITDA / Servicio de la deuda consolidado (antes de impuestos, capex y ΔKT)
  const cobEbitda = ebitda.map((e,i)=>servDeuda[i]>0?+(e*fAnio[i]/servDeuda[i]).toFixed(3):null)
  // Deuda financiera máxima del año (tras desembolsos) / EBITDA del año. Usar el saldo al cierre
  // subestima el apalancamiento de créditos que se pagan dentro del año.
  const deudaBrutaEbitda = saldoPico.map((d,i)=>ebitda[i]>0 && d>0?+(d/ebitda[i]).toFixed(3):(d>0?null:0))
  // Deuda financiera NETA al cierre (deuda − caja proyectada) / EBITDA: indicador de apalancamiento
  // estándar de bancos y fondos. Si la caja proyectada es negativa, el faltante suma a la deuda.
  const deudaNeta   = saldoDeuda.map((d,i)=> d - efc_acum[i])
  const deudaEbitda = deudaNeta.map((d,i)=> ebitda[i]>0 ? +(Math.max(d,0)/ebitda[i]).toFixed(3) : (d>0?null:0))

  // Balance simplificado: patrimonio = patrimonio inicial + utilidades (sin dividendos);
  // pasivos = deuda financiera + pasivos no financieros del último cierre (constantes);
  // activos = pasivos + patrimonio. El patrimonio NO se trunca en cero.
  let pat = parseFloat(get('b-pat'))||0
  const pasHist = (parseFloat(get('b-pc'))||0) + (parseFloat(get('b-pnc'))||0)
  const pasivoOper = Math.max(pasHist - saldoVigente, 0)
  const activos=[], pasivos=[], patrimonio=[]
  for(let i=0;i<n;i++){
    const sd = saldoDeuda[i]; pat+=uan[i]
    pasivos.push(sd + pasivoOper); patrimonio.push(pat)
    activos.push(pat + sd + pasivoOper)
  }
  // Deuda financiera / Patrimonio (null si el patrimonio es cero o negativo)
  const dPat = saldoDeuda.map((d,i)=>patrimonio[i]>0?+(d/patrimonio[i]).toFixed(3):null)

  // Vida de la deuda: años con servicio de deuda consolidado (todo el plazo, no solo 6 años)
  const lastDebtYear = servDeuda.reduce((last,v,i)=>v>0?i:last, -1)

  // DSCR mínimo consolidado en toda la vida de la deuda (el score se calcula más abajo, después del estrés)
  const dscrVals = dscr.filter(v=>v!==null)
  const dscrMin  = dscrVals.length ? Math.min(...dscrVals) : 0

  // ── MONTO MÁXIMO (capacidad de endeudamiento del financiamiento nuevo, todos los tramos) ──
  // El servicio del financiamiento nuevo es lineal en el monto si se escalan todos los tramos en la
  // misma proporción: servicio_i(M) = M × sdU_i, intereses_i(M) = M × intU_i. Un monto mayor paga
  // más intereses, que reducen el impuesto (escudo fiscal) y suben el CFADS. El monto máximo es el
  // mayor M que mantiene el DSCR consolidado ≥ DSCR mínimo del sector en TODOS los años:
  //   f·(CFADS_i + t·intU_i·(M − monto)) ≥ k × (servicio deuda vigente_i + M × sdU_i)
  const cfadsVida = cfads.filter((_,i)=>servDeuda[i]>0)
  const cfadsMin = cfadsVida.length ? Math.min(...cfadsVida) : 0
  let montoMax = 0
  const montoNuevo = monto + montoTramos
  const kDscr = U.dscr
  if(montoNuevo > 0){
    let mMax = Infinity
    for(let i=0;i<n;i++){
      const sdN  = servDeudaNuevo[i] + AT.intereses[i] + AT.capital[i]
      if(sdN <= 0) continue
      const intN = interesesNuevo[i] + AT.intereses[i]
      const sdV  = AV.intereses[i] + AV.capital[i] + gfVig[i]
      const sdU  = sdN / montoNuevo, intU = intN / montoNuevo
      const tEff = impuesto[i] > 0 ? isr : 0
      const num  = cfads[i]*fAnio[i] - kDscr*sdV - tEff*intU*montoNuevo*fAnio[i]
      const den  = kDscr*sdU - tEff*intU*fAnio[i]
      mMax = Math.min(mMax, num <= 0 || den <= 0 ? 0 : num/den)
    }
    montoMax = isFinite(mMax) ? mMax : 0
  }

  // ── STRESS — misma lógica de caja que el caso base ──
  // · Costo de ventas variable: se recalcula sobre los ingresos estresados con el margen bruto
  //   base menos el choque (pp).
  // · OPEX se trata como fijo en el corto plazo: no baja con los ingresos y sube el % del choque.
  // · Tasa: +bps sobre el saldo promedio de TODA la deuda (supuesto conservador: tasa variable).
  // · Se mide sobre CFADS estresado (EBITDA − impuesto − capex mant. − ΔKT), igual que el DSCR base.
  // Saldo promedio mensual de toda la deuda en el año (el choque de tasa se aplica sobre él)
  const saldoProm = AA.saldoProm
  function cfadsStress(i, {sI=0, sMBpp=0, sBps=0, sOp=0, costoExtra=0}={}){
    const ingS  = ingresos[i]*(1+sI)
    const mb    = ingresos[i]>0 ? (ingresos[i]-costos[i])/ingresos[i] : 0
    const costS = ingS*(1-(mb - sMBpp)) + costoExtra
    const ebS   = ingS - costS - opex[i]*(1+sOp)
    const intS  = intereses[i] + saldoProm[i]*sBps
    const uaiS  = ebS - depreciacion[i] - intS
    const cfS   = (ebS - (uaiS>0?uaiS*isr:0) - capexMantA[i] - dktA[i]) * fAnio[i]
    return { cfS, sdS: intS + capital[i] }
  }
  function stressDscr(sI,sMBpp,sBps,sOp){
    return ingresos.map((_,i)=>{
      if(servDeuda[i]<=0) return null
      const {cfS, sdS} = cfadsStress(i,{sI,sMBpp,sBps,sOp})
      return +(cfS/sdS).toFixed(3)
    })
  }

  // ── LLCR (Loan Life Coverage Ratio) ──
  // LLCR = VPN(CFADS disponible desde el año i hasta el último año con amortización) / saldo de la
  // deuda que amortiza al inicio del año i. Las líneas revolventes y la deuda subordinada no se
  // repagan en el horizonte: no entran en el saldo, y sus intereses se descuentan del CFADS.
  const wacc = tasa_na  // usar tasa del crédito como tasa descuento
  const lastAmortYear = AM.capital.reduce((last,v,i)=>v>0?i:last, -1)
  const llcr = cfads.map((_, i) => {
    const saldoRestante = i===0 ? AM.saldoPico[0] : AM.saldoFin[i-1] + Math.max(AM.saldoPico[i]-AM.saldoFin[i-1],0)
    if(saldoRestante <= 0 || i > lastAmortYear) return null
    let npv = 0
    for(let j=i; j<=lastAmortYear; j++){
      npv += (cfads[j] - AR.intereses[j])*fAnio[j] / Math.pow(1+wacc, j-i+1)
    }
    return +(npv/saldoRestante).toFixed(3)
  })

  // ── PUNTO DE EQUILIBRIO FINANCIERO ──
  // % de caída de ingresos que lleva el DSCR consolidado a 1.0x (con la misma lógica de costos
  // del estrés). Negativo = los ingresos tendrían que SUBIR ese % para llegar a 1.0x.
  const breakeven = ingresos.map((ing, i) => {
    if(servDeuda[i]<=0 || ing<=0) return null
    const dscrAt = x => { const s=cfadsStress(i,{sI:-x}); return s.cfS/s.sdS }
    let lo = -2, hi = 1                    // de +200% a −100% de ingresos
    if(dscrAt(lo) < 1) return -200         // ni triplicando ingresos alcanza 1.0x
    if(dscrAt(hi) >= 1) return 100
    for(let k=0;k<60;k++){ const mid=(lo+hi)/2; if(dscrAt(mid)>=1) lo=mid; else hi=mid }
    return +(lo*100).toFixed(1)
  })

  // ── STRESS TRM (+20%, +40% devaluación) ──
  // Asume que 30% del costo de ventas es en USD (típico logística/manufactura)
  // % del costo de ventas en moneda extranjera (paso 5); 30% por defecto
  const pctCostoUSD = Math.min(Math.max(numOr(get, 's-pct-usd', 30), 0), 100)/100
  function stressTRM(devalPct){
    return ingresos.map((_,i) => {
      if(servDeuda[i]<=0) return null
      const {cfS, sdS} = cfadsStress(i,{costoExtra: costos[i]*pctCostoUSD*devalPct})
      return +(cfS/sdS).toFixed(3)
    })
  }

  const stressMod = stressDscr(-0.10,0.05,0.02,0.10)

  // ══ SCORE CREDITICIO (100 pts) — criterios de bancos y fondos de deuda ══
  const enVida  = (arr) => arr.filter((v,i)=>v!==null && servDeuda[i]>0)
  const minOf   = (arr) => arr.length ? Math.min(...arr) : null
  const maxOf   = (arr) => arr.length ? Math.max(...arr) : null
  const levMax  = maxOf(enVida(deudaEbitda))
  const icrMin  = minOf(enVida(icr))
  const strMin  = minOf(enVida(stressMod))
  const bAC = parseFloat(get('b-ac'))||0
  const bPC = parseFloat(get('b-pc'))||0
  const rc  = bPC > 0 ? bAC / bPC : null
  const patHist  = parseFloat(get('b-pat'))||0
  const tipoGar  = get('c-garantia') || ''
  const valGar   = parseFloat(get('c-val-garantia'))||0
  const sinGarantiaReal = /sin garant|aval/i.test(tipoGar)   // los avales no son garantía real
  const cobGar   = montoNuevo > 0 && !sinGarantiaReal ? valGar / montoNuevo : 0
  const mEbVida  = enVida(mEbitda)
  const mEbProm  = mEbVida.length ? mEbVida.reduce((a,b)=>a+b,0)/mEbVida.length : (mEbitda[0]||0)
  const x = v => v===null ? '—' : v.toFixed(2)+'x'
  const pc = v => (v*100).toFixed(1)+'%'

  const scoreDetail = [
    { criterio:'DSCR consolidado mínimo', valor:x(dscrMin), umbral:`≥ ${U.dscr.toFixed(2)}x (sector)`, max:30,
      pts: dscrMin>=U.dscr+0.25?30 : dscrMin>=U.dscr?22 : dscrMin>=1.0?10 : 0 },
    { criterio:'Deuda financiera neta / EBITDA máx.', valor:x(levMax), umbral:`≤ ${U.lev.toFixed(1)}x (sector)`, max:20,
      pts: levMax===null?20 : levMax<=U.lev*0.67?20 : levMax<=U.lev?14 : levMax<=U.lev+1.5?6 : 0 },
    { criterio:'DSCR en estrés moderado', valor:x(strMin), umbral:'≥ 1.10x', max:15,
      pts: strMin===null?15 : strMin>=1.10?15 : strMin>=1.0?8 : 0 },
    { criterio:'Cobertura de intereses (EBITDA/intereses)', valor:x(icrMin), umbral:'≥ 3.0x', max:10,
      pts: icrMin===null?10 : icrMin>=3?10 : icrMin>=2?7 : icrMin>=1.5?3 : 0 },
    { criterio:'Liquidez — razón corriente', valor:rc===null?'Sin dato':x(rc), umbral:'≥ 1.20x', max:10,
      pts: rc===null?5 : rc>=1.5?10 : rc>=1.2?7 : rc>=1.0?4 : 0 },
    { criterio:'Cobertura de garantía (valor/monto)', valor:sinGarantiaReal?'Sin garantía real':x(cobGar), umbral:'≥ 1.25x', max:10,
      pts: cobGar>=1.5?10 : cobGar>=1.25?7 : cobGar>=1.0?4 : 0 },
    { criterio:'Margen EBITDA promedio', valor:pc(mEbProm), umbral:`≥ ${pc(U.mEb[0])} (sector)`, max:5,
      pts: mEbProm>=U.mEb[0]?5 : mEbProm>0?2 : 0 },
  ]
  let score = Math.min(100, scoreDetail.reduce((a,c)=>a+c.pts,0))

  // Reglas de rechazo / tope (política de crédito estándar)
  const knockouts = []
  if(dscrMin < 1.0) knockouts.push('DSCR consolidado menor a 1.0x: la caja operativa no cubre la deuda')
  if(patHist < 0)   knockouts.push('Patrimonio histórico negativo')
  const topeCondicionado = dscrMin < U.dscr || (levMax!==null && levMax > U.lev + 1.5)
  // Bandas: 75–100 aprobable · 55–74 condicionado · 35–54 alto riesgo · 0–34 no viable
  const banda = sc => sc>=75?'✅ APROBABLE':sc>=55?'⚠️ CONDICIONADO':sc>=35?'🔴 ALTO RIESGO':'❌ NO VIABLE'
  let verdict = banda(score)
  if(knockouts.length){ score=Math.min(score,34); verdict='❌ NO VIABLE' }
  let topado = false
  if(!knockouts.length && topeCondicionado && score>=75){ verdict='⚠️ CONDICIONADO'; score=74; topado = true }

  // ══ ALERTAS DEL ANALISTA — supuestos que se alejan del histórico ══
  const alertas = [...knockouts]
  if(topado) alertas.push(`DSCR o apalancamiento fuera del umbral del sector (${sector}): veredicto limitado a CONDICIONADO`)
  else if(!knockouts.length && topeCondicionado) alertas.push(`DSCR o apalancamiento fuera del umbral del sector (${sector})`)
  const H = getHistorico(get)
  if(H){
    const mEbMaxProj = Math.max(...mEbitda.slice(0,5))
    if(mEbMaxProj - H.ebitda > 0.03)
      alertas.push(`Margen EBITDA proyectado (hasta ${pc(mEbMaxProj)}) supera el histórico (${pc(H.ebitda)}) en más de 3 pp — sustentar la mejora o usar márgenes históricos`)
    const gProj = ingresos[4]>0 && baseIng2>0 ? Math.pow(ingresos[4]/baseIng2, 1/5)-1 : null
    if(gProj!==null && H.cagr!==null && gProj - H.cagr > 0.05)
      alertas.push(`Crecimiento proyectado de ingresos (${pc(gProj)} anual) supera el histórico (${pc(H.cagr)}) en más de 5 pp`)
  }
  if(mEbProm > U.mEb[1]) alertas.push(`Margen EBITDA promedio (${pc(mEbProm)}) por encima del rango típico del sector (${pc(U.mEb[0])}–${pc(U.mEb[1])})`)
  if(dktA.every(v=>v===0) && capexMantA.every(v=>v===0)) alertas.push('Capex de mantenimiento y ΔKT en cero: el CFADS puede estar sobrestimado')
  // Deuda que el modelo supone renovada o sin servicio: el resultado depende de esa renovación
  const saldoRenov = [ {tipo:tipoCred, monto}, ...tramos.map(t=>({tipo:t.tipo, monto:parseFloat(t.monto)||0})),
    ...deudaRows.map(r=>({tipo:r.tipo, monto:parseFloat(r.saldo)||0})) ]
    .filter(d => d.tipo==='revolvente' || d.tipo==='sin_servicio').reduce((s,d)=>s+d.monto, 0)
  const saldoTot = monto + montoTramos + saldoVigente
  if(saldoRenov > 0 && saldoTot > 0)
    alertas.push(`${pc(saldoRenov/saldoTot)} de la deuda es revolvente o sin servicio: el modelo supone que se renueva (solo paga intereses) — condicionar a la renovación de esas líneas`)
  if(rc===null) alertas.push('Sin activo/pasivo corriente: la liquidez no se pudo evaluar')
  // Prueba ácida (si se informó el inventario)
  const bInv = parseFloat(get('b-inv'))||0
  if(bInv > 0 && bPC > 0 && (bAC - bInv)/bPC < 0.7)
    alertas.push(`Prueba ácida de ${((bAC-bInv)/bPC).toFixed(2)}x (< 0.70x): la liquidez depende de vender el inventario`)
  const iPatNeg = patrimonio.findIndex(v => v <= 0)
  if(iPatNeg >= 0 && patHist > 0) alertas.push(`Patrimonio proyectado negativo o nulo desde ${anioIni+iPatNeg}: pérdidas acumuladas superan el patrimonio`)
  // Caja proyectada negativa = necesidad de financiamiento no cubierta
  const iNeg = efc_acum.findIndex(v => v < 0)
  if(iNeg >= 0) alertas.push(`La caja proyectada es negativa desde ${anioIni+iNeg} (mínimo ${(Math.min(...efc_acum)/1e6).toFixed(2)}M): falta financiamiento o hay que ajustar capital de trabajo / Capex`)
  if(get('b-caja')===undefined || String(get('b-caja')).trim()==='')
    alertas.push('Sin caja inicial (paso 3): la deuda neta y la caja proyectada no incluyen el efectivo actual')

  // Años de proyección: desde el año del primer desembolso (o el año actual)
  const years = Array.from({length:n},(_,i)=>String(anioIni+i))
  const ub = ingresos.map((v,i)=>v-costos[i])

  return {
    years, n,
    scoreDetail, alertas, sector, umbrales: U,
    ingresos, costos, opex, ebitda, depreciacion,
    intereses, capital, servDeuda, cfads,
    interesesNuevo, capitalNuevo, servDeudaNuevo, servDeudaExist, saldoDeuda,
    deudaExistente: saldoVigente, saldoPico, desembolsos, factorAnio: fAnio,
    capexAnio, dktAnual: dktA, capexMantAnual: capexMantA, ppeExistente: CX.ppeExistente,
    tramos, montoTramos,
    dscr, icr, mEbitda, dPat, cobEbitda, deudaEbitda, deudaBrutaEbitda, deudaNeta, cajaIni,
    activos, pasivos, patrimonio, uan,
    llcr, breakeven,
    score, verdict, dscrMin,
    efc,
    montoMax, cfadsMin,
    deficit: montoMax - montoNuevo, dscrCapacidad: kDscr, impuesto,
    // params.monto = total del financiamiento nuevo (todos los tramos); montoPrincipal = tramo principal
    params: {monto: montoNuevo, montoPrincipal: monto, tasa_na, tasa: tasa_na, plazo, gracia, isr, tipo: tipoCred, montoTotal: montoNuevo,
             pctCostoUSD, mesDesembolso: mesIni, moneda: get('f-moneda')||'COP'},
    moneda: get('f-moneda')||'COP',
    // ── Alias con los nombres que usa el visor (modelo_financiero.html) ──
    cv: costos, ga: opex, dep: depreciacion, ub, ebit, uai, oi: otrosIng,
    gfVig: AV.intereses.map((v,i)=>v+AT.intereses[i]+gfVig[i]),  // intereses de deuda distinta al crédito solicitado
    intNew: interesesNuevo,       // intereses del crédito solicitado
    capPago: capital, saldoFin: saldoDeuda, isr_pago: isr_pago_wiz,
    mEb: mEbitda,
    mBr: ub.map((v,i)=>ingresos[i]>0?v/ingresos[i]:0),
    mNe: uan.map((u,i)=>ingresos[i]>0?u/ingresos[i]:0),
    roe: uan.map((u,i)=>patrimonio[i]>0?+(u/patrimonio[i]).toFixed(3):null),
    roa: uan.map((u,i)=>activos[i]>0?+(u/activos[i]).toFixed(3):null),
    stress: {
      base:     dscr,
      moderate: stressMod,
      severe:   stressDscr(-0.20,0.10,0.04,0.20),
      trm20:    stressTRM(0.20),
      trm40:    stressTRM(0.40),
    }
  }
}
