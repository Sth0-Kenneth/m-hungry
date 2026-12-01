-- mHungry local schema for MySQL 8.0.13+ (utf8mb4).
--
-- This replaces the Supabase/Postgres migrations for the local-mysql branch.
-- Supabase Auth, Row Level Security and Storage do not exist here:
--   * users / sessions replace Supabase Auth (see src/lib/auth.ts)
--   * every query in the app filters by user_id instead of relying on RLS
--   * images are stored on local disk (see src/lib/storage.ts)
--
-- All timestamps are stored in UTC (the app connects with timezone 'Z').
-- Safe to re-run: every table uses CREATE TABLE IF NOT EXISTS.

SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS users (
  id            CHAR(36)     NOT NULL DEFAULT (UUID()),
  email         VARCHAR(320) NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  created_at    DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at    DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY users_email_key (email)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Only a SHA-256 hash of the session token is stored; the raw token lives in
-- the httpOnly cookie, so a leaked database cannot be used to log in.
CREATE TABLE IF NOT EXISTS sessions (
  id         CHAR(64)    NOT NULL,
  user_id    CHAR(36)    NOT NULL,
  expires_at DATETIME(3) NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY sessions_user_idx (user_id),
  KEY sessions_expires_idx (expires_at),
  CONSTRAINT sessions_user_fkey FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS profiles (
  id                  CHAR(36)     NOT NULL,
  display_name        VARCHAR(200) NULL,
  language            VARCHAR(8)   NOT NULL DEFAULT 'en',
  timezone            VARCHAR(64)  NOT NULL DEFAULT 'UTC',
  dietary_preferences JSON         NOT NULL DEFAULT (JSON_ARRAY()),
  allergies           JSON         NOT NULL DEFAULT (JSON_ARRAY()),
  created_at          DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at          DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  CONSTRAINT profiles_user_fkey FOREIGN KEY (id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS user_settings (
  id                       CHAR(36)    NOT NULL DEFAULT (UUID()),
  user_id                  CHAR(36)    NOT NULL,
  reminder_days            JSON        NOT NULL DEFAULT (JSON_ARRAY(0, 1, 3)),
  push_enabled             TINYINT(1)  NOT NULL DEFAULT 0,
  email_enabled            TINYINT(1)  NOT NULL DEFAULT 0,
  default_storage_location ENUM('refrigerator','freezer','pantry','other') NOT NULL DEFAULT 'refrigerator',
  preferred_cooking_time   INT         NULL DEFAULT 30,
  created_at               DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at               DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY user_settings_user_key (user_id),
  CONSTRAINT user_settings_user_fkey FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS receipts (
  id                CHAR(36)      NOT NULL DEFAULT (UUID()),
  user_id           CHAR(36)      NOT NULL,
  image_path        VARCHAR(500)  NULL,
  store_name        VARCHAR(200)  NULL,
  purchase_date     DATE          NULL,
  currency          CHAR(3)       NOT NULL DEFAULT 'JPY',
  subtotal          DECIMAL(12,2) NULL,
  tax               DECIMAL(12,2) NULL,
  total_amount      DECIMAL(12,2) NULL,
  raw_ocr_text      MEDIUMTEXT    NULL,
  processing_status VARCHAR(32)   NOT NULL DEFAULT 'confirmed',
  created_at        DATETIME(3)   NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at        DATETIME(3)   NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY receipts_user_idx (user_id),
  KEY receipts_purchase_date_idx (purchase_date),
  CONSTRAINT receipts_user_fkey FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS purchases (
  id            CHAR(36)      NOT NULL DEFAULT (UUID()),
  user_id       CHAR(36)      NOT NULL,
  receipt_id    CHAR(36)      NULL,
  store_name    VARCHAR(200)  NULL,
  purchase_date DATE          NULL,
  currency      CHAR(3)       NOT NULL DEFAULT 'JPY',
  total_amount  DECIMAL(12,2) NULL,
  created_at    DATETIME(3)   NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY purchases_user_idx (user_id),
  KEY purchases_date_idx (purchase_date),
  CONSTRAINT purchases_user_fkey FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
  CONSTRAINT purchases_receipt_fkey FOREIGN KEY (receipt_id) REFERENCES receipts (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS purchase_items (
  id                 CHAR(36)      NOT NULL DEFAULT (UUID()),
  user_id            CHAR(36)      NOT NULL,
  purchase_id        CHAR(36)      NOT NULL,
  raw_name           VARCHAR(200)  NOT NULL,
  normalized_name    VARCHAR(200)  NOT NULL,
  category           VARCHAR(80)   NULL,
  brand              VARCHAR(80)   NULL,
  barcode            VARCHAR(32)   NULL,
  quantity           DECIMAL(12,3) NOT NULL,
  unit               VARCHAR(30)   NOT NULL,
  unit_price         DECIMAL(12,2) NULL,
  total_price        DECIMAL(12,2) NULL,
  added_to_inventory TINYINT(1)    NOT NULL DEFAULT 0,
  created_at         DATETIME(3)   NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY purchase_items_user_idx (user_id),
  CONSTRAINT purchase_items_quantity_check CHECK (quantity > 0),
  CONSTRAINT purchase_items_user_fkey FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
  CONSTRAINT purchase_items_purchase_fkey FOREIGN KEY (purchase_id) REFERENCES purchases (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS inventory_items (
  id                CHAR(36)      NOT NULL DEFAULT (UUID()),
  user_id           CHAR(36)      NOT NULL,
  purchase_item_id  CHAR(36)      NULL,
  name              VARCHAR(200)  NOT NULL,
  category          VARCHAR(80)   NULL,
  brand             VARCHAR(80)   NULL,
  barcode           VARCHAR(32)   NULL,
  quantity          DECIMAL(12,3) NOT NULL,
  unit              VARCHAR(30)   NOT NULL,
  purchase_date     DATE          NULL,
  expiration_date   DATE          NULL,
  expiration_source ENUM('package_scan','manual','manufacturer_data','estimated','unknown') NOT NULL DEFAULT 'unknown',
  opened_date       DATE          NULL,
  storage_location  ENUM('refrigerator','freezer','pantry','other') NOT NULL DEFAULT 'other',
  unit_price        DECIMAL(12,2) NULL,
  estimated_value   DECIMAL(12,2) NULL,
  image_path        VARCHAR(500)  NULL,
  notes             TEXT          NULL,
  status            ENUM('available','finished','discarded','donated','expired') NOT NULL DEFAULT 'available',
  created_at        DATETIME(3)   NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at        DATETIME(3)   NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY inventory_user_status_idx (user_id, status),
  KEY inventory_expiry_idx (expiration_date),
  KEY inventory_barcode_idx (barcode),
  CONSTRAINT inventory_quantity_check CHECK (quantity >= 0),
  CONSTRAINT inventory_user_fkey FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
  CONSTRAINT inventory_purchase_item_fkey FOREIGN KEY (purchase_item_id) REFERENCES purchase_items (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS usage_logs (
  id                CHAR(36)      NOT NULL DEFAULT (UUID()),
  user_id           CHAR(36)      NOT NULL,
  inventory_item_id CHAR(36)      NULL,
  action            ENUM('consumed','cooked','finished','discarded','donated','correction') NOT NULL,
  quantity          DECIMAL(12,3) NOT NULL,
  unit              VARCHAR(30)   NOT NULL,
  estimated_value   DECIMAL(12,2) NULL,
  note              VARCHAR(500)  NULL,
  used_at           DATETIME(3)   NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  created_at        DATETIME(3)   NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY usage_user_used_at_idx (user_id, used_at),
  CONSTRAINT usage_quantity_check CHECK (quantity > 0),
  CONSTRAINT usage_user_fkey FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
  CONSTRAINT usage_inventory_fkey FOREIGN KEY (inventory_item_id) REFERENCES inventory_items (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS recipes (
  id                   CHAR(36)     NOT NULL DEFAULT (UUID()),
  user_id              CHAR(36)     NOT NULL,
  title                VARCHAR(200) NOT NULL,
  description          TEXT         NULL,
  source_type          VARCHAR(32)  NOT NULL,
  source_url           VARCHAR(2048) NULL,
  source_domain        VARCHAR(255) NULL,
  cooking_time_minutes INT          NULL,
  difficulty           VARCHAR(16)  NULL,
  servings             INT          NULL,
  ingredients_json     JSON         NOT NULL DEFAULT (JSON_ARRAY()),
  steps_json           JSON         NOT NULL DEFAULT (JSON_ARRAY()),
  safety_notes_json    JSON         NOT NULL DEFAULT (JSON_ARRAY()),
  created_at           DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY recipes_user_created_idx (user_id, created_at),
  CONSTRAINT recipes_user_fkey FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS notification_subscriptions (
  id          CHAR(36)     NOT NULL DEFAULT (UUID()),
  user_id     CHAR(36)     NOT NULL,
  provider    VARCHAR(16)  NOT NULL,
  token       VARCHAR(4096) NOT NULL,
  token_hash  CHAR(64)     GENERATED ALWAYS AS (SHA2(token, 256)) STORED,
  device_name VARCHAR(100) NULL,
  enabled     TINYINT(1)   NOT NULL DEFAULT 1,
  created_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  -- FCM tokens can be longer than an index allows, so uniqueness is on a hash.
  UNIQUE KEY subscriptions_token_key (token_hash),
  KEY subscriptions_user_enabled_idx (user_id, enabled),
  CONSTRAINT subscriptions_user_fkey FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS notifications (
  id                CHAR(36)     NOT NULL DEFAULT (UUID()),
  user_id           CHAR(36)     NOT NULL,
  inventory_item_id CHAR(36)     NULL,
  notification_type VARCHAR(32)  NOT NULL,
  title             VARCHAR(300) NOT NULL,
  message           TEXT         NOT NULL,
  scheduled_for     DATETIME(3)  NULL,
  sent_at           DATETIME(3)  NULL,
  read_at           DATETIME(3)  NULL,
  delivery_status   VARCHAR(16)  NOT NULL DEFAULT 'pending',
  reminder_days     INT          NULL,
  created_at        DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  -- One reminder per item, per reminder day, per run date: the cron relies on
  -- INSERT IGNORE against this key so a second run on the same day is a no-op.
  UNIQUE KEY notifications_reminder_slot_key (inventory_item_id, reminder_days, scheduled_for),
  KEY notifications_user_read_idx (user_id, read_at, created_at),
  KEY notifications_delivery_idx (delivery_status),
  CONSTRAINT notifications_user_fkey FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
  CONSTRAINT notifications_inventory_fkey FOREIGN KEY (inventory_item_id) REFERENCES inventory_items (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS line_connections (
  id                CHAR(36)     NOT NULL DEFAULT (UUID()),
  user_id           CHAR(36)     NOT NULL,
  line_user_id      CHAR(33)     NOT NULL,
  display_name      VARCHAR(200) NULL,
  picture_url       VARCHAR(2048) NULL,
  messaging_enabled TINYINT(1)   NOT NULL DEFAULT 0,
  friend_status     ENUM('unknown','friend','not_friend','blocked') NOT NULL DEFAULT 'unknown',
  last_delivery_at  DATETIME(3)  NULL,
  created_at        DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at        DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY line_connections_user_key (user_id),
  UNIQUE KEY line_connections_line_user_key (line_user_id),
  CONSTRAINT line_connections_line_user_id_format CHECK (REGEXP_LIKE(line_user_id, '^U[0-9a-f]{32}$', 'c')),
  CONSTRAINT line_connections_user_fkey FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Without LINE Login, a user links LINE by sending a one-time code from the
-- LINE app to the Official Account. The webhook matches the code (stored as a
-- SHA-256 hash) and records the sender's LINE user ID.
CREATE TABLE IF NOT EXISTS line_link_codes (
  user_id    CHAR(36)    NOT NULL,
  code_hash  CHAR(64)    NOT NULL,
  expires_at DATETIME(3) NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (user_id),
  UNIQUE KEY line_link_codes_hash_key (code_hash),
  CONSTRAINT line_link_codes_user_fkey FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Shared per-user rate-limit counters (replaces the consume_rate_limit RPC).
CREATE TABLE IF NOT EXISTS rate_limits (
  bucket_key   VARCHAR(120) NOT NULL,
  window_start DATETIME     NOT NULL,
  hits         INT          NOT NULL DEFAULT 0,
  PRIMARY KEY (bucket_key, window_start)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
