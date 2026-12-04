-- Fotos de los productos. Van en una tabla aparte para que la lista de productos siga siendo ligera:
-- la foto se pide por separado (/api/imagenes/producto/:id) y el navegador la guarda en caché.
USE papeleria_crcasa;

CREATE TABLE IF NOT EXISTS imagenes_producto (
  id_producto INT PRIMARY KEY,
  tipo        VARCHAR(20) NOT NULL,            -- image/webp, image/jpeg o image/png
  datos       MEDIUMBLOB NOT NULL,             -- ya reducida en el navegador (máx. 400 px, ~30 KB)
  actualizado DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_imagen_producto FOREIGN KEY (id_producto) REFERENCES productos(id_producto) ON DELETE CASCADE
);
