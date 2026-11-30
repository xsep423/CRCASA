// Catálogos y reglas del SAT para el CFDI 4.0 (Anexo 20) que usa la papelería.
// Aquí están las validaciones que hace el PAC al timbrar, para avisar ANTES de mandar la factura:
//  - el RFC de 12 caracteres es de persona moral y el de 13 de persona física;
//  - el régimen fiscal tiene que ser del tipo de persona que corresponde al RFC (error CFDI40158);
//  - el uso del CFDI tiene que estar permitido para ese régimen (error CFDI40161);
//  - el nombre va tal cual la Constancia de Situación Fiscal, en mayúsculas y sin el régimen de capital
//    ("S.A. DE C.V.", "S. DE R.L.", etc.); el PAC lo compara contra el padrón del SAT.
const { HttpError } = require('../utils/http');

// c_RegimenFiscal: [descripción, aplica a persona física, aplica a persona moral]
const REGIMENES = {
  601: ['General de Ley Personas Morales', false, true],
  603: ['Personas Morales con Fines no Lucrativos', false, true],
  605: ['Sueldos y Salarios e Ingresos Asimilados a Salarios', true, false],
  606: ['Arrendamiento', true, false],
  607: ['Régimen de Enajenación o Adquisición de Bienes', true, false],
  608: ['Demás ingresos', true, false],
  610: ['Residentes en el Extranjero sin Establecimiento Permanente en México', true, true],
  611: ['Ingresos por Dividendos (socios y accionistas)', true, false],
  612: ['Personas Físicas con Actividades Empresariales y Profesionales', true, false],
  614: ['Ingresos por intereses', true, false],
  615: ['Régimen de los ingresos por obtención de premios', true, false],
  616: ['Sin obligaciones fiscales', true, false],
  620: ['Sociedades Cooperativas de Producción que optan por diferir sus ingresos', false, true],
  621: ['Incorporación Fiscal', true, false],
  622: ['Actividades Agrícolas, Ganaderas, Silvícolas y Pesqueras', false, true],
  623: ['Opcional para Grupos de Sociedades', false, true],
  624: ['Coordinados', false, true],
  625: ['Actividades Empresariales con ingresos a través de Plataformas Tecnológicas', true, false],
  626: ['Régimen Simplificado de Confianza', true, true],
};

// c_UsoCFDI que tienen sentido en la compra de artículos de papelería, con los regímenes que los admiten.
// (Los usos D01-D10 son deducciones personales: honorarios médicos, colegiaturas... no aplican a una papelería.)
const PARA_GASTOS = ['601', '603', '606', '612', '620', '621', '622', '623', '624', '625', '626'];
const USOS = {
  G01: ['Adquisición de mercancías', PARA_GASTOS],
  G03: ['Gastos en general', PARA_GASTOS],
  S01: ['Sin efectos fiscales', Object.keys(REGIMENES)],
};

// c_FormaPago
const FORMAS_PAGO = { '01': 'Efectivo', '03': 'Transferencia electrónica de fondos', '04': 'Tarjeta de crédito', 28: 'Tarjeta de débito' };

// c_MotivoCancelacion
const MOTIVOS_CANCELACION = {
  '01': 'Comprobante emitido con errores con relación',
  '02': 'Comprobante emitido con errores sin relación',
  '03': 'No se llevó a cabo la operación',
  '04': 'Operación nominativa relacionada en una factura global',
};

// c_Periodicidad (factura global). 05 bimestral solo aplica al RESICO / RIF.
const PERIODICIDADES = { '01': 'Diaria', '02': 'Semanal', '03': 'Quincenal', '04': 'Mensual' };

// c_ClaveUnidad más usadas en mostrador
const UNIDADES = { H87: 'Pieza', XPK: 'Paquete', XBX: 'Caja' };

// Claves de c_ClaveProdServ para artículos de papelería (el catálogo del SAT se basa en el UNSPSC).
// 01010101 = "No existe en el catálogo": es válida, pero usarla siempre es mala práctica.
const CLAVES_PRODUCTO = {
  14111514: 'Blocs o cuadernos de papel',
  14111507: 'Papel para impresora o fotocopiadora',
  44121704: 'Bolígrafos',
  44121706: 'Lápices de madera',
  44121707: 'Lápices de colores',
  44121708: 'Marcadores',
  44121615: 'Engrapadoras',
  44122011: 'Folders',
  60121535: 'Borradores (gomas)',
  43202005: 'Tarjetas de memoria flash',
  '01010101': 'No existe en el catálogo (sin clasificar)',
};

const RFC_PUBLICO = 'XAXX010101000';
const RFC_EXTRANJERO = 'XEXX010101000';
const NOMBRE_PUBLICO = 'PUBLICO EN GENERAL';

// Régimen de capital que NO va en el nombre del CFDI 4.0
const REGIMEN_CAPITAL = /(,?\s+(S\.?\s?A\.?\s?P\.?\s?I\.?|S\.?\s?A\.?\s?B\.?|S\.?\s?A\.?|S\.?\s?DE\s?R\.?\s?L\.?|S\.?\s?C\.?|A\.?\s?C\.?|S\.?\s?A\.?\s?S\.?)(\s+DE\s+C\.?\s?V\.?)?\.?)$/i;

const tipoPersona = (rfc) => (rfc.length === 12 ? 'moral' : 'fisica');

function normalizarRfc(rfc) {
  return String(rfc || '').toUpperCase().replace(/[\s-]/g, '');
}

