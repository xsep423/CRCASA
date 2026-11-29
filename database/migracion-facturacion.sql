-- Migración: facturación como funciona en la vida real (CFDI 4.0). No borra datos:  npm run migrar
--  * Datos fiscales del cliente tal como vienen en su Constancia de Situación Fiscal (se capturan una vez).
--  * Clave de producto/servicio y clave de unidad del SAT en cada producto.
--  * Tarjeta de crédito (forma de pago 04) o de débito (28).
--  * Cancelación del CFDI con motivo (01-04) y factura global de las ventas al público en general.
USE papeleria_crcasa;

ALTER TABLE clientes ADD COLUMN razon_social VARCHAR(254) NULL;
ALTER TABLE clientes ADD COLUMN regimen_fiscal VARCHAR(3) NULL;
ALTER TABLE clientes ADD COLUMN codigo_postal_fiscal CHAR(5) NULL;
ALTER TABLE clientes ADD COLUMN uso_cfdi VARCHAR(4) NULL;

ALTER TABLE productos ADD COLUMN clave_sat CHAR(8) NOT NULL DEFAULT '01010101';
ALTER TABLE productos ADD COLUMN clave_unidad VARCHAR(3) NOT NULL DEFAULT 'H87';

ALTER TABLE ventas ADD COLUMN tipo_tarjeta ENUM('credito','debito') NULL;
ALTER TABLE ventas ADD COLUMN id_factura_global INT NULL;

ALTER TABLE solicitudes_factura MODIFY COLUMN estado_cfdi ENUM('pendiente','timbrada','error','cancelada') NOT NULL DEFAULT 'pendiente';
ALTER TABLE solicitudes_factura ADD COLUMN motivo_cancelacion CHAR(2) NULL;
ALTER TABLE solicitudes_factura ADD COLUMN fecha_cancelacion TIMESTAMP NULL;
ALTER TABLE solicitudes_factura ADD COLUMN uuid_cancelado VARCHAR(36) NULL;

CREATE TABLE facturas_globales (
  id_factura_global INT AUTO_INCREMENT PRIMARY KEY,
  id_papeleria   INT NOT NULL,
  folio          INT NOT NULL,
  periodicidad   CHAR(2) NOT NULL,            -- c_Periodicidad: 01 diaria, 02 semanal, 04 mensual
  desde          DATE NOT NULL,
  hasta          DATE NOT NULL,
  meses          CHAR(2) NOT NULL,            -- c_Meses
  anio           SMALLINT NOT NULL,
  num_ventas     INT NOT NULL,
  total          DECIMAL(12,2) NOT NULL,
  estado         ENUM('timbrada','cancelada') NOT NULL DEFAULT 'timbrada',
  uuid           VARCHAR(36),
  id_cfdi_pac    VARCHAR(60),
  motivo_cancelacion CHAR(2) NULL,
  fecha_cancelacion TIMESTAMP NULL,
  id_usuario     INT NOT NULL,
  creado_en      TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_global_pap FOREIGN KEY (id_papeleria) REFERENCES papelerias(id_papeleria),
  CONSTRAINT fk_global_usuario FOREIGN KEY (id_usuario) REFERENCES usuarios(id_usuario)
) /*T![auto_id_cache] AUTO_ID_CACHE=1 */;
CREATE INDEX idx_venta_global ON ventas(id_factura_global);
