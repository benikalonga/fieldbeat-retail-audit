-- Retail execution: journey plans, geofenced visits, shelf audits, van-stock orders, mileage.
-- Stores are businesses identified by codes; reps are operator codes. No personal data.

CREATE TABLE IF NOT EXISTS territories (
  code VARCHAR(32) NOT NULL PRIMARY KEY,
  name VARCHAR(80) NOT NULL,
  currency CHAR(3) NOT NULL DEFAULT 'USD',
  cycle_start DATE NOT NULL,
  geofence_m SMALLINT UNSIGNED NOT NULL DEFAULT 100,
  km_rate INT UNSIGNED NOT NULL,
  daily_km_cap SMALLINT UNSIGNED NOT NULL DEFAULT 150
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS stores (
  code VARCHAR(32) NOT NULL PRIMARY KEY,
  territory_code VARCHAR(32) NOT NULL,
  channel ENUM('KIOSK', 'GROCERY', 'SUPERMARKET', 'WHOLESALE') NOT NULL,
  lat DECIMAL(9, 6) NOT NULL,
  lng DECIMAL(9, 6) NOT NULL,
  visit_weeks JSON NOT NULL,
  visit_weekday TINYINT UNSIGNED NOT NULL,
  rep_code VARCHAR(64) NOT NULL,
  KEY idx_store_territory (territory_code, rep_code),
  CONSTRAINT fk_store_territory FOREIGN KEY (territory_code) REFERENCES territories (code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS skus (
  code VARCHAR(32) NOT NULL PRIMARY KEY,
  label VARCHAR(80) NOT NULL,
  category VARCHAR(32) NOT NULL,
  price INT UNSIGNED NOT NULL,
  rrp INT UNSIGNED NOT NULL,
  price_tolerance_bps SMALLINT UNSIGNED NOT NULL DEFAULT 500,
  target_share_bps SMALLINT UNSIGNED NOT NULL DEFAULT 3000,
  buy_n_get_one SMALLINT UNSIGNED NOT NULL DEFAULT 0
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS van_stock (
  rep_code VARCHAR(64) NOT NULL,
  sku VARCHAR(32) NOT NULL,
  territory_code VARCHAR(32) NOT NULL,
  qty INT NOT NULL DEFAULT 0,
  PRIMARY KEY (rep_code, sku),
  CONSTRAINT fk_van_sku FOREIGN KEY (sku) REFERENCES skus (code),
  CONSTRAINT chk_van_qty CHECK (qty >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS visits (
  id CHAR(36) NOT NULL PRIMARY KEY,
  store_code VARCHAR(32) NOT NULL,
  territory_code VARCHAR(32) NOT NULL,
  rep_code VARCHAR(64) NOT NULL,
  visit_day DATE NOT NULL,
  check_in_at DATETIME(3) NOT NULL,
  check_out_at DATETIME(3) NULL,
  lat DECIMAL(9, 6) NOT NULL,
  lng DECIMAL(9, 6) NOT NULL,
  accuracy_m SMALLINT UNSIGNED NOT NULL,
  distance_m INT UNSIGNED NOT NULL,
  status ENUM('ON_SITE', 'OFF_SITE') NOT NULL,
  reason VARCHAR(32) NULL,
  review ENUM('NONE', 'PENDING', 'ACCEPTED', 'REJECTED') NOT NULL DEFAULT 'NONE',
  KEY idx_visit_rep_day (rep_code, visit_day),
  KEY idx_visit_territory (territory_code, visit_day),
  CONSTRAINT fk_visit_store FOREIGN KEY (store_code) REFERENCES stores (code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS audits (
  id CHAR(36) NOT NULL PRIMARY KEY,
  visit_id CHAR(36) NOT NULL,
  audit_lines JSON NOT NULL,
  score TINYINT UNSIGNED NOT NULL,
  availability_bps SMALLINT UNSIGNED NOT NULL,
  share_bps SMALLINT UNSIGNED NOT NULL,
  price_compliance_bps SMALLINT UNSIGNED NOT NULL,
  UNIQUE KEY uq_audit_visit (visit_id),
  CONSTRAINT fk_audit_visit FOREIGN KEY (visit_id) REFERENCES visits (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS orders (
  id CHAR(36) NOT NULL PRIMARY KEY,
  visit_id CHAR(36) NOT NULL,
  store_code VARCHAR(32) NOT NULL,
  rep_code VARCHAR(64) NOT NULL,
  order_lines JSON NOT NULL,
  total BIGINT NOT NULL,
  KEY idx_order_rep (rep_code),
  CONSTRAINT fk_order_visit FOREIGN KEY (visit_id) REFERENCES visits (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS mileage_claims (
  id CHAR(36) NOT NULL PRIMARY KEY,
  rep_code VARCHAR(64) NOT NULL,
  territory_code VARCHAR(32) NOT NULL,
  claim_day DATE NOT NULL,
  km DECIMAL(7, 1) NOT NULL,
  amount BIGINT NOT NULL,
  capped TINYINT(1) NOT NULL,
  status ENUM('SUBMITTED', 'APPROVED', 'REJECTED') NOT NULL DEFAULT 'SUBMITTED',
  UNIQUE KEY uq_claim_day (rep_code, claim_day)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