function validarRfc(rfc) {
  if (!/^([A-ZÑ&]{3}|[A-ZÑ&]{4})\d{6}[A-Z0-9]{3}$/.test(rfc)) {
    throw new HttpError(400, 'RFC inválido: son 12 caracteres para persona moral o 13 para persona física (3 o 4 letras, fecha AAMMDD y homoclave)');
  }
  const [aa, mm, dd] = [rfc.slice(-9, -7), rfc.slice(-7, -5), rfc.slice(-5, -3)].map(Number);
  if (mm < 1 || mm > 12 || dd < 1 || dd > 31 || isNaN(aa)) throw new HttpError(400, 'RFC inválido: la fecha (AAMMDD) no existe');
}

// Valida los datos del receptor como los revisa el PAC. Regresa los datos normalizados.
function validarReceptor({ rfc, razon_social, regimen_fiscal, codigo_postal, uso_cfdi }) {
  const r = normalizarRfc(rfc);
  validarRfc(r);
  if ([RFC_PUBLICO, RFC_EXTRANJERO].includes(r)) {
    throw new HttpError(400, 'Con el RFC genérico no se hace una factura a nombre del cliente: esas ventas van en la factura global');
  }
  const nombre = String(razon_social || '').toUpperCase().replace(/\s+/g, ' ').trim();
  if (nombre.length < 3) throw new HttpError(400, 'Captura el nombre o razón social tal como aparece en la Constancia de Situación Fiscal');
  if (tipoPersona(r) === 'moral' && REGIMEN_CAPITAL.test(nombre)) {
    throw new HttpError(400, `Quita el régimen de capital del nombre ("${nombre.match(REGIMEN_CAPITAL)[0].trim()}"): en el CFDI 4.0 va solo la denominación, como en la constancia`);
  }
  const reg = String(regimen_fiscal || '');
  const datosReg = REGIMENES[reg];
  if (!datosReg) throw new HttpError(400, 'Elige el régimen fiscal que viene en la constancia del cliente');
  const persona = tipoPersona(r);
  if ((persona === 'moral' && !datosReg[2]) || (persona === 'fisica' && !datosReg[1])) {
    throw new HttpError(400, `El régimen ${reg} (${datosReg[0]}) no es de persona ${persona === 'moral' ? 'moral' : 'física'}; el RFC ${r} es de persona ${persona === 'moral' ? 'moral (12 caracteres)' : 'física (13 caracteres)'}`);
  }
  const cp = String(codigo_postal || '').trim();
  if (!/^\d{5}$/.test(cp)) throw new HttpError(400, 'El código postal del domicilio fiscal debe tener 5 dígitos (viene en la constancia)');
  const uso = String(uso_cfdi || 'G03');
  if (!USOS[uso]) throw new HttpError(400, 'Uso de CFDI inválido');
  if (!USOS[uso][1].includes(reg)) {
    throw new HttpError(400, `El uso ${uso} (${USOS[uso][0]}) no está permitido para el régimen ${reg}; para ese régimen usa S01 (Sin efectos fiscales)`);
  }
  return { rfc: r, razon_social: nombre, regimen_fiscal: reg, codigo_postal: cp, uso_cfdi: uso };
}

// Para el catálogo de clientes: los datos fiscales son opcionales, pero si se captura alguno, van completos y coherentes
function datosFiscalesCliente(body) {
  const campos = ['razon_social', 'regimen_fiscal', 'codigo_postal_fiscal'];
  const algun = campos.some((c) => body[c]) ;
  if (!algun) return { rfc: body.rfc ? normalizarRfc(body.rfc) : null, razon_social: null, regimen_fiscal: null, codigo_postal_fiscal: null, uso_cfdi: null };
  if (!body.rfc) throw new HttpError(400, 'Para guardar los datos fiscales captura también el RFC');
  const v = validarReceptor({ rfc: body.rfc, razon_social: body.razon_social, regimen_fiscal: body.regimen_fiscal,
    codigo_postal: body.codigo_postal_fiscal, uso_cfdi: body.uso_cfdi || usoPorDefecto(body.regimen_fiscal) });
  return { rfc: v.rfc, razon_social: v.razon_social, regimen_fiscal: v.regimen_fiscal, codigo_postal_fiscal: v.codigo_postal, uso_cfdi: v.uso_cfdi };
}

const usoPorDefecto = (regimen) => (PARA_GASTOS.includes(String(regimen)) ? 'G03' : 'S01');

// Forma de pago del SAT según cómo se cobró la venta
function formaPago(venta) {
  if (venta.metodo_pago === 'efectivo') return '01';
  if (venta.metodo_pago === 'transferencia') return '03';
  return venta.tipo_tarjeta === 'debito' ? '28' : '04';
}

function catalogos() {
  return {
    regimenes: Object.entries(REGIMENES).map(([clave, [nombre, fisica, moral]]) => ({ clave, nombre, fisica, moral })),
    usos: Object.entries(USOS).map(([clave, [nombre, regimenes]]) => ({ clave, nombre, regimenes })),
    formas_pago: FORMAS_PAGO,
    motivos_cancelacion: MOTIVOS_CANCELACION,
    periodicidades: PERIODICIDADES,
    unidades: UNIDADES,
    claves_producto: Object.entries(CLAVES_PRODUCTO).map(([clave, nombre]) => ({ clave, nombre })),
  };
}

module.exports = {
  REGIMENES, USOS, FORMAS_PAGO, MOTIVOS_CANCELACION, PERIODICIDADES, UNIDADES, CLAVES_PRODUCTO,
  RFC_PUBLICO, NOMBRE_PUBLICO, normalizarRfc, validarRfc, validarReceptor, datosFiscalesCliente, usoPorDefecto, formaPago, catalogos, tipoPersona,
};
